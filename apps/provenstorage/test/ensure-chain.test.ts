import { describe, expect, it } from "vitest";
import { ensureChain } from "../src/session.js";

function mockWallet(chainId: string, switchTo?: string) {
  let current = chainId;
  const calls: string[] = [];
  const ethereum = {
    request: async ({ method, params }: { method: string; params?: unknown[] }) => {
      calls.push(method);
      if (method === "eth_chainId") return current;
      if (method === "wallet_switchEthereumChain") {
        if (switchTo) current = switchTo;
        else {
          const err = new Error("unrecognized") as Error & { code: number };
          err.code = 4902;
          throw err;
        }
        return null;
      }
      if (method === "wallet_addEthereumChain") {
        current = (params?.[0] as { chainId: string }).chainId;
        return null;
      }
      throw new Error(method);
    },
  };
  return { ethereum, calls, current: () => current };
}

describe("ensureChain", () => {
  it("refuses when the wallet stays on the wrong chain after a switch attempt", async () => {
    const wallet = mockWallet("0x1", "0x1");
    await expect(ensureChain(wallet.ethereum, "calibration")).rejects.toThrow(/wrong network/);
    await expect(ensureChain(wallet.ethereum, "mainnet")).rejects.toThrow(/wrong network/);
  });

  it("accepts a wallet already on the requested chain", async () => {
    await ensureChain(mockWallet("0x4cb2f").ethereum, "calibration");
    await ensureChain(mockWallet("0x13a").ethereum, "mainnet");
  });
});
