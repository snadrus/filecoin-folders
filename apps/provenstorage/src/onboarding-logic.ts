import { folderCommitPermission } from "fil-folders";
import { AddPiecesPermission, DefaultFwssPermissions, SchedulePieceRemovalsPermission } from "@filoz/synapse-core/session-key";
import type { Address, Hex } from "viem";
import {
  clearFreshLogin,
  isFreshLogin,
  markFreshLogin,
  FRESH_LOGIN_MS,
  sessionLoginStorageKey,
  walletStorageKey,
  isSponsored,
} from "@provenstorage/sponsored-client";

export { clearFreshLogin, isFreshLogin, markFreshLogin, FRESH_LOGIN_MS, sessionLoginStorageKey, walletStorageKey };

/**
 * A ProvenStorage volume is one FolderRegistry head:
 * `(wallet, ns = keccak256("fil-folders"), key = keccak256(volumeName))`.
 * The head is a manifest of piece CIDs.
 *
 * A Synapse dataset is where those piece bytes are stored. One selected
 * dataset serves every volume for that wallet on that chain. The registry
 * does not store the dataset id; the browser does, at
 * `fifolders:dataset:<chainId>:<address>`. Creating a dataset writes metadata
 * `{ app: "fifolders", volume: "<name>" }` so the list can show which volume
 * opened it. Switching datasets changes where new uploads go. Downloads are
 * by piece CID, so pieces the provider still serves remain readable.
 */
export const SESSION_ORIGIN = "fifolders";
/** Seven days. Renew extends the same key; it does not mint a new one. */
export const SESSION_TTL_SEC = 7 * 24 * 60 * 60;
/** Block a session-key action when any permission expires inside this window. */
export const SESSION_RENEW_MARGIN_SEC = 5 * 60;
/**
 * Contract with Curio (Andy, t252u): never start an add-pieces with a session key that has less than this left.
 * Curio retries a post-201 add (revert / lost / reorg, 1.25x gas) for a while, and every retry needs the key to be valid.
 * Unlike {@link SESSION_RENEW_MARGIN_SEC} (drive-open gate) this only triggers a refresh before an add.
 */
export const SESSION_ADD_MIN_SEC = 2 * 60 * 60;
/** Show a non-blocking renew prompt when any permission expires inside this window. */
export const SESSION_WARN_SEC = 24 * 60 * 60;
/** Native FIL sent to the session key so later commits pay their own gas. */
export const SESSION_FUND_WEI = 50_000_000_000_000_000n;
/** USDFC deposited when storage payment is not ready. 18 decimals. */
export const PAYMENT_DEPOSIT = 5n * 10n ** 18n;
const SESSION_SKEW_SEC = 60n;

export type SessionGate = "ok" | "soon" | "expired";

/**
 * `expired` when any required permission is missing or inside the safety margin.
 * `soon` when every permission clears the margin but one expires within a day.
 * Callers pass one expiry per required permission (the four FWSS permissions plus folder commit).
 */
export function sessionGateFromExpiries(expiries: readonly bigint[], nowSec: bigint): SessionGate {
  if (expiries.length === 0) return "expired";
  const margin = nowSec + BigInt(SESSION_RENEW_MARGIN_SEC);
  if (expiries.some((expiry) => expiry <= margin)) return "expired";
  const warn = nowSec + BigInt(SESSION_WARN_SEC);
  if (expiries.some((expiry) => expiry <= warn)) return "soon";
  return "ok";
}

/**
 * A key that is registered but has less than {@link SESSION_ADD_MIN_SEC} (2 h) left is refreshed (a new addSessionKey)
 * before an add-pieces, instead of waiting for a registration that is already there. A key not registered yet is waited for.
 */
export function sessionKeyNeedsRefresh(expiries: readonly bigint[], nowSec: bigint): boolean {
  if (expiries.length === 0 || !expiries.every((expiry) => expiry > 0n)) return false;
  const floor = nowSec + BigInt(SESSION_ADD_MIN_SEC);
  return expiries.some((expiry) => expiry <= floor);
}

/** Thrown by `Synapse.create` when the session key's FWSS permissions are missing or expired. */
export const SESSION_PERMISSION_ERROR =
  "Session key does not have the required permissions. Please login and sync expirations with the session key first.";

export function isSessionPermissionError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? "");
  return message.includes("Session key does not have the required permissions");
}

/**
 * Wallet signatures, not connect prompts.
 * `loginAndFund` is 1. The payment fix is an ERC-2612 permit plus
 * `depositWithPermitAndApproveOperator`, so 2. A first encrypted volume adds
 * one `signTypedData`, then the signature is reused from localStorage.
 * A returning visit with a live session key is 0.
 */
export const SIGNATURES = {
  sessionLogin: 1,
  paymentFix: 2,
  encryptSign: 1,
  firstTimePaymentsReady: 1,
  firstTimePaymentsMissing: 3,
  returning: 0,
} as const;

export interface StoredSession {
  v: 1;
  chainId: number;
  root: Address;
  privateKey: Hex;
  sessionAddress: Address;
  expiry: string;
}

export interface DatasetRecord {
  id: string;
  provider: string;
  providerId: string;
  pieceCount: string;
  size: string;
  created: string;
  /** Holds a ProvenStorage manifest (a FolderRegistry commit points at one of its pieces). */
  drive?: boolean;
  /** Volume name for that manifest, when known. */
  driveName?: string;
  /** Dataset metadata source, e.g. "filecoin-pin" for Filecoin Pin's Filecoin Drive. */
  source?: string;
  /** "private" when the data set has `read=restricted` (only key holders can fetch its pieces). */
  visibility?: "public" | "private" | "encrypted";
}

export interface WalletPanel {
  address: string;
  fil: string;
  usdfc: string;
  /** Payments-contract deposit, formatted. */
  deposit: string;
  /** Raw atto-USDFC available in Filecoin Pay. Empty before the wallet is connected. */
  availableFunds: string;
  /** Raw atto-USDFC per epoch across the wallet's rails. */
  lockupRate: string;
  ens?: string;
  paymentsReady: boolean;
  sessionReady: boolean;
  /** No local key yet, but this browser's registration (authorize) is in flight. */
  sessionPending?: boolean;
  sessionExpiry: string;
  datasets: DatasetRecord[];
  selectedDatasetId: string;
  /** True when the only sensible next step is creating a dataset. */
  createPrimary: boolean;
  /** True when no saved preference matched and the newest dataset was picked for the user. */
  autoPicked?: boolean;
  legacyRegistry: boolean;
  signatures: number;
  connectPrompts: number;
}

export function provenstoragePermissions(): Hex[] {
  return [...DefaultFwssPermissions, folderCommitPermission()];
}

/** Gasless mode: scopes LockedSignerAccount.addSessionKey grants (the sponsor creates datasets; commits go through Execute). */
export function sponsoredPermissions(): Hex[] {
  return [AddPiecesPermission, SchedulePieceRemovalsPermission];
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

/** After handover: attach the pre-checkout session key to the assigned account. */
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

export function sessionUsable(session: StoredSession | null, nowSec: bigint): boolean {
  if (!session) return false;
  const expiry = BigInt(session.expiry);
  return expiry > nowSec + SESSION_SKEW_SEC;
}

/** Shown when a write waits for the sponsor's factory.assign / SKR login and it does not land in time. */
export const SESSION_NOT_LANDED_ERROR =
  "Session key is not yet registered on Filecoin (account handover is still confirming). Wait a moment and save again.";

/**
 * Wait until SessionKeyRegistry reports a live expiry for the stored key.
 * Pool checkout grants the key off-chain immediately; addPieces is rejected with InvalidSignature
 * until factory.assign installs it. A timed-out wait is terminal — do not loop addPieces.
 */
export async function waitForSessionLogin(input: {
  expiries: () => Promise<readonly bigint[]>;
  nowSec?: () => bigint;
  sleep?: (ms: number) => Promise<void>;
  timeoutMs?: number;
  intervalMs?: number;
  onWait?: (elapsedSec: number) => void;
}): Promise<void> {
  const nowSec = input.nowSec ?? (() => BigInt(Math.floor(Date.now() / 1000)));
  const sleep = input.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const timeoutMs = input.timeoutMs ?? 180_000;
  const intervalMs = input.intervalMs ?? 2_000;
  const started = Date.now();
  const deadline = started + timeoutMs;
  for (;;) {
    const expiries = await input.expiries().catch(() => [0n] as const);
    if (sessionGateFromExpiries(expiries, nowSec()) !== "expired") return;
    const left = deadline - Date.now();
    if (left <= 0) throw new Error(SESSION_NOT_LANDED_ERROR);
    input.onWait?.(Math.round((Date.now() - started) / 1000));
    await sleep(Math.min(intervalMs, left));
  }
}

export function loadLastDataset(chainId: number, root: string): string | null {
  if (!root) return null;
  return localStorage.getItem(datasetStorageKey(chainId, root));
}

export function saveLastDataset(chainId: number, root: string, id: string): void {
  localStorage.setItem(datasetStorageKey(chainId, root), id);
}

/** Preferred (last picked) dataset, otherwise the newest ProvenStorage drive, otherwise the newest one, so connect lands straight in a drive. */
export function chooseDataset(datasets: { id: string; drive?: boolean }[], lastUsed: string | null): { selectedId: string | null; auto: boolean } {
  if (lastUsed && datasets.some((dataset) => dataset.id === lastUsed)) {
    return { selectedId: lastUsed, auto: true };
  }
  const drives = datasets.filter((dataset) => dataset.drive && /^\d+$/.test(dataset.id));
  const numeric = datasets.filter((dataset) => /^\d+$/.test(dataset.id));
  const own = numeric.filter((dataset) => (dataset as { source?: string }).source !== "filecoin-pin" && (dataset as { source?: string }).source !== "filecoin-drive");
  const settled = drives.length ? drives : own.length ? own : numeric;
  const newest = settled.length
    ? settled.reduce((best, dataset) => (BigInt(dataset.id) > BigInt(best.id) ? dataset : best))
    : datasets[datasets.length - 1];
  return newest ? { selectedId: newest.id, auto: true } : { selectedId: null, auto: false };
}

/** Newest settled (numeric) dataset id, used for the "latest" marker. */
export function latestDatasetId(datasets: { id: string }[]): string {
  const settled = datasets.filter((dataset) => /^\d+$/.test(dataset.id));
  if (!settled.length) return "";
  return settled.reduce((best, dataset) => (BigInt(dataset.id) > BigInt(best.id) ? dataset : best)).id;
}

/** Auto-pick only counts when nothing saved matched one of the wallet's datasets. */
export function wasAutoPicked(datasets: { id: string }[], remembered: string | null, selectedId: string | null): boolean {
  if (!selectedId) return false;
  return !(remembered && datasets.some((dataset) => dataset.id === remembered));
}

export function paymentsReady(deposited: bigint, approved: boolean): boolean {
  return deposited > 0n && approved;
}

export function canEnter(panel: Pick<WalletPanel, "paymentsReady" | "sessionReady" | "selectedDatasetId" | "legacyRegistry">): boolean {
  if (!panel.paymentsReady || !panel.selectedDatasetId) return false;
  // Sponsored: the warm-pool bind is enough to open the drive. The session key may still
  // be landing on chain; writes wait on the addPieces SKR gate, not this screen.
  if (isSponsored()) return true;
  // Uploads always sign with the session key, so a legacy registry no longer skips it.
  return panel.sessionReady;
}

export function formatToken(value: bigint, decimals = 18, digits = 4): string {
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const base = 10n ** BigInt(decimals);
  const whole = abs / base;
  const frac = (abs % base).toString().padStart(decimals, "0").slice(0, digits).replace(/0+$/, "");
  const text = frac ? `${whole.toString()}.${frac}` : whole.toString();
  return negative ? `-${text}` : text;
}

export function formatExpiry(expirySec: bigint): string {
  if (expirySec <= 0n) return "";
  const ms = Number(expirySec) * 1000;
  if (!Number.isFinite(ms)) return "";
  return new Date(ms).toLocaleString();
}

export function datasetLabel(dataset: DatasetRecord): string {
  const created = dataset.created && dataset.created !== "—" ? ` · ${dataset.created}` : "";
  return `${dataset.provider} · ${dataset.pieceCount} pieces · ${dataset.size}${created}`;
}

export interface DriveMark {
  pieces: string;
  drive: boolean;
  driveName?: string;
}

export function driveMarkKey(chainId: number, root: string, id: string): string {
  return `fifolders:dataset-drive:${chainId}:${root.toLowerCase()}:${id}`;
}

/** Cached detection; stale once the dataset's piece count changes. */
export function loadDriveMark(chainId: number, root: string, id: string, pieces: string): DriveMark | null {
  try {
    const mark = JSON.parse(localStorage.getItem(driveMarkKey(chainId, root, id)) || "null") as DriveMark | null;
    return mark && mark.pieces === pieces ? mark : null;
  } catch {
    return null;
  }
}

export function saveDriveMark(chainId: number, root: string, id: string, mark: DriveMark): void {
  localStorage.setItem(driveMarkKey(chainId, root, id), JSON.stringify(mark));
}

/** Mark datasets whose piece list contains a known manifest piece CID (cid -> volume name or ""). */
export function markDrives<T extends { id: string }>(datasets: T[], pieces: Map<string, string[]>, manifests: Map<string, string>): (T & { drive: boolean; driveName?: string })[] {
  return datasets.map((dataset) => {
    const hit = (pieces.get(dataset.id) ?? []).find((cid) => manifests.has(cid));
    if (hit === undefined) return { ...dataset, drive: false };
    const name = manifests.get(hit) || "";
    return name ? { ...dataset, drive: true, driveName: name } : { ...dataset, drive: true };
  });
}

/**
 * True only when the registry answers with a different commit permission (a pre-session-key deployment).
 * A failed read is retried, then treated as current: guessing "legacy" would send every save through the
 * root wallet and pop an unexpected wallet prompt (e.g. from a ProvenPen save) instead of using the session key.
 */
export async function isLegacyRegistry(read: () => Promise<string>, expected: string, attempts = 3): Promise<boolean> {
  for (let i = 0; i < attempts; i++) {
    try {
      return (await read()).toLowerCase() !== expected.toLowerCase();
    } catch {
      if (i < attempts - 1) await new Promise((resolve) => setTimeout(resolve, 300 * (i + 1)));
    }
  }
  return false;
}
