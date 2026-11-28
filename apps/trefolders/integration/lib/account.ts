// Locked account helpers: create accounts through the factory and submit owner/session-signed Executes directly
// (an outsider pays the gas), so on-chain policy is tested without the sponsor's server-side filters.
import { decodeEventLog, encodeFunctionData, getAddress, parseAbi, type Address, type Hex } from "viem";
import { factoryAbi, readState } from "./deploy.js";
import { loadDevnet, waitReceipt, walletFor } from "./devnet.js";
import { executeTyped, type TestIdentity } from "./identity.js";
import { lockedAccountAbi } from "./client.js";

export const accountAbi = [
  ...lockedAccountAbi,
  ...parseAbi([
    "function requestDataSet(uint256 providerId, uint256 clientDataSetId, string[] keys, string[] values)",
    "function isOwnerAllowed(address target, uint256 value, bytes data) view returns (bool)",
    "error NotSweepable()",
    "error ValueNotAllowed()",
    "error NotUnassigned()",
  ]),
] as const;

export const skrAbi = parseAbi([
  "function login(address signer, uint256 expiry, bytes32[] permissions, string origin)",
  "function authorizationExpiry(address user, address signer, bytes32 permission) view returns (uint256)",
]);

const createdEvent = parseAbi(["event AccountCreated(address indexed account, address indexed owner, bytes32 passkeyX, uint256 salt)"]);

/** factory.create(owner | passkey) from `payerKey` (anyone may call create). */
export async function createAccount(payerKey: Hex, owner: { address?: Address; x?: Hex; y?: Hex }): Promise<Address> {
  const dn = loadDevnet();
  const st = readState();
  const zero = `0x${"0".repeat(64)}` as Hex;
  const args = [owner.address ?? "0x0000000000000000000000000000000000000000", owner.x ?? zero, owner.y ?? zero, BigInt(Date.now()), BigInt(Math.floor(Date.now() / 1000) + 365 * 86_400)] as const; // salt, sessionExpiry cap
  const hash = await walletFor(payerKey).writeContract({ address: st.factory, abi: factoryAbi, functionName: "create", args } as never);
  const receipt = await waitReceipt(hash);
  if (receipt.status !== "success") throw new Error(`create reverted ${hash}`);
  for (const log of receipt.logs) {
    try {
      const ev = decodeEventLog({ abi: createdEvent, data: log.data, topics: log.topics });
      return getAddress(ev.args.account);
    } catch {
      /* other log */
    }
  }
  throw new Error("no AccountCreated log");
}

export async function nonceOf(account: Address): Promise<bigint> {
  return (await loadDevnet().pub.readContract({ address: account, abi: accountAbi, functionName: "nonce" })) as bigint;
}

/** Sign Execute(target, value, data) with `signer` and submit it from `submitterKey`. Returns the mined status. */
export async function execute(
  account: Address,
  signer: TestIdentity,
  submitterKey: Hex,
  call: { target: Address; data: Hex; value?: bigint },
): Promise<{ status: "success" | "reverted"; hash: Hex }> {
  const dn = loadDevnet();
  const nonce = await nonceOf(account);
  const message = { target: getAddress(call.target), value: call.value ?? 0n, data: call.data, nonce, deadline: BigInt(Math.floor(Date.now() / 1000) + 3600) };
  const signature = await signer.signExecute(executeTyped(dn.chainId, account, message));
  // Fixed gas: a policy revert must be mined (not just refused by eth_estimateGas) to prove the chain enforces it.
  const hash = await walletFor(submitterKey).writeContract({
    address: account,
    abi: accountAbi,
    functionName: "execute",
    args: [message.target, message.value, message.data, message.nonce, message.deadline, signature],
    gas: 400_000_000n,
  } as never);
  const receipt = await waitReceipt(hash);
  return { status: receipt.status, hash };
}

/** Simulate Execute and return the revert error name (or "ok"). */
export async function simulateExecute(account: Address, signer: TestIdentity, from: Address, call: { target: Address; data: Hex; value?: bigint }): Promise<string> {
  const dn = loadDevnet();
  const nonce = await nonceOf(account);
  const message = { target: getAddress(call.target), value: call.value ?? 0n, data: call.data, nonce, deadline: BigInt(Math.floor(Date.now() / 1000) + 3600) };
  const signature = await signer.signExecute(executeTyped(dn.chainId, account, message));
  try {
    await dn.pub.simulateContract({ account: from, address: account, abi: accountAbi, functionName: "execute", args: [message.target, message.value, message.data, message.nonce, message.deadline, signature] } as never);
    return "ok";
  } catch (error) {
    const e = error as { cause?: { data?: { errorName?: string } }; shortMessage?: string; message?: string };
    return e.cause?.data?.errorName ?? e.shortMessage ?? String(e.message);
  }
}

export const addSessionKeyData = (key: Address, expiry: bigint) => encodeFunctionData({ abi: accountAbi, functionName: "addSessionKey", args: [key, expiry] });
