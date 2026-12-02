import { afterEach, describe, expect, it } from "vitest";
import {
  confirmedDatasetIdsFromStorage,
  copiesFromConfirmed,
  datasetIdsForRemoval,
  defaultLocalCopies,
  loadCheckpoint,
  loadCopyCatalog,
  recordConfirmedCopies,
  rememberConfirmedCopies,
  saveCheckpoint,
  saveCopyCatalog,
  withoutPlaceholderCopies,
} from "../src/copies.js";
import { namespacedScope } from "@provenstorage/sponsored-client";

const SCOPE = "0xabc:My Drive";
const COPIES_KEY = `fifolders:copies:${namespacedScope(SCOPE)}`;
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
    expect(localStorage.getItem(COPIES_KEY)).toContain("local-a");
    const loaded = loadCopyCatalog(SCOPE);
    expect(loaded).toEqual({});
    expect(localStorage.getItem(COPIES_KEY)).toBe("{}");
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


describe("late confirmation and empty-catalog removal (r5t)", () => {
  const confirming = {
    phase: "confirming" as const,
    expectedCopies: 1,
    providers: [{ providerId: "sp-a", serviceURL: "https://pdp.test", dataSetId: "58936" }],
    checks: 0,
    nextCheckAt: 0,
  };
  const complete = {
    phase: "complete" as const,
    expectedCopies: 1,
    providers: [{ providerId: "sp-a", serviceURL: "https://pdp.test", dataSetId: "58936", confirmed: true }],
    checks: 1,
    nextCheckAt: 0,
  };

  it("stamps the upload head and records confirmed copies when confirmation arrives later", () => {
    saveCheckpoint(SCOPE, confirming);
    rememberConfirmedCopies(SCOPE, HEAD);
    expect(loadCopyCatalog(SCOPE)).toEqual({});
    expect(loadCheckpoint(SCOPE)?.pieceCid).toBe(HEAD);

    // onReplication does not pass pieceCid; saveCheckpoint must keep the stamped head.
    saveCheckpoint(SCOPE, complete);
    expect(loadCheckpoint(SCOPE)?.pieceCid).toBe(HEAD);
    expect(loadCopyCatalog(SCOPE)[HEAD]).toEqual([
      { datasetId: "58936", providerId: "sp-a", serviceURL: "https://pdp.test" },
    ]);
    expect(JSON.stringify(loadCopyCatalog(SCOPE))).not.toContain("local-a");
  });

  it("does not let a later delete head steal an unconfirmed upload's confirmation", () => {
    const later = "baga6ea4seaqafterdelete";
    saveCheckpoint(SCOPE, confirming);
    rememberConfirmedCopies(SCOPE, HEAD);
    rememberConfirmedCopies(SCOPE, later);
    expect(loadCheckpoint(SCOPE)?.pieceCid).toBe(HEAD);

    saveCheckpoint(SCOPE, complete);
    expect(loadCopyCatalog(SCOPE)[HEAD]?.[0]?.datasetId).toBe("58936");
    expect(loadCopyCatalog(SCOPE)[later]).toBeUndefined();

    rememberConfirmedCopies(SCOPE, later);
    expect(loadCheckpoint(SCOPE)?.pieceCid).toBe(later);
  });

  it("datasetIdsForRemoval falls back to the checkpoint, then the open dataset, and is empty when nothing is known", () => {
    expect(
      datasetIdsForRemoval({
        copies: [{ datasetId: "101", providerId: "sp-a", serviceURL: "https://pdp-a.test" }],
        openDatasetId: "58936",
      }),
    ).toEqual(["101"]);

    expect(
      datasetIdsForRemoval({
        copies: defaultLocalCopies(),
        pieceCid: HEAD,
        checkpoint: { ...complete, pieceCid: HEAD },
        openDatasetId: "9",
      }),
    ).toEqual(["58936"]);

    expect(
      datasetIdsForRemoval({
        pieceCid: HEAD,
        checkpoint: complete,
        openDatasetId: "9",
      }),
    ).toEqual(["58936"]);

    expect(datasetIdsForRemoval({ copies: [], pieceCid: HEAD, openDatasetId: "58936" })).toEqual(["58936"]);
    expect(datasetIdsForRemoval({ copies: [], pieceCid: HEAD })).toEqual([]);
  });
});
