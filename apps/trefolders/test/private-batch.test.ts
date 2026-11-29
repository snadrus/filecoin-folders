// R-PERF-08 / R-PERF-01 (A 2026-11-28, #105): under batching, an adopted pool-placeholder folder's first save writes the
// real gkid/kc into the ONE combined piece's metadata, and the placeholder is never used as a key.
import { describe, expect, it } from "vitest";
import { MemoryRegistry, MemoryStorage, openVolume } from "fil-folders";
import { POOL_PLACEHOLDER_GKID, POOL_PLACEHOLDER_KC } from "../src/private/pool-placeholder.js";
import { withAdoptedPieceMetadata } from "../src/private/private-volume.js";

const owner = "0x00000000000000000000000000000000000000a1" as const;
const real = { gkid: `0x${"ab".repeat(16)}`, commitment: `v2.${"cd".repeat(16)}` };

describe("batched saves on an adopted pool-placeholder folder", () => {
  it("R-PERF-08: a batch of edits is one piece whose metadata carries the real gkid/kc", async () => {
    const memory = new MemoryStorage();
    const puts: Record<string, string>[] = [];
    const recorded = {
      ...memory,
      get: (c: string) => memory.get(c),
      list: () => memory.list(),
      put: async (d: Uint8Array, o?: { metadata?: Record<string, string> }) => {
        puts.push({ ...(o?.metadata ?? {}) });
        return memory.put(d, o);
      },
    };
    // Same wrap order as privateVolumeParts: envelope keys first, then adoption (which must drop ipfsRootCID).
    const adopted = withAdoptedPieceMetadata(recorded as never, real);
    const storage = {
      ...adopted,
      put: (d: Uint8Array, o?: { metadata?: Record<string, string> }) =>
        adopted.put(d, { ...o, metadata: { label: "encrypted.fee", ipfsRootCID: "bafkroot" } }),
    };
    const volume = await openVolume({ storage, registry: new MemoryRegistry(owner), owner, name: "Private" });
    await Promise.all([volume.put("/a.txt", new TextEncoder().encode("a")), volume.mkdir("/Docs"), volume.put("/b.txt", new TextEncoder().encode("b"))]);
    expect(puts).toHaveLength(1);
    // FWSS v1.6.0 caps piece metadata at 3 keys: label + real gkid/kc; ipfsRootCID is dropped when adopting.
    expect(puts[0]!["foc/gkid"]).toBe(real.gkid);
    expect(puts[0]!["foc/kc"]).toBe(real.commitment);
    expect(puts[0]).toEqual({ label: "encrypted.fee", "foc/gkid": real.gkid, "foc/kc": real.commitment });

    for (const value of Object.values(puts[0]!)) {
      expect(value).not.toBe(POOL_PLACEHOLDER_GKID);
      expect(value).not.toBe(POOL_PLACEHOLDER_KC);
    }
    expect((await volume.ls("/")).map((e) => e.name).sort()).toEqual(["Docs", "a.txt", "b.txt"]);
  });

  it("R-PERF-08: the placeholder is refused as a key", () => {
    expect(() => withAdoptedPieceMetadata(new MemoryStorage() as never, { gkid: POOL_PLACEHOLDER_GKID, commitment: real.commitment })).toThrow(/placeholder/);
  });
});
