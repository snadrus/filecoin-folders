import { afterEach, describe, expect, it } from "vitest";
import {
  confirmedDatasetIdsFromStorage,
  copiesFromConfirmed,
  defaultLocalCopies,
  loadCopyCatalog,
  recordConfirmedCopies,
  saveCopyCatalog,
  withoutPlaceholderCopies,
} from "../src/copies.js";

const SCOPE = "0xabc:My Drive";
const HEAD = "baga6ea4seaqtesthead";

afterEach(() => {
  localStorage.clear();
});

describe("copy catalog (r5r placeholders)", () => {
  it("recordConfirmedCopies skips the write when nothing is confirmed yet", () => {
    const next = recordConfirmedCopies({}, HEAD, [{ providerId: "sp-a", serviceURL: "https://pdp.test" }]);
    expect(next).toEqual({});
    expect(JSON.stringify(next)).not.toContain("local-a");
  });

  it("recordConfirmedCopies writes only confirmed providers, never defaultLocalCopies", () => {
    const seeded = { [HEAD]: defaultLocalCopies() };
    const next = recordConfirmedCopies(seeded, HEAD, [
      { providerId: "sp-a", serviceURL: "https://pdp.test", dataSetId: "58934", confirmed: true },
      { providerId: "sp-b", serviceURL: "https://pdp-b.test" },
    ]);
    expect(next[HEAD]).toEqual([{ datasetId: "58934", providerId: "sp-a", serviceURL: "https://pdp.test" }]);
    expect(JSON.stringify(next)).not.toContain("local-a");
    expect(JSON.stringify(next)).not.toContain("provider-b");
  });

  it("loadCopyCatalog strips persisted placeholders and does not show them again", () => {
    saveCopyCatalog(SCOPE, { [HEAD]: defaultLocalCopies() });
    expect(localStorage.getItem(`fifolders:copies:${SCOPE}`)).toContain("local-a");
    const loaded = loadCopyCatalog(SCOPE);
    expect(loaded).toEqual({});
    expect(localStorage.getItem(`fifolders:copies:${SCOPE}`)).toBe("{}");
    expect(withoutPlaceholderCopies({ [HEAD]: defaultLocalCopies() })).toEqual({});
  });

  it("confirmedDatasetIdsFromStorage uses the catalog and ignores placeholders and other copies keys", () => {
    const items: Array<[string, string]> = [
      [
        `fifolders:copies:${SCOPE}`,
        JSON.stringify({
          [HEAD]: [...defaultLocalCopies(), { datasetId: "58934", providerId: "sp-a", serviceURL: "https://pdp.test" }],
        }),
      ],
      ["fifolders:copies", JSON.stringify([{ id: "p1", title: "doc", from: "Ada", datasetId: "999" }])],
      ["unrelated-copies", JSON.stringify({ x: [{ datasetId: "111" }] })],
    ];
    expect(confirmedDatasetIdsFromStorage(items)).toEqual(["58934"]);
    expect(copiesFromConfirmed([{ providerId: "sp-a", serviceURL: "https://pdp.test", dataSetId: "58934", confirmed: true }])).toEqual([
      { datasetId: "58934", providerId: "sp-a", serviceURL: "https://pdp.test" },
    ]);
  });
});
