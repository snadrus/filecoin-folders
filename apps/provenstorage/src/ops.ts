/** Shared pending-op log. Editors on the same origin write `fel-save` rows here. */
import { namespacedChannel, namespacedStorageKey, readNamespacedStorage, writeNamespacedStorage } from "@provenstorage/sponsored-client";

export const OPS_KEY = "fifolders:ops";
export const OPS_CHANNEL = "fifolders-ops";
export const OPS_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

export type OpKind = "upload" | "dataset" | "session" | "deposit" | "commit" | "handover" | "fel-save" | "wallet";
export type OpStatus = "pending" | "sent" | "retrying" | "done" | "error";

export interface TrefoldersOp {
  id: string;
  v: 1;
  kind: OpKind;
  label: string;
  status: OpStatus;
  stage: string;
  path?: string;
  name?: string;
  size?: number;
  mime?: string;
  pieceCid?: string;
  txHash?: string;
  prevHead?: string;
  newHead?: string;
  content?: string;
  /** Editor title at save time; names the file. */
  title?: string;
  /** Secondary detail (cost, tx stage) shown under the purpose in the Transaction log. */
  detail?: string;
  volume?: string;
  owner?: string;
  error?: string;
  created: number;
  updated: number;
}

interface OpsFile {
  v: 1;
  ops: TrefoldersOp[];
}

/** Keep just-confirmed ops in storage briefly so the same tab can show them as Confirmed. */
export const DONE_GRACE_MS = 30_000;

export function loadOps(now = Date.now()): TrefoldersOp[] {
  const file = readFile();
  const kept = file.ops.filter((op) => now - op.updated <= OPS_MAX_AGE_MS && (op.status !== "done" || now - op.updated <= DONE_GRACE_MS));
  if (kept.length !== file.ops.length) writeFile({ v: 1, ops: kept }, false);
  return kept.filter((op) => op.status !== "done");
}

export function loadDoneOps(now = Date.now()): TrefoldersOp[] {
  const file = readFile();
  return file.ops.filter((op) => op.status === "done" && now - op.updated <= OPS_MAX_AGE_MS);
}

export function upsertOp(op: TrefoldersOp): void {
  const ops = readFile().ops.filter((item) => item.id !== op.id && item.status !== "done");
  ops.push({ ...op, v: 1, updated: op.updated || Date.now() });
  writeFile({ v: 1, ops }, true);
}

export function patchOp(id: string, patch: Partial<TrefoldersOp>): TrefoldersOp | null {
  const ops = readFile().ops;
  const current = ops.find((op) => op.id === id);
  if (!current) return null;
  const next = { ...current, ...patch, id, v: 1 as const, updated: Date.now() };
  writeFile({ v: 1, ops: ops.map((op) => (op.id === id ? next : op)) }, true);
  return next;
}

export function dropOp(id: string): void {
  const ops = readFile().ops.filter((op) => op.id !== id);
  writeFile({ v: 1, ops }, true);
}

/** The "Save pending" row ProvenStorage adds when it opens a new editor; the editor's first real save replaces it. */
export function dropFelPlaceholders(path: string, keepId: string): void {
  const file = readFile();
  const ops = file.ops.filter((op) => op.id === keepId || !(op.kind === "fel-save" && op.path === path && !op.content));
  if (ops.length !== file.ops.length) writeFile({ v: 1, ops }, true);
}

export function newOp(partial: Omit<TrefoldersOp, "v" | "created" | "updated" | "status" | "stage"> & { status?: OpStatus; stage?: string }): TrefoldersOp {
  const now = Date.now();
  return {
    ...partial,
    v: 1,
    status: partial.status ?? "pending",
    stage: partial.stage ?? "pending",
    created: now,
    updated: now,
  };
}

/** True when the editor snapshot is still the empty template and must not be uploaded. */
export function isBlankFelContent(raw: string): boolean {
  try {
    const parsed = JSON.parse(raw) as {
      type?: string;
      content?: { type?: string; text?: string }[];
      sheets?: { cells?: Record<string, unknown> }[];
    };
    if (parsed.type === "doc") {
      const blocks = parsed.content ?? [];
      return blocks.length === 0 || blocks.every((block) => !block.text);
    }
    if (parsed.type === "sheet") {
      const sheets = parsed.sheets ?? [];
      return sheets.every((sheet) => !sheet.cells || Object.keys(sheet.cells).length === 0);
    }
    if (parsed.type === "deck") {
      const slides = (parsed as { slides?: { objects?: { text?: { text?: string } }[] }[] }).slides ?? [];
      return slides.every((slide) => (slide.objects ?? []).every((obj) => !obj.text?.text || obj.text.text === "\n"));
    }
  } catch {
    return false;
  }
  return false;
}

export function opsStorageKey(): string {
  return namespacedStorageKey(OPS_KEY);
}

export function opsChannelName(): string {
  return namespacedChannel(OPS_CHANNEL);
}

function parseOps(raw: string | null): TrefoldersOp[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as OpsFile;
    if (!parsed || !Array.isArray(parsed.ops)) return [];
    return parsed.ops.filter((op) => op && op.v === 1 && typeof op.id === "string");
  } catch {
    return [];
  }
}

/** Prefer the record with document bytes, then the later update. */
function preferOp(a: TrefoldersOp, b: TrefoldersOp): TrefoldersOp {
  const aContent = Boolean(a.content && !isBlankFelContent(a.content));
  const bContent = Boolean(b.content && !isBlankFelContent(b.content));
  if (aContent !== bContent) return bContent ? b : a;
  return (b.updated ?? 0) >= (a.updated ?? 0) ? b : a;
}

function mergeOps(named: TrefoldersOp[], legacy: TrefoldersOp[]): TrefoldersOp[] {
  const byId = new Map<string, TrefoldersOp>();
  for (const op of [...named, ...legacy]) {
    const current = byId.get(op.id);
    byId.set(op.id, current ? preferOp(current, op) : op);
  }
  return [...byId.values()];
}

function readLegacyOps(): TrefoldersOp[] {
  if (typeof localStorage === "undefined") return [];
  try {
    return parseOps(localStorage.getItem(OPS_KEY));
  } catch {
    return [];
  }
}

function readFile(): OpsFile {
  const named = parseOps(readNamespacedStorage(OPS_KEY));
  // ProvenPen/ProvenGrid (collab-edit) still read and write the un-namespaced
  // `fifolders:ops` key and `fifolders-ops` channel. If the namespaced key
  // already holds a Save-pending placeholder, readNamespacedStorage will not
  // adopt the legacy key — merge so the editor's real content is not ignored.
  return { v: 1, ops: mergeOps(named, readLegacyOps()) };
}

function notifyOpsChannel(name: string): void {
  try {
    const channel = new BroadcastChannel(name);
    channel.postMessage({ v: 1 });
    channel.close();
  } catch {
    // BroadcastChannel is missing in a few test realms; the storage event still covers other tabs.
  }
}

function writeFile(file: OpsFile, notify: boolean): void {
  const raw = JSON.stringify(file);
  writeNamespacedStorage(OPS_KEY, raw);
  // Mirror so the editor tab (legacy key + storage listener) sees Saved / errors.
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(OPS_KEY, raw);
  } catch {
    /* private mode */
  }
  if (!notify) return;
  notifyOpsChannel(opsChannelName());
  notifyOpsChannel(OPS_CHANNEL);
}

/** Drop older pending commits so a retry only submits the latest tree (CAS). */
export function foldPendingCommits(keepId: string, volume?: string): void {
  const file = readFile();
  const keep = file.ops.find((op) => op.id === keepId);
  const scope = volume ?? keep?.volume;
  const ops = file.ops.filter((op) => {
    if (op.id === keepId) return true;
    if (op.kind === "commit" && (op.status === "pending" || op.status === "sent" || op.status === "retrying") && (!scope || !op.volume || op.volume === scope)) return false;
    return true;
  });
  if (ops.length !== file.ops.length) writeFile({ v: 1, ops }, true);
}
