// The sponsor hot key can be used outside the worker and one RPC can lag: a purchase must not fail on a stale nonce.
import { describe, expect, it, vi } from "vitest";
import { generatePrivateKey } from "viem/accounts";
import { SponsorWalletRelayer, nonceProblem } from "../sponsor/relayer.js";

type Inner = { pub: unknown; broadcastRaw: (raw: string, urls: string[]) => Promise<string> };

function relayerWith(counts: number[], broadcast: (raw: string, call: number) => Promise<string>) {
  const relayer = new SponsorWalletRelayer(generatePrivateKey(), { network: "calibration" });
  const inner = relayer as unknown as Inner;
  let read = 0;
  inner.pub = {
    estimateGas: async () => 100_000n,
    getBlock: async () => ({ baseFeePerGas: 100n }),
    getTransactionCount: async () => BigInt(counts[Math.min(read++, counts.length - 1)]!),
  };
  let calls = 0;
  const seen: number[] = [];
  inner.broadcastRaw = async (raw) => {
    calls += 1;
    seen.push(Math.round(raw.length)); // raw differs per nonce
    return broadcast(raw, calls);
  };
  return { relayer, calls: () => calls, seen };
}

const call = { to: "0x0000000000000000000000000000000000000001" as const, data: "0x" as const, label: "test" };

describe("sponsor relayer nonce handling", () => {
  it("classifies nonce errors", () => {
    expect(nonceProblem(new Error("broadcast failed: minimum expected nonce is 1014, got 1002: message nonce too low"))).toBe("low");
    expect(nonceProblem(new Error("already known"))).toBe("known");
    expect(nonceProblem(new Error("insufficient funds"))).toBeNull();
  });

  it("on 'nonce too low' resyncs from the pending count and sends the same call again", async () => {
    const used: string[] = [];
    // First read says 1002 (stale RPC); the chain has moved on to 1014 by the retry.
    const { relayer, calls } = relayerWith([1002, 1014], async (raw, n) => {
      used.push(raw);
      if (n === 1) throw new Error("broadcast failed: minimum expected nonce is 1014, got 1002: message nonce too low");
      return "0x" + "ab".repeat(32);
    });
    const hash = await relayer.send(call);
    expect(hash).toBe("0x" + "ab".repeat(32));
    expect(calls()).toBe(2);
    expect(relayer.sentTx(hash)?.nonce).toBe(1014);
    // the next send continues after the nonce it just used
    const again = await relayer.send({ ...call, label: "next" });
    expect(relayer.sentTx(again)?.nonce).toBe(1015);
  });

  it("an externally advanced key is picked up before sending (no failed broadcast at all)", async () => {
    const { relayer, calls } = relayerWith([10, 25], async () => "0x" + "cd".repeat(32));
    const first = await relayer.send(call);
    expect(relayer.sentTx(first)?.nonce).toBe(10);
    // someone else used 11..24 meanwhile: the local counter says 11, the network says 25
    const second = await relayer.send({ ...call, label: "b" });
    expect(relayer.sentTx(second)?.nonce).toBe(25);
    expect(calls()).toBe(2);
  });

  it("a lagging RPC cannot move the nonce backwards", async () => {
    const { relayer } = relayerWith([40, 38], async () => "0x" + "ef".repeat(32));
    await relayer.send(call);
    const second = await relayer.send({ ...call, label: "b" });
    expect(relayer.sentTx(second)?.nonce).toBe(41);
  });

  it("'already known' means the same signed tx is pooled: its hash is returned", async () => {
    const { relayer } = relayerWith([5], async () => {
      throw new Error("broadcast failed: already known");
    });
    const hash = await relayer.send(call);
    expect(hash).toMatch(/^0x[0-9a-f]{64}$/);
    expect(relayer.sentTx(hash)?.nonce).toBe(5);
  });

  it("gives up after a few resyncs and reports the error", async () => {
    const { relayer, calls } = relayerWith([1, 1, 1, 1, 1, 1], async () => {
      throw new Error("message nonce too low");
    });
    await expect(relayer.send(call)).rejects.toThrow(/nonce too low/);
    expect(calls()).toBe(4);
  });

  it("sends from one key are serialized", async () => {
    const order: string[] = [];
    const { relayer } = relayerWith([7], async (_raw, n) => {
      order.push(`start${n}`);
      await new Promise((r) => setTimeout(r, 10));
      order.push(`end${n}`);
      return "0x" + String(n).padStart(2, "0").repeat(32);
    });
    await Promise.all([relayer.send(call), relayer.send({ ...call, label: "b" })]);
    expect(order).toEqual(["start1", "end1", "start2", "end2"]);
  });
});

import { countRefillBlockingFailures } from "../sponsor/pool-care.js";

describe("pool refill pause", () => {
  const now = Date.parse("2026-12-03T06:00:00Z");
  const recent = "2026-12-03T04:00:00Z";
  it("our own nonce/mempool/RPC failures do not pause refills; real build failures still do", () => {
    const entries = [
      { status: "retired", error: "broadcast failed: minimum expected nonce is 961, got 960: message nonce too low", createdAt: recent },
      { status: "retired", error: "broadcast failed: nonce 970 already in mpool, increase GasPremium", createdAt: recent },
      { status: "retired", error: "RPC Request failed. requested epoch was a null round", createdAt: recent },
      { status: "retired", error: "interrupted while seeding", createdAt: recent },
    ];
    expect(countRefillBlockingFailures(entries, now)).toBe(0);
    expect(countRefillBlockingFailures([...entries, { status: "failed", error: "provider createDataSet 500", createdAt: recent }, { status: "failed", error: "provider unreachable", createdAt: recent }], now)).toBe(2);
    expect(countRefillBlockingFailures([{ status: "failed", error: "provider createDataSet 500", createdAt: "2026-12-02T20:00:00Z" }], now)).toBe(0);
  });
});
