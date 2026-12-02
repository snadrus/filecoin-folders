// FOC devnet access for the integration suite: chain, RPC, funded users, approved provider.
// Reads foc-devnet's devnet-info.json (DEVNET_INFO, default ~/.foc-devnet/state/latest/devnet-info.json).
// Devnet keys are throwaway local-chain keys; never print them.
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { toChain, validateDevnetInfo } from "@filoz/synapse-core/devnet";
import {
  createPublicClient,
  createWalletClient,
  encodeFunctionData,
  getAddress,
  http,
  parseAbi,
  parseEther,
  parseUnits,
  type Address,
  type Hex,
  type PublicClient,
  type TransactionReceipt,
} from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

export const DEVNET_INFO = process.env.DEVNET_INFO ?? join(homedir(), ".foc-devnet/state/latest/devnet-info.json");

export function devnetAvailable(): boolean {
  return existsSync(DEVNET_INFO);
}

export interface Devnet {
  chain: ReturnType<typeof toChain>;
  rpc: string;
  chainId: number;
  users: { name: string; address: Address; key: Hex }[];
  providers: { id: bigint; serviceURL: string; approved: boolean }[];
  contracts: { usdfc: Address; pay: Address; fwss: Address; pdp: Address; skr: Address; spRegistry: Address; multicall3: Address };
  pub: PublicClient;
}


/** Poll eth_getTransactionReceipt. viem's waitForTransactionReceipt walks blocks by number and Lotus answers null
 *  rounds with an error, which viem surfaces as an unhandled rejection. */
export async function waitReceipt(hash: Hex, timeoutMs = 300_000): Promise<TransactionReceipt> {
  const dn = loadDevnet();
  const end = Date.now() + timeoutMs;
  for (;;) {
    try {
      const receipt = await dn.pub.getTransactionReceipt({ hash });
      if (receipt) {
        // Lotus executes a tipset's messages in the next one: wait until the state that includes this tx is the head
        // (otherwise a just-funded address is still "actor not found" for nonce lookups).
        while ((await dn.pub.getBlockNumber({ cacheTime: 0 })) <= receipt.blockNumber + 1n && Date.now() < end) {
          await new Promise((resolve) => setTimeout(resolve, 1_000));
        }
        return receipt;
      }
    } catch {
      // not mined yet (or a transient RPC error)
    }
    if (Date.now() > end) throw new Error(`timed out waiting for ${hash}`);
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
}

/** Wait until the head is two tipsets past now, so Lotus has executed everything mined so far ("latest" reads see it). */
export async function settleChain(): Promise<void> {
  const dn = loadDevnet();
  const start = await dn.pub.getBlockNumber({ cacheTime: 0 });
  while ((await dn.pub.getBlockNumber({ cacheTime: 0 })) < start + 2n) await new Promise((resolve) => setTimeout(resolve, 1_000));
}

let cached: Devnet | undefined;

export function loadDevnet(): Devnet {
  if (cached) return cached;
  const raw = JSON.parse(readFileSync(DEVNET_INFO, "utf8"));
  // foc-devnet v2 (Postgres/Scylla instead of Yugabyte) is newer than the schema in synapse-core 0.4.1; the fields we use
  // are unchanged, so present it as v1.
  if (raw.version === 2) {
    raw.version = 1;
    for (const sp of raw.info?.pdp_sps ?? []) sp.yugabyte ??= { web_ui_url: "http://localhost:1", master_rpc_port: 1, ysql_port: sp.database?.postgres_port ?? 1 };
  }
  const parsed = validateDevnetInfo(raw);
  const chain = toChain(parsed);
  const info = parsed.info;
  const rpc = process.env.DEVNET_RPC ?? info.lotus.host_rpc_url;
  const pub = createPublicClient({ chain: chain as never, transport: http(rpc, { retryCount: 3 }) }) as unknown as PublicClient;
  cached = {
    chain,
    rpc,
    chainId: chain.id,
    users: info.users.map((u) => ({ name: u.name, address: getAddress(u.evm_addr), key: (u.private_key_hex.startsWith("0x") ? u.private_key_hex : `0x${u.private_key_hex}`) as Hex })),
    providers: info.pdp_sps.map((sp) => ({ id: BigInt(sp.provider_id), serviceURL: sp.pdp_service_url, approved: sp.is_approved })),
    contracts: {
      usdfc: getAddress(info.contracts.mockusdfc_addr),
      pay: getAddress(info.contracts.filecoin_pay_v1_addr),
      fwss: getAddress(info.contracts.fwss_service_proxy_addr),
      pdp: getAddress(info.contracts.pdp_verifier_proxy_addr),
      skr: getAddress(info.contracts.session_key_registry_addr),
      spRegistry: getAddress(info.contracts.service_provider_registry_proxy_addr),
      multicall3: getAddress(info.contracts.multicall3_addr),
    },
    pub,
  };
  return cached;
}

export function walletFor(key: Hex) {
  const dn = loadDevnet();
  return createWalletClient({ account: privateKeyToAccount(key), chain: dn.chain as never, transport: http(dn.rpc, { retryCount: 3 }) });
}

export const erc20 = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function transfer(address,uint256) returns (bool)",
  "function approve(address,uint256) returns (bool)",
  "function mint(address,uint256)",
]);
export const payAbi = parseAbi([
  "function accounts(address token, address owner) view returns (uint256 funds, uint256 lockupCurrent, uint256 lockupRate, uint256 lockupLastSettledAt)",
  "function withdraw(address token, uint256 amount)",
  "function withdrawTo(address token, address to, uint256 amount)",
  "function deposit(address token, address to, uint256 amount) payable",
]);

/** Send a tx from a devnet key and wait for its receipt (throws on revert). */
export async function send(key: Hex, to: Address | undefined, data: Hex, value = 0n): Promise<Hex> {
  const dn = loadDevnet();
  const wallet = walletFor(key);
  const hash = await wallet.sendTransaction({ to: to ?? null, data, value } as never);
  const receipt = await waitReceipt(hash);
  if (receipt.status !== "success") throw new Error(`reverted: ${hash}`);
  return hash;
}

export async function deploy(key: Hex, bytecode: Hex): Promise<Address> {
  const dn = loadDevnet();
  const wallet = walletFor(key);
  const hash = await wallet.sendTransaction({ data: bytecode } as never);
  const receipt = await waitReceipt(hash);
  if (receipt.status !== "success" || !receipt.contractAddress) throw new Error(`deploy failed: ${hash}`);
  return getAddress(receipt.contractAddress);
}

/** A fresh throwaway key funded from a devnet user: `fil` FIL and `usdfc` minted MockUSDFC. Never printed. */
/** The devnet user with the most FIL (each starts with 1000; repeated runs drain them unevenly). */
export async function richestUser() {
  const dn = loadDevnet();
  const balances = await Promise.all(dn.users.map((u) => dn.pub.getBalance({ address: u.address })));
  return dn.users[balances.indexOf(balances.reduce((a, b) => (b > a ? b : a)))]!;
}

/** Send what is left on a throwaway devnet key back to a devnet user (keeps repeated runs from draining the faucet). */
export async function reclaim(key: Hex): Promise<void> {
  const dn = loadDevnet();
  const from = privateKeyToAccount(key).address;
  const balance = await dn.pub.getBalance({ address: from });
  const fee = parseEther("1");
  if (balance <= fee) return;
  await send(key, dn.users[0]!.address, "0x", balance - fee).catch(() => undefined);
}

export async function freshKey(opts: { fil?: string; usdfc?: string } = {}): Promise<{ key: Hex; address: Address }> {
  const dn = loadDevnet();
  const key = generatePrivateKey();
  const address = privateKeyToAccount(key).address;
  const faucet = await richestUser();
  if (opts.fil && opts.fil !== "0") await send(faucet.key, address, "0x", parseEther(opts.fil));
  if (opts.usdfc && opts.usdfc !== "0") await send(faucet.key, dn.contracts.usdfc, encodeFunctionData({ abi: erc20, functionName: "mint", args: [address, parseUnits(opts.usdfc, 18)] }));
  return { key, address };
}

export async function payFunds(account: Address): Promise<bigint> {
  const dn = loadDevnet();
  const [funds] = (await dn.pub.readContract({ address: dn.contracts.pay, abi: payAbi, functionName: "accounts", args: [dn.contracts.usdfc, account] })) as readonly bigint[];
  return funds!;
}

export async function usdfcBalance(who: Address): Promise<bigint> {
  const dn = loadDevnet();
  return (await dn.pub.readContract({ address: dn.contracts.usdfc, abi: erc20, functionName: "balanceOf", args: [who] })) as bigint;
}
