/** Share links this browser has opened or the person pasted in. The link itself is the record. */

export interface SharedLink {
  url: string;
  name: string;
  kind: string;
  openedAt: number;
}

/** Hidden file in a private volume. The volume encrypts it; listings skip the folder. */
export const SHARED_META_PATH = "/.provenstorage/shared-with-me.json";
export const SHARED_PRIVATE_NOTE = "Saving Shared with me needs a private volume.";
const META_DIR = "/.provenstorage";
const STORAGE_MARK = "fifolders:shared-with-me";

export function isHiddenMetaPath(path: string): boolean {
  return path === META_DIR || path.startsWith(`${META_DIR}/`);
}

export function isSharedStorageKey(key: string): boolean {
  return key.includes(STORAGE_MARK);
}

/** Drop every leftover plaintext copy, namespaced or not. */
export function scrubSharedStorage(storage: Pick<Storage, "length" | "key" | "removeItem">): void {
  const drop: string[] = [];
  for (let i = 0; i < storage.length; i += 1) {
    const key = storage.key(i);
    if (key && isSharedStorageKey(key)) drop.push(key);
  }
  for (const key of drop) storage.removeItem(key);
}

const CAP = 100;

export function shareKind(name: string): string {
  const lower = name.toLowerCase();
  if (/\.(pspen|fipen|trepen|felarumi|md|txt|docx?)$/.test(lower)) return "Document";
  if (/\.(psgrid|figrid|tregrid|felanumio|csv|xlsx?)$/.test(lower)) return "Spreadsheet";
  if (/\.(psdeck|pptx)$/.test(lower)) return "Presentation";
  if (lower.endsWith(".psboard")) return "Whiteboard";
  if (/\.(png|jpe?g|gif|webp|svg)$/.test(lower)) return "Image";
  if (lower.endsWith(".pdf")) return "PDF";
  if (/\.(mp4|webm|mov|mkv)$/.test(lower)) return "Video";
  if (/\.(mp3|wav|m4a|ogg)$/.test(lower)) return "Audio";
  if (!lower.includes(".")) return "Folder";
  return "File";
}

/** A private share page, or any http(s) link that names the item. */
export function describeShareUrl(raw: string, openedAt = Date.now()): SharedLink | null {
  const text = raw.trim();
  if (!text) return null;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const fromQuery = url.searchParams.get("name") || url.searchParams.get("filename") || "";
  const fromPath = (url.searchParams.get("path") || "").split("/").filter(Boolean).pop() || "";
  const tail = decodeURIComponent(url.pathname.split("/").filter(Boolean).pop() || "");
  const namedTail = tail && tail !== "share" && tail !== "piece" ? tail : "";
  const name = decodeURIComponent(fromQuery || fromPath || namedTail || "Shared item");
  return { url: url.href, name, kind: shareKind(name), openedAt };
}

function fragmentBody(hash: string): string {
  const raw = hash.startsWith("#") ? hash.slice(1) : hash;
  if (!raw.startsWith("fp=")) return raw;
  const value = raw.slice(3);
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** A private-share fragment (`v=pf1` / `v=pg1`) with the fields the decoder requires. */
function decodableSharePayload(body: string): boolean {
  if (!body || body.startsWith("/")) return false;
  const params = new URLSearchParams(body);
  const kind = params.get("v");
  if (kind !== "pf1" && kind !== "pg1") return false;
  const by = params.get("by") ?? "";
  return Boolean(params.get("d") && params.get("k") && /^0x[0-9a-fA-F]{40}$/.test(by));
}

function publicShareSearch(url: URL): boolean {
  const cid = url.searchParams.get("cid") ?? "";
  if (/^[a-z0-9]{20,120}$/i.test(cid)) return true;
  const src = url.searchParams.get("src") ?? "";
  try {
    return Boolean(src && /^https?:$/.test(new URL(src).protocol));
  } catch {
    return false;
  }
}

/**
 * The open page is a share link: `/share/` with a share fragment or a public cid/src,
 * a `#fp=` fragment, or a decodable private-share payload. A folder hash or any other
 * long hash is not one.
 */
export function pageLooksShared(href: string): boolean {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return false;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return false;
  const hash = url.hash;
  if (hash.startsWith("#fp=") && hash.length > "#fp=".length) return true;
  const body = fragmentBody(hash);
  if (decodableSharePayload(body) || decodableSharePayload(hash.replace(/^#/, ""))) return true;
  if (!url.pathname.includes("/share")) return false;
  return publicShareSearch(url);
}

export function parseSharedList(raw: string): SharedLink[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const out: SharedLink[] = [];
  for (const item of parsed) {
    if (!item || typeof item !== "object") continue;
    const record = item as Partial<SharedLink>;
    if (typeof record.url !== "string") continue;
    const openedAt = typeof record.openedAt === "number" ? record.openedAt : Date.now();
    const link = describeShareUrl(record.url, openedAt);
    if (link) out.push(link);
  }
  return out.slice(0, CAP);
}

export function rememberShare(links: readonly SharedLink[], raw: string, openedAt = Date.now()): SharedLink[] {
  const next = describeShareUrl(raw, openedAt);
  if (!next) return [...links];
  const rest = links.filter((link) => link.url !== next.url);
  return [next, ...rest].slice(0, CAP);
}

export function dropShare(links: readonly SharedLink[], url: string): SharedLink[] {
  return links.filter((link) => link.url !== url);
}
