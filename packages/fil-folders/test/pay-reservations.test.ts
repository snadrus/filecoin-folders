import { describe, expect, it } from "vitest";
import { ADD_FUNDS_MARGIN_EPOCHS, LOCKUP_EPOCHS, ReservationLedger, createSynapseStorage, payReservations, payerCostAmount, payerCostFrom, worstCaseCost } from "../src/index.js";

const ctx = { provider: { id: 1n, pdp: { serviceURL: "https://a.example" } }, dataSetId: 9n };

function synapseWith(opts: { capBytes: bigint; account?: string; response?: unknown; hold?: Promise<void> }) {
  const prepared: bigint[] = [];
  return {
    prepared,
    synapse: {
      client: { account: { address: opts.account ?? "0xAaaa" } },
      storage: {
        async createContext() {
          return ctx;
        },
        async createContexts() {
          return [{ ...ctx }];
        },
        async prepare(o: { dataSize: bigint }) {
          prepared.push(o.dataSize);
          return { costs: { ready: o.dataSize <= opts.capBytes, depositNeeded: o.dataSize <= opts.capBytes ? 0n : 1n, rate: { perEpoch: 3n } } };
        },
        async upload() {
          await opts.hold;
          return { pieceCid: "bafy", size: 1 };
        },
        async download() {
          return new Uint8Array();
        },
      },
    },
  };
}

describe("Pay-funds reservation ledger", () => {
  it("counts what other in-flight adds of the same account reserved, and releases it", () => {
    const ledger = new ReservationLedger();
    const a = ledger.reserve("0xAB", 10n, 100n);
    const b = ledger.reserve("0xab", 5n, 50n);
    expect(ledger.others("0xAB", a)).toEqual({ amount: 5n, bytes: 50n, count: 1 });
    expect(ledger.others("0xother").count).toBe(0);
    b.update(7n);
    expect(ledger.others("0xab", a).amount).toBe(7n);
    b.release();
    a.release();
    expect(ledger.others("0xab").count).toBe(0);
  });

  it("two adds that start together cannot both spend the same funds; the reservation is released on confirm or fail", async () => {
    let finish!: () => void;
    const hold = new Promise<void>((resolve) => (finish = resolve));
    const { synapse, prepared } = synapseWith({ capBytes: 150n, hold });
    const storage = createSynapseStorage(synapse as never, { dataSetId: 9n });
    const first = storage.put(new Uint8Array(100));
    await new Promise((resolve) => setTimeout(resolve, 5));
    // The second add alone fits (100 <= 150), but with the first one reserved the combined 200 does not: refused, nothing waited on chain.
    await expect(storage.put(new Uint8Array(100))).rejects.toThrow(/Deposit at least/);
    expect(prepared).toEqual([100n, 200n]);
    expect(payReservations.others("0xAaaa").count).toBe(1); // the refused add released its own reservation
    finish();
    await first;
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(payReservations.others("0xAaaa").count).toBe(0); // released on confirm
    await expect(storage.put(new Uint8Array(100))).resolves.toBeDefined(); // fits again
  });

  it("prices the worst case from FWSS pricing, and prefers Curio's payerCost when present (feature-detected)", () => {
    expect(worstCaseCost({ rate: { perEpoch: 2n } }, ADD_FUNDS_MARGIN_EPOCHS)).toBe(2n * (LOCKUP_EPOCHS + ADD_FUNDS_MARGIN_EPOCHS));
    expect(worstCaseCost(undefined, 0n)).toBe(0n);
    const cost = payerCostFrom({ txHash: "0x1", payerCost: { lockupDelta: "100", rateDelta: 2, oneTime: 5n } });
    expect(cost).toEqual({ lockupDelta: 100n, rateDelta: 2n, oneTime: 5n });
    expect(payerCostAmount(cost!, 10n)).toBe(100n + 5n + 20n);
    expect(payerCostFrom({ PayerCost: { lockup_delta: "1", rate_delta: "1", one_time: "1" } })).toEqual({ lockupDelta: 1n, rateDelta: 1n, oneTime: 1n });
    expect(payerCostFrom({ txHash: "0x1" })).toBeUndefined();
    expect(payerCostFrom({ payerCost: { unrelated: 1 } })).toBeUndefined();
    expect(payerCostFrom(undefined)).toBeUndefined();
  });
});
