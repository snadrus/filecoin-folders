import { describe, expect, it, beforeEach, afterEach } from "vitest";
import {
  POOL_PLACEHOLDER_GKID,
  POOL_PLACEHOLDER_KC,
  commitmentFromMetadata,
  commitmentFromPieces,
  datasetIdFromCredit,
  isPoolPlaceholderMetadata,
  loadAdoptedKey,
  needsClientAdoption,
  rememberAdoptedKey,
  resolvePrivateCommitment,
} from "../src/private/pool-placeholder.js";

const placeholder = {
  read: "restricted",
  "foc/enc": "1",
  "foc/gkid": POOL_PLACEHOLDER_GKID,
  "foc/kc": POOL_PLACEHOLDER_KC,
};

const newFormat = { read: "restricted", "foc/enc": "1" };

const real = { "foc/gkid": `0x${"ab".repeat(16)}`, "foc/kc": `v2.${"cd".repeat(16)}` };
const envelope = { "foc/gkid": `0x${"11".repeat(16)}`, "foc/kc": `v2.${"11".repeat(16)}` };
const piece = { "foc/gkid": `0x${"22".repeat(16)}`, "foc/kc": `v2.${"22".repeat(16)}` };
const dataset = { read: "restricted", "foc/enc": "1", "foc/gkid": `0x${"33".repeat(16)}`, "foc/kc": `v2.${"33".repeat(16)}` };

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
    expect(isPoolPlaceholderMetadata(newFormat)).toBe(false);
  });

  it("adopts new-format and placeholder data sets, but not ones with a real foc/kc", () => {
    expect(needsClientAdoption(placeholder)).toBe(true);
    expect(needsClientAdoption(newFormat)).toBe(true);
    expect(needsClientAdoption(dataset)).toBe(false);
    expect(needsClientAdoption({ read: "public", "foc/enc": "1" })).toBe(false);
  });

  it("never treats the placeholder as a real commitment", () => {
    expect(commitmentFromMetadata(placeholder)).toBeUndefined();
    expect(commitmentFromMetadata({ "foc/kc": real["foc/kc"] })).toBe(real["foc/kc"]);
    expect(commitmentFromMetadata({ "foc/kc": "not-a-commitment" })).toBeUndefined();
    expect(resolvePrivateCommitment({ datasetMetadata: placeholder, chainId: 314159, datasetId: "58650" })).toBeUndefined();
    expect(resolvePrivateCommitment({ envelopeMetadata: placeholder, pieceMetadata: [placeholder], datasetMetadata: placeholder })).toBeUndefined();
  });

  it("resolves envelope header first, then legacy piece metadata, then legacy data-set metadata", () => {
    expect(resolvePrivateCommitment({ envelopeMetadata: envelope, pieceMetadata: [piece], datasetMetadata: dataset })).toBe(envelope["foc/kc"]);
    expect(resolvePrivateCommitment({ pieceMetadata: [piece], datasetMetadata: dataset })).toBe(piece["foc/kc"]);
    expect(resolvePrivateCommitment({ datasetMetadata: dataset })).toBe(dataset["foc/kc"]);
    expect(resolvePrivateCommitment({ envelopeMetadata: [placeholder, envelope], pieceMetadata: [piece], datasetMetadata: dataset })).toBe(envelope["foc/kc"]);
    expect(commitmentFromPieces([placeholder, { "foc/kc": real["foc/kc"] }])).toBe(real["foc/kc"]);
  });

  it("rejects a pool-placeholder in the envelope and falls through to the next real tier", () => {
    expect(
      resolvePrivateCommitment({
        envelopeMetadata: { "foc/kc": POOL_PLACEHOLDER_KC },
        pieceMetadata: [piece],
        datasetMetadata: dataset,
      }),
    ).toBe(piece["foc/kc"]);
    expect(
      resolvePrivateCommitment({
        envelopeMetadata: { "foc/kc": POOL_PLACEHOLDER_KC },
        pieceMetadata: [placeholder],
        datasetMetadata: dataset,
      }),
    ).toBe(dataset["foc/kc"]);
    expect(
      resolvePrivateCommitment({
        envelopeMetadata: { "foc/kc": POOL_PLACEHOLDER_KC },
        pieceMetadata: [placeholder],
        datasetMetadata: placeholder,
      }),
    ).toBeUndefined();
  });

  it("uses the local adoption record only when no on-chain or envelope commitment is present", () => {
    rememberAdoptedKey(314159, "58650", { gkid: real["foc/gkid"], commitment: real["foc/kc"] });
    expect(loadAdoptedKey(314159, "58650")).toEqual({ gkid: real["foc/gkid"], commitment: real["foc/kc"] });
    expect(resolvePrivateCommitment({ datasetMetadata: placeholder, chainId: 314159, datasetId: "58650" })).toBe(real["foc/kc"]);
    expect(resolvePrivateCommitment({ datasetMetadata: newFormat, chainId: 314159, datasetId: "58650" })).toBe(real["foc/kc"]);
    expect(
      resolvePrivateCommitment({
        envelopeMetadata: envelope,
        datasetMetadata: placeholder,
        chainId: 314159,
        datasetId: "58650",
      }),
    ).toBe(envelope["foc/kc"]);
    expect(
      resolvePrivateCommitment({
        pieceMetadata: [piece],
        datasetMetadata: placeholder,
        chainId: 314159,
        datasetId: "58650",
      }),
    ).toBe(piece["foc/kc"]);
    expect(
      resolvePrivateCommitment({
        datasetMetadata: dataset,
        chainId: 314159,
        datasetId: "58650",
      }),
    ).toBe(dataset["foc/kc"]);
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

  it("adoption is client-only: a real key is remembered locally and the placeholder is never stored as a key", () => {
    rememberAdoptedKey(314159, "7", { gkid: real["foc/gkid"], commitment: real["foc/kc"] });
    expect(loadAdoptedKey(314159, "7")).toEqual({ gkid: real["foc/gkid"], commitment: real["foc/kc"] });
    expect(() => rememberAdoptedKey(314159, "8", { gkid: POOL_PLACEHOLDER_GKID, commitment: POOL_PLACEHOLDER_KC })).toThrow(/placeholder/);
  });
});
