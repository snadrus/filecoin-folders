import { describe, expect, it } from "vitest";
import { pollForReceipt } from "../src/registry/viem.js";
import type { Hex, TransactionReceipt } from "viem";

function receipt(hash: Hex): TransactionReceipt {
  return { transactionHash: hash, blockHash: "0xabc", blockNumber: 1n, status: "success", logs: [] } as unknown as TransactionReceipt;
}

describe("pollForReceipt", () => {
  it("returns as soon as getTransactionReceipt has a block hash", async () => {
    const hash = "0x01" as Hex;
    let calls = 0;
    const got = await pollForReceipt(
      {
        async getTransactionReceipt() {
          calls += 1;
          if (calls < 3) throw new Error("TransactionReceiptNotFoundError");
          return receipt(hash);
        },
      },
      hash,
      { pollMs: 1, timeoutMs: 1_000 },
    );
    expect(got.blockHash).toBe("0xabc");
    expect(calls).toBe(3);
  });

  it("retries FEVM null-round errors", async () => {
    const hash = "0x02" as Hex;
    let calls = 0;
    const got = await pollForReceipt(
      {
        async getTransactionReceipt() {
          calls += 1;
          if (calls === 1) throw new Error('requested epoch was a null round');
          return receipt(hash);
        },
      },
      hash,
      { pollMs: 1, timeoutMs: 1_000 },
    );
    expect(got.status).toBe("success");
    expect(calls).toBe(2);
  });

  it("times out when the receipt never appears", async () => {
    await expect(
      pollForReceipt(
        { async getTransactionReceipt() { return null as never; } },
        "0x03" as Hex,
        { pollMs: 1, timeoutMs: 20 },
      ),
    ).rejects.toThrow(/timed out waiting for 0x03/);
  });

  it("uses a custom waiter when createViemRegistry is given waitForReceipt", async () => {
    const { createViemRegistry } = await import("../src/registry/viem.js");
    let waited = "";
    const custom = async (hash: Hex) => {
      waited = hash;
      return receipt(hash);
    };
    const registry = createViemRegistry({
      address: "0x0000000000000000000000000000000000000009",
      publicClient: {
        getTransactionReceipt: async () => { throw new Error("should not use default poll"); },
        readContract: async () => ["0x", 1n],
      } as never,
      walletClient: {
        account: "0x0000000000000000000000000000000000000001",
        chain: { id: 1 },
        writeContract: async () => "0xdead" as Hex,
      } as never,
      scanCache: null,
      migrate: false,
      waitForReceipt: custom,
    });
    const piece = new Uint8Array(32);
    const record = await registry.commit({
      owner: "0x0000000000000000000000000000000000000001",
      ns: "0x00",
      key: "0x00",
      pieceCid: piece,
      prevPieceCid: new Uint8Array(),
    });
    expect(waited).toBe("0xdead");
    expect(record.txHash).toBe("0xdead");
  });
});
