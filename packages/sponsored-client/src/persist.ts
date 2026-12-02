import type { Address, Hex } from "viem";
import { type ChainChoice, readNetworkPreference } from "./config.js";
import { namespacedStorageKey, readNamespacedStorage, removeNamespacedStorage, writeNamespacedStorage } from "./storage-keys.js";

/** Seven days. Renew extends the same key; it does not mint a new one. */
export const SESSION_TTL_SEC = 7 * 24 * 60 * 60;
export const SESSION_ORIGIN = "fifolders";
const SESSION_SKEW_SEC = 60n;

export const PASSKEY_KEY = "fifolders:passkey";
export const WALLET_KEY = "fifolders:wallet";

export function walletStorageKey(chain: ChainChoice = readNetworkPreference()): string {
  return namespacedStorageKey(WALLET_KEY, chain);
}

export function passkeyStorageKey(chain: ChainChoice = readNetworkPreference()): string {
  return namespacedStorageKey(PASSKEY_KEY, chain);
}

export interface StoredSession {
  v: 1;
  chainId: number;
  root: Address;
  privateKey: Hex;
  sessionAddress: Address;
  expiry: string;
}

export interface StoredPasskey {
  credentialId: string;
  x: Hex;
  y: Hex;
}

export interface StoredWallet {
  rdns: string;
  address: Address;
  chain: "calibration" | "mainnet";
}

/** Storage keys are per account. No account yet (null root) is a clear error, never a `toLowerCase` TypeError. */
export const NO_ACCOUNT_ERROR = "No storage account is bound to this browser yet. Sign in again in a moment.";
function accountKey(root: string | null | undefined): string {
  if (!root) throw new Error(NO_ACCOUNT_ERROR);
  return root.toLowerCase();
}

export function sessionStorageKey(chainId: number, root: string): string {
  return `fifolders:session:${chainId}:${accountKey(root)}`;
}

export function datasetStorageKey(chainId: number, root: string): string {
  return `fifolders:dataset:${chainId}:${accountKey(root)}`;
}

export function loadSession(chainId: number, root: string): StoredSession | null {
  if (!root) return null;
  const raw = localStorage.getItem(sessionStorageKey(chainId, root));
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as StoredSession;
    if (parsed?.v !== 1 || !parsed.privateKey || !parsed.sessionAddress || !parsed.expiry) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveSession(session: StoredSession): void {
  localStorage.setItem(sessionStorageKey(session.chainId, session.root), JSON.stringify(session));
}

export function clearSession(chainId: number, root: string): void {
  if (!root) return;
  localStorage.removeItem(sessionStorageKey(chainId, root));
  clearFreshLogin(chainId, root);
}

/** Trust a loginAndFund / sponsored grant receipt for this long even if the RPC still reads zero expiries. */
export const FRESH_LOGIN_MS = 10 * 60 * 1000;

export function sessionLoginStorageKey(chainId: number, root: string): string {
  return `fifolders:session-login:${chainId}:${accountKey(root)}`;
}

/** Persist the fresh-login receipt so a reload still trusts it (in-memory confirmedLogins is lost). */
export function markFreshLogin(chainId: number, root: string, atMs: number = Date.now()): void {
  localStorage.setItem(sessionLoginStorageKey(chainId, root), String(atMs));
}

export function clearFreshLogin(chainId: number, root: string): void {
  if (!root) return;
  localStorage.removeItem(sessionLoginStorageKey(chainId, root));
}

export function isFreshLogin(chainId: number, root: string, nowMs: number = Date.now()): boolean {
  if (!root) return false;
  const raw = localStorage.getItem(sessionLoginStorageKey(chainId, root));
  if (!raw) return false;
  const at = Number(raw);
  if (!Number.isFinite(at) || at <= 0 || nowMs - at >= FRESH_LOGIN_MS) {
    clearFreshLogin(chainId, root);
    return false;
  }
  return true;
}

export function sessionUsable(session: StoredSession | null, nowSec: bigint): boolean {
  if (!session) return false;
  return BigInt(session.expiry) > nowSec + SESSION_SKEW_SEC;
}

export function loadLastDataset(chainId: number, root: string): string | null {
  if (!root) return null;
  return localStorage.getItem(datasetStorageKey(chainId, root));
}

export function saveLastDataset(chainId: number, root: string, id: string): void {
  localStorage.setItem(datasetStorageKey(chainId, root), id);
}

export function loadPasskey(): StoredPasskey | null {
  try {
    const parsed = JSON.parse(readNamespacedStorage(PASSKEY_KEY) ?? "null") as StoredPasskey | null;
    return parsed?.credentialId && parsed.x && parsed.y ? parsed : null;
  } catch {
    return null;
  }
}

export function savePasskey(key: StoredPasskey): void {
  writeNamespacedStorage(PASSKEY_KEY, JSON.stringify(key));
}

export function loadStoredWallet(): StoredWallet | null {
  try {
    const parsed = JSON.parse(readNamespacedStorage(WALLET_KEY) ?? "null") as StoredWallet | null;
    if (!parsed?.address || parsed.address === "0x0000000000000000000000000000000000000000") return null;
    const chain = readNetworkPreference();
    if (parsed.chain && parsed.chain !== chain) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function pendingSessionStorageKey(chainId: number): string {
  return `fifolders:session:pending:${chainId}`;
}

export function loadPendingSession(chainId: number): StoredSession | null {
  const raw = localStorage.getItem(pendingSessionStorageKey(chainId));
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as StoredSession;
    if (parsed?.v !== 1 || !parsed.privateKey || !parsed.sessionAddress || !parsed.expiry) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function savePendingSession(session: StoredSession): void {
  localStorage.setItem(pendingSessionStorageKey(session.chainId), JSON.stringify(session));
}

export function clearPendingSession(chainId: number): void {
  localStorage.removeItem(pendingSessionStorageKey(chainId));
}

/** After handover: move the pre-checkout session key onto the assigned account address. */
export function bindPendingSession(chainId: number, root: Address): StoredSession | null {
  // No account yet: keep the pending key for the next bind instead of throwing.
  if (!root) return null;
  const pending = loadPendingSession(chainId);
  if (!pending) return null;
  const bound: StoredSession = { ...pending, root };
  saveSession(bound);
  clearPendingSession(chainId);
  return bound;
}
