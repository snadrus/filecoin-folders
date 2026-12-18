import { NotFoundError, type Stat, type Volume } from "fil-folders";
import { namespacedStorageKey, readNamespacedStorage, writeNamespacedStorage } from "@provenstorage/sponsored-client";
import { isHiddenMetaPath } from "./shared-with-me.js";

interface SavedFile {
  path: string;
  mime?: string;
  b64?: string;
  dir?: boolean;
  /** App metadata is sealed so a share link is not plaintext in this snapshot. */
  sealed?: boolean;
}

const SEAL = new TextEncoder().encode("fifolders-e2e-meta-wrap-v1");

async function sealKey(): Promise<CryptoKey> {
  const raw = await crypto.subtle.digest("SHA-256", SEAL);
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}

async function sealBytes(plain: Uint8Array): Promise<Uint8Array> {
  const key = await sealKey();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const copy = new ArrayBuffer(plain.byteLength);
  new Uint8Array(copy).set(plain);
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, copy));
  const out = new Uint8Array(iv.byteLength + cipher.byteLength);
  out.set(iv, 0);
  out.set(cipher, iv.byteLength);
  return out;
}

async function openSealed(bytes: Uint8Array): Promise<Uint8Array> {
  const key = await sealKey();
  const iv = bytes.subarray(0, 12);
  const data = bytes.subarray(12);
  const copy = new ArrayBuffer(data.byteLength);
  new Uint8Array(copy).set(data);
  const ivCopy = new ArrayBuffer(iv.byteLength);
  new Uint8Array(ivCopy).set(iv);
  return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: ivCopy }, key, copy));
}

function key(owner: string, volumeName: string): string {
  return namespacedStorageKey(`fifolders:mem-volume:${owner.toLowerCase()}:${volumeName}`);
}

export function viewKey(owner: string, volumeName: string): string {
  return namespacedStorageKey(`fifolders:last-view:${owner.toLowerCase()}:${volumeName}`);
}

export interface SavedView {
  nav: string;
  cwd: string;
  volume: string;
}

export function loadSavedView(owner: string, volumeName: string): SavedView | null {
  const raw = readNamespacedStorage(`fifolders:last-view:${owner.toLowerCase()}:${volumeName}`) ?? localStorage.getItem(viewKey(owner, volumeName));
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as SavedView;
    if (!parsed?.cwd || !parsed.nav) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveView(owner: string, volumeName: string, view: SavedView): void {
  localStorage.setItem(viewKey(owner, volumeName), JSON.stringify(view));
}

let snapshot: Promise<void> = Promise.resolve();

/** One snapshot at a time, so a later save is not overwritten by an earlier walk. */
export function queueMemorySnapshot(volume: Volume, owner: string, volumeName: string): Promise<void> {
  const run = snapshot.then(() => persistMemoryVolume(volume, owner, volumeName));
  snapshot = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

export async function persistMemoryVolume(volume: Volume, owner: string, volumeName: string): Promise<void> {
  const saved: SavedFile[] = [];
  for (const entry of await walkAll(volume, "/")) {
    if (entry.type === "dir") {
      saved.push({ path: entry.path, dir: true });
      continue;
    }
    const bytes = await volume.get(entry.path);
    const stored = isHiddenMetaPath(entry.path) ? await sealBytes(bytes) : bytes;
    saved.push({ path: entry.path, mime: entry.mime || "application/octet-stream", b64: bytesToB64(stored), ...(isHiddenMetaPath(entry.path) ? { sealed: true } : {}) });
  }
  localStorage.setItem(key(owner, volumeName), JSON.stringify(saved));
}

export async function restoreMemoryVolume(volume: Volume, owner: string, volumeName: string): Promise<void> {
  const raw = readNamespacedStorage(`fifolders:mem-volume:${owner.toLowerCase()}:${volumeName}`) ?? localStorage.getItem(key(owner, volumeName));
  if (!raw) return;
  let saved: SavedFile[];
  try {
    saved = JSON.parse(raw) as SavedFile[];
  } catch {
    return;
  }
  if (!Array.isArray(saved) || !saved.length) return;
  await volume.tx(async (draft) => {
    for (const file of saved) {
      if (!file?.path) continue;
      const parent = file.path.split("/").slice(0, -1).join("/") || "/";
      if (parent !== "/") await draft.mkdir(parent);
      if (file.dir) {
        await draft.mkdir(file.path);
        continue;
      }
      if (!file.b64) continue;
      const bytes = b64ToBytes(file.b64);
      await draft.put(file.path, file.sealed ? await openSealed(bytes) : bytes, { mime: file.mime });
    }
  });
}

async function walkAll(volume: Volume, dir: string): Promise<Stat[]> {
  let entries: Stat[];
  try {
    entries = await volume.ls(dir);
  } catch (error) {
    if (error instanceof NotFoundError) return [];
    throw error;
  }
  const out: Stat[] = [];
  for (const entry of entries) {
    out.push(entry);
    if (entry.type === "dir") out.push(...(await walkAll(volume, entry.path)));
  }
  return out;
}

function bytesToB64(bytes: Uint8Array): string {
  let bin = "";
  for (const byte of bytes) bin += String.fromCharCode(byte);
  return btoa(bin);
}

function b64ToBytes(value: string): Uint8Array {
  const bin = atob(value);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}
