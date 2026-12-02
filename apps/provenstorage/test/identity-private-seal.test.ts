import { describe, expect, it, beforeEach } from "vitest";
import type { Storage } from "fil-folders";
import { isFeeCar, readEnvelopeKey, readLabels } from "fil-folders/private";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { saveIdentity, type PointerRegistry } from "provenperson/edit";
import { identityStorageFor } from "../src/identity/private-seal.js";

function recorder() {
  const puts: { data: Uint8Array; metadata?: Record<string, string> }[] = [];
  const storage: Storage = {
    async put(data, opts) {
      const bytes = data as Uint8Array;
      puts.push({ data: bytes, ...(opts?.metadata ? { metadata: opts.metadata } : {}) });
      return { pieceCid: `bafkzcib${puts.length}`, size: bytes.byteLength };
    },
    async get() {
      throw new Error("not used");
    },
  };
  return { storage, puts };
}

function registry(): PointerRegistry {
  let head: { pieceCid: Uint8Array; version: bigint } = { pieceCid: new Uint8Array(), version: 0n };
  return {
    head: async () => head,
    commit: async ({ pieceCid }) => (head = { pieceCid, version: head.version + 1n }),
  };
}

const synapseWith = (dataSetMetadata: Record<string, string>) => ({
  storage: { createContext: async () => ({ dataSetMetadata, provider: { pdp: { serviceURL: "https://sp.test" } } }) },
});

describe("ProvenPerson save into a private data set", () => {
  beforeEach(() => localStorage.clear());

  it("uploads the profile as a FEE envelope Curio accepts, with only label + ipfsRootCID on the piece", async () => {
    const owner = privateKeyToAccount(generatePrivateKey());
    const session = generatePrivateKey();
    const { storage: inner, puts } = recorder();
    const storage = await identityStorageFor({
      storage: inner,
      synapse: synapseWith({ read: "restricted", "foc/enc": "1" }),
      datasetId: 59288n,
      chainId: 314159,
      wallet: async () => owner,
      session: { privateKey: session, expiry: Math.floor(Date.now() / 1000) + 3600 },
      prompt: (_intent, run) => run(),
    });
    const doc = { v: 1, schema: "fil-identity", address: owner.address.toLowerCase(), displayName: "Andy", updatedAt: new Date().toISOString() } as never;
    await saveIdentity(doc, { storage, registry: registry() });

    expect(puts).toHaveLength(1);
    const piece = puts[0]!;
    // Piece metadata: no names, no key id / key check.
    expect(Object.keys(piece.metadata ?? {}).sort()).toEqual(["ipfsRootCID", "label"]);
    expect(piece.metadata!.label).toBe("encrypted.fee");
    // Not plaintext JSON.
    expect(new TextDecoder().decode(piece.data)).not.toContain("Andy");
    // Outer CAR -> encrypted.fee -> FEE header whose app_metadata carries Curio's required labels.
    expect(isFeeCar(piece.data)).toBe(true);
    const meta = (await readLabels(piece.data)) as unknown as Record<string, unknown>;
    const key = await readEnvelopeKey(piece.data);
    expect(key.gkid).toBe(meta["foc/gkid"]);
    expect(meta["foc/v"]).toBe(2);
    expect(meta["foc/own"]).toBe(owner.address.toLowerCase());
    expect(typeof meta["foc/gkid"]).toBe("string");
    expect(typeof meta["foc/salt"]).toBe("string");
    expect(meta["foc/group"]).toBeTruthy();
    const cred = JSON.parse(localStorage.getItem(`fifolders:private-cred:314159:${owner.address.toLowerCase()}`)!);
    expect(cred.groupKeyId).toBe(meta["foc/gkid"]);
  });

  it("leaves a public data set's storage untouched", async () => {
    const { storage: inner } = recorder();
    const out = await identityStorageFor({
      storage: inner,
      synapse: synapseWith({ source: "fifolders" }),
      datasetId: "7",
      chainId: 314159,
      wallet: async () => {
        throw new Error("must not prompt for a public data set");
      },
      session: null,
      prompt: (_intent, run) => run(),
    });
    expect(out).toBe(inner);
  });
});
