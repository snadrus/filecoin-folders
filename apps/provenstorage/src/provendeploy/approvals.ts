/** Owner approvals shown on ProvenDeploy. Catalog is deployments/pending-approvals-<network>.json. */
import {
  decodeFunctionData,
  decodeFunctionResult,
  encodeFunctionData,
  getAddress,
  isAddress,
  isHex,
  parseAbiItem,
  toFunctionSelector,
  type AbiFunction,
  type Address,
  type Hex,
} from "viem";
import { configuredNetwork } from "@provenstorage/sponsored-client";
import mainnetCatalog from "../../../../deployments/pending-approvals-mainnet.json";
import calibrationCatalog from "../../../../deployments/pending-approvals-calibration.json";

export const DEFAULT_OWNER = "0xD62bD538bcEaB1284950E513f6Da796dD790642a" as Address;

export type ApprovalStatus = "pending" | "superseded" | "cancelled" | "done";

export interface PostCheck {
  /** eth_call signature, e.g. `implementation()(address)` or `owner()(address)`. */
  signature: string;
  equals: string;
  /** Defaults to the approval's `target`. */
  target?: string;
}

export interface ApprovalEntry {
  id: string;
  title: string;
  description: string;
  chainId: number;
  target: string;
  value: string;
  calldata: string;
  /** Function signature, e.g. `upgradeTo(address)` or `reclaim(address,uint256)`. Required for unknown selectors. */
  abi?: string;
  check: PostCheck;
  status?: ApprovalStatus;
  statusNote?: string;
}

export interface ApprovalCatalog {
  network: string;
  chainId: number;
  expectedOwner: string;
  entries: ApprovalEntry[];
}

/** Well-known owner functions. Unknown selectors need the entry's `abi` field. */
export const KNOWN_ABI = [
  "function upgradeTo(address newImplementation)",
  "function upgradeToAndCall(address newImplementation, bytes data)",
  "function transferOwnership(address newOwner)",
  "function acceptOwnership()",
] as const;

export function catalogForChain(chainId: number): ApprovalCatalog {
  const locked = configuredNetwork();
  const want = locked === "mainnet" ? 314 : locked === "calibration" ? 314159 : null;
  if (want != null && chainId !== want) {
    throw new Error(`Approvals catalog is locked to Filecoin ${locked} (chainId ${want}); cannot load chain ${chainId}.`);
  }
  const raw = chainId === 314 ? mainnetCatalog : chainId === 314159 ? calibrationCatalog : null;
  if (!raw) return { network: `chain-${chainId}`, chainId, expectedOwner: DEFAULT_OWNER, entries: [] };
  const catalog = raw as ApprovalCatalog;
  if (Number(catalog.chainId) !== chainId) {
    throw new Error(`Approvals catalog chainId ${catalog.chainId} does not match requested chain ${chainId}.`);
  }
  return catalog;
}

export function expectedOwnerOf(catalog: ApprovalCatalog): Address {
  return getAddress(catalog.expectedOwner || DEFAULT_OWNER);
}

export function parseFunctionAbi(signature: string): AbiFunction {
  const text = signature.trim().startsWith("function ") ? signature.trim() : `function ${signature.trim()}`;
  const item = parseAbiItem(text);
  if (item.type !== "function") throw new Error(`Not a function ABI: ${signature}`);
  return item;
}

/** Parse `implementation()(address)` or `implementation()` into a view ABI item. */
export function parseCheckAbi(signature: string): AbiFunction {
  const raw = signature.trim();
  const split = raw.match(/^(.+\))\(([^)]*)\)$/);
  if (split) {
    const [, head, ret] = split;
    const returns = ret && ret.trim() ? ` returns (${ret.trim()})` : "";
    return parseFunctionAbi(`${head}${returns}`);
  }
  return parseFunctionAbi(raw);
}

export function abiForCall(entry: Pick<ApprovalEntry, "abi" | "calldata">): AbiFunction {
  if (entry.abi) return parseFunctionAbi(entry.abi);
  const data = entry.calldata.trim();
  if (!isHex(data) || data.length < 10) throw new Error("calldata must be a 4-byte selector plus arguments");
  const selector = data.slice(0, 10).toLowerCase();
  for (const frag of KNOWN_ABI) {
    const item = parseFunctionAbi(frag);
    if (toFunctionSelector(item).toLowerCase() === selector) return item;
  }
  throw new Error(`Unknown selector ${selector}. Add an "abi" field (e.g. "reclaim(address,uint256)").`);
}

export interface DecodedArg {
  name: string;
  type: string;
  value: string;
}

export interface DecodedCall {
  name: string;
  signature: string;
  args: DecodedArg[];
}

export function formatAbiValue(value: unknown, type: string): string {
  if (typeof value === "bigint") return value.toString();
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "string") return type === "address" && isAddress(value) ? getAddress(value) : value;
  if (Array.isArray(value)) return `[${value.map((item, i) => formatAbiValue(item, type.replace(/(\[\])+$/, "") || "bytes")).join(", ")}]`;
  return String(value);
}

export function decodeApprovalCall(entry: Pick<ApprovalEntry, "abi" | "calldata">): DecodedCall {
  const abi = abiForCall(entry);
  const data = entry.calldata.trim() as Hex;
  const decoded = decodeFunctionData({ abi: [abi], data });
  const args = (abi.inputs ?? []).map((input, index) => ({
    name: input.name || `arg${index}`,
    type: input.type,
    value: formatAbiValue(decoded.args[index], input.type),
  }));
  const signature = `${abi.name}(${(abi.inputs ?? []).map((input) => input.type).join(",")})`;
  return { name: abi.name, signature, args };
}

export function valueWei(value: string): bigint {
  const raw = value.trim() || "0";
  if (raw.startsWith("0x") || raw.startsWith("0X")) return BigInt(raw);
  return BigInt(raw);
}

export function encodeCheckCall(check: PostCheck, fallbackTarget: string): { to: Address; data: Hex; abi: AbiFunction } {
  const abi = parseCheckAbi(check.signature);
  return {
    to: getAddress(check.target || fallbackTarget),
    data: encodeFunctionData({ abi: [abi], functionName: abi.name, args: [] }),
    abi,
  };
}

export function decodeCheckResult(abi: AbiFunction, data: Hex): string {
  const decoded = decodeFunctionResult({ abi: [abi], data });
  const outputs = abi.outputs ?? [];
  if (outputs.length <= 1) return formatAbiValue(decoded, outputs[0]?.type || "bytes");
  return formatAbiValue(decoded, "tuple");
}

export function checkHolds(actual: string, expected: string): boolean {
  const a = actual.trim();
  const b = expected.trim();
  if (!a || !b) return false;
  if (isAddress(a) && isAddress(b)) return getAddress(a) === getAddress(b);
  try {
    if (/^-?\d+$/.test(a) && /^-?\d+$/.test(b)) return BigInt(a) === BigInt(b);
  } catch {
    /* compare as text */
  }
  return a.toLowerCase() === b.toLowerCase();
}

export function displayStatus(entry: ApprovalEntry, holds: boolean | null): ApprovalStatus {
  if (holds) return "done";
  if (entry.status === "superseded" || entry.status === "cancelled" || entry.status === "done") return entry.status;
  return "pending";
}

export function approvalWarnings(input: {
  account?: string | null;
  walletChainId?: number | null;
  entry: ApprovalEntry;
  expectedOwner: string;
}): string[] {
  const warnings: string[] = [];
  const owner = getAddress(input.expectedOwner);
  if (input.account) {
    if (getAddress(input.account) !== owner) {
      warnings.push(`Connected account is not the required owner (${owner}). Connect that Ledger.`);
    }
  } else {
    warnings.push(`Connect the owner Ledger (${owner}) to sign.`);
  }
  if (input.walletChainId != null && Number(input.walletChainId) !== entryChainId(input.entry)) {
    warnings.push(`Wallet is on chain ${input.walletChainId}; this approval is on chain ${entryChainId(input.entry)}.`);
  }
  return warnings;
}

export function entryChainId(entry: ApprovalEntry): number {
  return Number(entry.chainId);
}

export function canSign(input: {
  entry: ApprovalEntry;
  holds: boolean | null;
  account?: string | null;
  walletChainId?: number | null;
  expectedOwner: string;
}): boolean {
  if (displayStatus(input.entry, input.holds) !== "pending") return false;
  if (!input.account) return false;
  if (getAddress(input.account) !== getAddress(input.expectedOwner)) return false;
  if (input.walletChainId != null && Number(input.walletChainId) !== entryChainId(input.entry)) return false;
  return true;
}

export function explorerAddressUrl(explorer: string | undefined, address: string): string | undefined {
  if (!explorer) return undefined;
  return explorer.endsWith("/") ? `${explorer}${address}` : `${explorer}/${address}`;
}

export function explorerTxUrl(explorer: string | undefined, hash: string): string | undefined {
  if (!explorer) return undefined;
  const base = explorer.replace(/\/address\/?$/, "/message/");
  return base.endsWith("/") ? `${base}${hash}` : `${base}/${hash}`;
}

export function validateCatalog(catalog: ApprovalCatalog): string[] {
  const errors: string[] = [];
  if (!isAddress(catalog.expectedOwner || DEFAULT_OWNER)) errors.push("expectedOwner must be an address");
  const locked = configuredNetwork();
  const want = locked === "mainnet" ? 314 : locked === "calibration" ? 314159 : null;
  if (want != null && Number(catalog.chainId) !== want) {
    errors.push(`catalog chainId ${catalog.chainId} does not match this build (${want})`);
  }
  const ids = new Set<string>();
  for (const entry of catalog.entries) {
    const prefix = entry.id || "(missing id)";
    if (catalog.chainId != null && Number(entry.chainId) !== Number(catalog.chainId)) {
      errors.push(`${prefix}: entry chainId ${entry.chainId} does not match catalog ${catalog.chainId}`);
    }
    if (want != null && Number(entry.chainId) !== want) {
      errors.push(`${prefix}: entry chainId ${entry.chainId} does not match this build (${want})`);
    }
    if (!entry.id) errors.push("entry is missing id");
    else if (ids.has(entry.id)) errors.push(`duplicate id ${entry.id}`);
    else ids.add(entry.id);
    if (!entry.title) errors.push(`${prefix}: missing title`);
    if (!isAddress(entry.target)) errors.push(`${prefix}: target must be an address`);
    if (!isHex(entry.calldata as Hex)) errors.push(`${prefix}: calldata must be hex`);
    if (!entry.check?.signature || entry.check.equals == null) errors.push(`${prefix}: check.signature and check.equals are required`);
    try {
      decodeApprovalCall(entry);
    } catch (error) {
      errors.push(`${prefix}: ${error instanceof Error ? error.message : String(error)}`);
    }
    try {
      if (entry.check?.signature) parseCheckAbi(entry.check.signature);
    } catch (error) {
      errors.push(`${prefix}: check ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return errors;
}
