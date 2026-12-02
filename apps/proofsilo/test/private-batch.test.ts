// R-PERF-08 / R-PERF-01 (A 2026-11-28 t133u, t134u): under batching, a private save is ONE envelope piece;
// FWSS piece metadata is only label + ipfsRootCID; gkid/kc live in the FEE header; the plaintext reads back.
import { describe, expect, it } from "vitest";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { MemoryRegistry, MemoryStorage, openVolume } from "fil-folders";
import {
  Keysmith,
  createPrivateStorage,
  defaultGroupKeyId,
  openPiece,
  readEnvelopeKey,
  volumeGroup,
  volumeKeyFromGroupKey,
} from "fil-folders/private";

const OWNER = privateKeyToAccount(generatePrivateKey());

describe("batched private saves (envelope header)", () => {
  it("R-PERF-08 R-PERF-01: one piece, only label+ipfsRootCID on chain, gkid/kc in the FEE header, bytes match", async () => {
    const groupKeyId = defaultGroupKeyId(OWNER.address);
    const derived = await Keysmith.deriveGroupKey(OWNER, { owner: OWNER.address, groupKeyId });
    const memory = new MemoryStorage();
    const puts: { cid: string; metadata?: Record<string, string> }[] = [];
    const recorded = {
      ...memory,
      get: (c: string) => memory.get(c),
      list: () => memory.list(),
      put: async (d: Uint8Array, o?: { metadata?: Record<string, string> }) => {
        const stored = await memory.put(d, o);
        puts.push({ cid: stored.pieceCid, metadata: o?.metadata });
        return stored;
      },
    };
    const target = Keysmith.writeTarget(Keysmith.grantDescriptor({ owner: OWNER.address, groupKeyId }, "groupKey"), derived.groupKey, volumeGroup("Private"));
    const storage = createPrivateStorage(recorded as never, { target, readKey: derived.groupKey });
    const volume = await openVolume({
      storage,
      registry: new MemoryRegistry(OWNER.address),
      owner: OWNER.address,
      name: "Private",
      encryption: { key: await volumeKeyFromGroupKey(derived.groupKey), perFileKeys: true },
    });
    const body = new TextEncoder().encode("batch-secret");
    await Promise.all([volume.put("/a.txt", body), volume.mkdir("/Docs"), volume.put("/b.txt", new TextEncoder().encode("b"))]);
    expect(puts).toHaveLength(1);
    expect(puts[0]!.metadata).toMatchObject({ label: "encrypted.fee", ipfsRootCID: expect.any(String) });
    expect(Object.keys(puts[0]!.metadata!)).toHaveLength(2);
    const car = await memory.get(puts[0]!.cid);
    const header = await readEnvelopeKey(car);
    expect(header.gkid).toBe(groupKeyId.toLowerCase());
    expect(header.commitment).toBe(derived.commitment);
    const opened = await openPiece(car, derived.groupKey);
    expect(opened.plaintext.includes(body[0]!)).toBe(true);
    expect(new TextDecoder().decode(await volume.get("/a.txt"))).toBe("batch-secret");
  });
});
