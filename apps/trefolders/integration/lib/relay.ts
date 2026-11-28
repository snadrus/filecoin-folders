// Client side of POST /execute: sign Execute for the account and hand it to the sponsor (as the browser does).
import { getAddress, type Address, type Hex } from "viem";
import { loadDevnet, waitReceipt } from "./devnet.js";
import { nonceOf } from "./account.js";
import { executeTyped, type TestIdentity } from "./identity.js";
import type { Sponsor } from "./sponsor.js";

export async function relay(sp: Sponsor, account: Address, signer: TestIdentity, call: { target: Address; data: Hex; value?: bigint }) {
  const dn = loadDevnet();
  const nonce = await nonceOf(account);
  const message = { target: getAddress(call.target), value: call.value ?? 0n, data: call.data, nonce, deadline: BigInt(Math.floor(Date.now() / 1000) + 3600) };
  const signature = await signer.signExecute(executeTyped(dn.chainId, account, message));
  return sp.call<{ hash?: Hex; error?: string; retryAfter?: number; limit?: string }>("/execute", { account, ...message, signature });
}

export async function mined(hash: Hex) {
  return waitReceipt(hash);
}
