import { describe, expect, it, beforeEach, afterEach } from "vitest";
import {
  POOL_PLACEHOLDER_GKID,
  POOL_PLACEHOLDER_KC,
  commitmentFromMetadata,
  commitmentFromPieces,
  datasetIdFromCredit,
  isPoolPlaceholderMetadata,
  loadAdoptedKey,
  rememberAdoptedKey,
  resolvePrivateCommitment,
} from "../src/private/pool-placeholder.js";
import { withAdoptedPieceMetadata } from "../src/private/private-volume.js";
import type { Storage } from "fil-folders";

const placeholder = {
  read: "restricted",
  "foc/enc": "1",
  "foc/gkid": POOL_PLACEHOLDER_GKID,
  "foc/kc": POOL_PLACEHOLDER_KC,
};

const real = { "foc/gkid": `0x${"ab".repeat(16)}`, "foc/kc": `v2.${"cd".repeat(16)}` };

describe("pool placeholder", () => {
  const store = new Map<string, string>();

  beforeEach(() => {
    store.clear();
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, v),
        removeItem: (k: string) => void store.delete(k),
      },
    });
  });

  afterEach(() => {
    delete (globalThis as { localStorage?: unknown }).localStorage;
  });

  it("recognizes only the exact placeholder metadata", () => {
    expect(isPoolPlaceholderMetadata(placeholder)).toBe(true);
    expect(isPoolPlaceholderMetadata({ ...placeholder, "foc/kc": real["foc/kc"] })).toBe(false);
    expect(isPoolPlaceholderMetadata({ ...placeholder, read: "public" })).toBe(false);
  });

  it("never treats the placeholder as a real commitment", () => {
    expect(commitmentFromMetadata(placeholder)).toBeUndefined();
    expect(commitmentFromMetadata({ "foc/kc": real["foc/kc"] })).toBe(real["foc/kc"]);
    expect(commitmentFromMetadata({ "foc/kc": "not-a-commitment" })).toBeUndefined();
    expect(resolvePrivateCommitment({ datasetMetadata: placeholder, chainId: 314159, datasetId: "58650" })).toBeUndefined();
  });

  it("prefers piece metadata, then the local adoption record, and skips the placeholder", () => {
    rememberAdoptedKey(314159, "58650", { gkid: real["foc/gkid"], commitment: real["foc/kc"] });
    expect(loadAdoptedKey(314159, "58650")).toEqual({ gkid: real["foc/gkid"], commitment: real["foc/kc"] });
    expect(resolvePrivateCommitment({ datasetMetadata: placeholder, chainId: 314159, datasetId: "58650" })).toBe(real["foc/kc"]);
    expect(
      resolvePrivateCommitment({
        datasetMetadata: placeholder,
        pieceMetadata: [{ "foc/kc": `v2.${"ef".repeat(16)}` }],
        chainId: 314159,
        datasetId: "58650",
      }),
    ).toBe(`v2.${"ef".repeat(16)}`);
    expect(commitmentFromPieces([placeholder, { "foc/kc": real["foc/kc"] }])).toBe(real["foc/kc"]);
  });

  it("refuses to store the placeholder as an adopted key", () => {
    expect(() => rememberAdoptedKey(314159, "1", { gkid: POOL_PLACEHOLDER_GKID, commitment: POOL_PLACEHOLDER_KC })).toThrow(/placeholder/);
    expect(loadAdoptedKey(314159, "1")).toBeNull();
  });

  it("reads the pool dataSetId from /credits", () => {
    expect(datasetIdFromCredit({ dataSetId: "58650" })).toBe("58650");
    expect(datasetIdFromCredit({ dataSetId: "0xabc" })).toBeUndefined();
    expect(datasetIdFromCredit({})).toBeUndefined();
  });

  it("writes the real foc/gkid and foc/kc on first-use pieces, never the placeholder", async () => {
    const written: Record<string, string>[] = [];
    const inner: Storage = {
      async put(_data, options) {
        written.push({ ...(options?.metadata ?? {}) });
        return { pieceCid: "bafk", size: 1 };
      },
      async get() {
        return new Uint8Array();
      },
    };
    const wrapped = withAdoptedPieceMetadata(inner, { gkid: real["foc/gkid"], commitment: real["foc/kc"] });
    await wrapped.put(new Uint8Array([1]), { metadata: { label: "encrypted.fee", ipfsRootCID: "bafkroot" } });
    expect(written[0]).toEqual({ label: "encrypted.fee", "foc/gkid": real["foc/gkid"], "foc/kc": real["foc/kc"] });
    expect(Object.keys(written[0]!)).toHaveLength(3);
    expect(written[0]["foc/kc"]).not.toBe(POOL_PLACEHOLDER_KC);
    expect(() => withAdoptedPieceMetadata(inner, { gkid: POOL_PLACEHOLDER_GKID, commitment: POOL_PLACEHOLDER_KC })).toThrow(/placeholder/);
  });
});
