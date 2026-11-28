import { describe, expect, it } from "vitest";
import { createWithAdoption, newDatasetId } from "../src/create-recovery.js";

describe("newDatasetId", () => {
  it("returns the first numeric id that was not already present", () => {
    expect(newDatasetId(["1"], [{ id: "1" }, { id: "2" }])).toBe("2");
    expect(newDatasetId([], [{ id: "58645" }])).toBe("58645");
    expect(newDatasetId(["1"], [{ id: "1" }, { id: "provider:9" }])).toBeUndefined();
  });
});

describe("createWithAdoption", () => {
  it("adopts a dataset that appeared after a dropped create response, without a second create", async () => {
    let creates = 0;
    let listed = ["1"];
    const made = await createWithAdoption({
      listIds: async () => listed,
      create: async () => {
        creates += 1;
        listed = ["1", "2"];
        throw new TypeError("Failed to fetch");
      },
      adoptWaitMs: 0,
      sleep: async () => {},
    });
    expect(made).toEqual({ dataSetId: "2", adopted: true });
    expect(creates).toBe(1);
  });

  it("retries create if a healthy list shows no new dataset, then succeeds", async () => {
    let creates = 0;
    const made = await createWithAdoption({
      listIds: async () => ["1"],
      create: async () => {
        creates += 1;
        if (creates === 1) throw new TypeError("Failed to fetch");
        return { dataSetId: "3" };
      },
      adoptWaitMs: 0,
      sleep: async () => {},
    });
    expect(made).toEqual({ dataSetId: "3", adopted: false });
    expect(creates).toBe(2);
  });

  it("does not retry create while listing is failing, and adopts when the list recovers", async () => {
    let creates = 0;
    let lists = 0;
    const made = await createWithAdoption({
      listIds: async () => {
        lists += 1;
        if (lists === 1) return ["1"];
        if (lists === 2) throw new TypeError("Failed to fetch");
        return ["1", "2"];
      },
      create: async () => {
        creates += 1;
        throw new TypeError("Failed to fetch");
      },
      adoptWaitMs: 0,
      sleep: async () => {},
    });
    expect(made).toEqual({ dataSetId: "2", adopted: true });
    expect(creates).toBe(1);
  });

  it("does not retry a non-transient create error", async () => {
    let creates = 0;
    await expect(
      createWithAdoption({
        listIds: async () => [],
        create: async () => {
          creates += 1;
          throw new Error("insufficient credits");
        },
        sleep: async () => {},
      }),
    ).rejects.toThrow(/insufficient credits/);
    expect(creates).toBe(1);
  });
});
