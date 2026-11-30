import { describe, expect, it } from "vitest";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { generateWrappedPoolSession, looksLikeRawPrivateKeyJson, unwrapPoolSessionKey, wrapPoolSessionKey } from "../sponsor/pool-session.js";
import type { Hex } from "viem";

const SPONSOR = ("0x" + "ab".repeat(32)) as Hex;

describe("pool session wrap", () => {
  it("round-trips a key and never stores plaintext in the wrapper", async () => {
    const privateKey = generatePrivateKey();
    const wrapped = await wrapPoolSessionKey(SPONSOR, privateKey, "2000000000");
    expect(wrapped.address).toBe(privateKeyToAccount(privateKey).address);
    expect(wrapped.enc).toBeTruthy();
    expect(wrapped.enc!.toLowerCase().includes(privateKey.slice(2).toLowerCase())).toBe(false);
    expect(await unwrapPoolSessionKey(SPONSOR, wrapped.enc!)).toBe(privateKey);
    const json = JSON.stringify({ pool: { ready: wrapped } });
    expect(looksLikeRawPrivateKeyJson(json)).toBe(false);
  });

  it("generateWrappedPoolSession yields a unique address", async () => {
    const a = await generateWrappedPoolSession(SPONSOR, "1");
    const b = await generateWrappedPoolSession(SPONSOR, "1");
    expect(a.address).not.toBe(b.address);
  });
});
