import { describe, expect, it } from "vitest";
import { pickAdoptedPrivateDataset } from "./support/private-story.js";

describe("pickAdoptedPrivateDataset", () => {
  it("picks the live restricted data set and ignores terminated or public ones", () => {
    expect(
      pickAdoptedPrivateDataset([
        { dataSetId: 1n, isLive: true, pdpEndEpoch: 0n, metadata: { read: "public" } },
        { dataSetId: 2n, isLive: true, pdpEndEpoch: 0n, metadata: { read: "restricted", "foc/kc": "pool-placeholder" } },
        { dataSetId: 3n, isLive: false, pdpEndEpoch: 99n, metadata: { read: "restricted" } },
      ]),
    ).toBe("2");
    expect(pickAdoptedPrivateDataset([{ dataSetId: 1n, isLive: true, pdpEndEpoch: 0n, metadata: { read: "public" } }])).toBeUndefined();
  });
});
