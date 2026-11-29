import { describe, expect, it } from "vitest";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { defaultGroupKeyId, Keysmith, sealPiece, volumeGroup } from "fil-folders/private";
import { collectOpenKeyHints } from "../src/private/enter.js";

const pieceKc = `v2.${"22".repeat(16)}`;

function bytesResponse(bytes: Uint8Array, ok = true): Response {
  const copy = bytes.slice();
  return {
    ok,
    arrayBuffer: async () => copy.buffer.slice(copy.byteOffset, copy.byteOffset + copy.byteLength),
  } as Response;
}

describe("collectOpenKeyHints", () => {
  it("parses the FEE envelope header from piece bytes and keeps legacy piece metadata", async () => {
    const owner = privateKeyToAccount(generatePrivateKey());
    const ref = { owner: owner.address, groupKeyId: defaultGroupKeyId(owner.address) };
    const derived = await Keysmith.deriveGroupKey(owner, ref);
    const target = Keysmith.writeTarget(Keysmith.grantDescriptor(ref, "groupKey"), derived.groupKey, volumeGroup("My Drive"));
    const sealed = await sealPiece(target, new TextEncoder().encode("hint"), { groupKey: derived.groupKey });
    const hints = await collectOpenKeyHints(
      {
        provider: { pdp: { serviceURL: "https://p.example/" } },
        async *getPieces() {
          yield { pieceId: 1n, pieceCid: { toString: () => "bafkpiece1" }, metadata: { "foc/kc": pieceKc } };
        },
      },
      { fetch: async () => bytesResponse(sealed.car) },
    );
    expect(hints.pieceMetadata).toEqual([{ "foc/kc": pieceKc }]);
    expect(hints.envelopeMetadata).toEqual([{ "foc/gkid": ref.groupKeyId, "foc/kc": Keysmith.commitment(derived.groupKey) }]);
    expect(Keysmith.matchesCommitment(derived.groupKey, hints.envelopeMetadata[0]!["foc/kc"]!)).toBe(true);
    expect(Keysmith.matchesCommitment(target.key, hints.envelopeMetadata[0]!["foc/kc"]!)).toBe(false);
  });

  it("returns empty hints when listing or fetch fails, and never throws", async () => {
    await expect(
      collectOpenKeyHints(
        {
          provider: { pdp: { serviceURL: "https://p.example" } },
          async *getPieces() {
            yield { pieceId: 1n, pieceCid: { toString: () => "bafkpiece1" } };
          },
        },
        { fetch: async () => { throw new Error("network"); } },
      ),
    ).resolves.toEqual({ envelopeMetadata: [], pieceMetadata: [] });

    await expect(
      collectOpenKeyHints({
        async *getPieces() {
          throw new Error("no pieces");
        },
      }),
    ).resolves.toEqual({ envelopeMetadata: [], pieceMetadata: [] });

    await expect(collectOpenKeyHints(null)).resolves.toEqual({ envelopeMetadata: [], pieceMetadata: [] });
  });
});
