import type { Stat } from "fil-folders";

export type NavId = "drive" | "recent" | "starred" | "shared" | "trash" | "loose" | "storage";
export type ViewMode = "list" | "grid";
export type SortKey = "name" | "owner" | "mtime" | "size" | "opened";
export type FelKind = "felarumi" | "felanumio" | "feladeck" | "felaboard";

export const TRASH_PATH = "/.trash";
export const METER_CAP = 5 * 1024 * 1024 * 1024;

export function parentPath(path: string): string {
  if (path === "/" || path === "") return "/";
  const trimmed = path.endsWith("/") && path.length > 1 ? path.slice(0, -1) : path;
  const index = trimmed.lastIndexOf("/");
  return index <= 0 ? "/" : trimmed.slice(0, index);
}

/** Drive's Recent view groups files by when they changed. */
export function recentGroup(mtime: number, now = Date.now()): string {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  const today = start.getTime();
  const day = 24 * 60 * 60 * 1000;
  if (mtime >= today) return "Today";
  if (mtime >= today - day) return "Yesterday";
  if (mtime >= today - 6 * day) return "Earlier this week";
  if (mtime >= today - 30 * day) return "Earlier this month";
  return "Older";
}

/** Drive's status line: "2 folders, 3 files". Empty when the folder is empty. */
export function itemCountLabel(entries: readonly { type: string }[]): string {
  const folders = entries.filter((entry) => entry.type === "dir").length;
  const files = entries.length - folders;
  const parts: string[] = [];
  if (folders === 1) parts.push("1 folder");
  else if (folders) parts.push(`${folders} folders`);
  if (files === 1) parts.push("1 file");
  else if (files) parts.push(`${files} files`);
  return parts.join(", ");
}

/** A search says "2 results". An ordinary folder still counts folders and files. */
export function statusCount(entries: readonly { type: string }[], query = ""): string {
  if (!query.trim()) return itemCountLabel(entries);
  if (entries.length === 1) return "1 result";
  if (entries.length) return `${entries.length} results`;
  return "";
}

export function baseName(path: string): string {
  if (path === "/" || path === "") return "";
  const trimmed = path.endsWith("/") ? path.slice(0, -1) : path;
  const index = trimmed.lastIndexOf("/");
  return trimmed.slice(index + 1);
}

export function matchesQuery(entry: { name: string; path: string }, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return entry.name.toLowerCase().includes(needle) || entry.path.toLowerCase().includes(needle);
}

/** Search type chips, in the order they appear. Empty is "Any type". */
export const TYPE_FILTERS = ["", "folder", "document", "spreadsheet", "image", "pdf", "video", "audio"] as const;
export type TypeFilter = (typeof TYPE_FILTERS)[number];

const TYPE_LABEL: Record<TypeFilter, string> = {
  "": "Any type",
  folder: "Folders",
  document: "Documents",
  spreadsheet: "Spreadsheets",
  image: "Images",
  pdf: "PDFs",
  video: "Videos",
  audio: "Audio",
};

export function typeFilterLabel(filter: TypeFilter): string {
  return TYPE_LABEL[filter];
}

export function matchesType(entry: { name: string; type: string; mime?: string }, filter: TypeFilter): boolean {
  if (!filter) return true;
  const name = entry.name.toLowerCase();
  const mime = (entry.mime ?? "").toLowerCase();
  if (filter === "folder") return entry.type === "dir";
  if (entry.type === "dir") return false;
  if (filter === "pdf") return mime === "application/pdf" || name.endsWith(".pdf");
  if (filter === "image") return mime.startsWith("image/") || /\.(png|jpe?g|gif|webp|svg)$/.test(name);
  if (filter === "video") return mime.startsWith("video/") || /\.(mp4|webm|mov|mkv)$/.test(name);
  if (filter === "audio") return mime.startsWith("audio/") || /\.(mp3|wav|m4a|ogg)$/.test(name);
  if (filter === "spreadsheet") return felKind(entry.name) === "felanumio" || name.endsWith(".csv");
  if (filter === "document") return felKind(entry.name) === "felarumi" || felKind(entry.name) === "feladeck" || felKind(entry.name) === "felaboard" || mime.startsWith("text/") || name.endsWith(".md") || name.endsWith(".txt") || name.endsWith(".pptx");
  return felKind(entry.name) === "felarumi" || mime.startsWith("text/") || name.endsWith(".md") || name.endsWith(".txt");
}

/** Search modified chips. Empty is "Any time". */
export const MODIFIED_FILTERS = ["", "today", "week", "month"] as const;
export type ModifiedFilter = (typeof MODIFIED_FILTERS)[number];

const MODIFIED_LABEL: Record<ModifiedFilter, string> = {
  "": "Any time",
  today: "Today",
  week: "Last 7 days",
  month: "Last 30 days",
};

export function modifiedFilterLabel(filter: ModifiedFilter): string {
  return MODIFIED_LABEL[filter];
}

/** Search location chips. Empty is the whole set of folders. */
export const LOCATION_FILTERS = ["", "folder"] as const;
export type LocationFilter = (typeof LOCATION_FILTERS)[number] | "starred" | "trash";

const LOCATION_LABEL: Record<LocationFilter, string> = {
  "": "Anywhere",
  folder: "This folder",
  starred: "Starred",
  trash: "Trash",
};

export function locationFilterLabel(filter: LocationFilter): string {
  return LOCATION_LABEL[filter];
}

/** "This folder" keeps the open folder and what is inside it. */
export function matchesLocation(path: string, cwd: string, filter: LocationFilter): boolean {
  if (filter === "trash") return isTrashPath(path);
  if (filter !== "folder") return true;
  const base = !cwd || cwd === "/" ? "" : cwd.replace(/\/$/, "");
  if (!base) return true;
  return path === base || path.startsWith(`${base}/`);
}

export type SizeFilter = "" | "small" | "medium" | "large";

const MB = 1024 * 1024;

/** Size bands for advanced search. Folders have no byte size, so a band keeps files only. */
export function matchesSize(type: string, size: number, filter: SizeFilter): boolean {
  if (!filter) return true;
  if (type !== "file") return false;
  if (filter === "small") return size < MB;
  if (filter === "medium") return size >= MB && size < 10 * MB;
  return size >= 10 * MB;
}

/** Inclusive calendar dates (yyyy-mm-dd). An empty bound is open. */
export function matchesDateRange(mtime: number, from: string, to: string, now = Date.now()): boolean {
  if (!from && !to) return true;
  const when = mtime > 0 && mtime < 10_000_000_000 ? mtime * 1000 : mtime || now;
  if (from) {
    const start = Date.parse(`${from}T00:00:00`);
    if (!Number.isNaN(start) && when < start) return false;
  }
  if (to) {
    const end = Date.parse(`${to}T23:59:59.999`);
    if (!Number.isNaN(end) && when > end) return false;
  }
  return true;
}

export function matchesModified(mtime: number, filter: ModifiedFilter, now = Date.now()): boolean {
  if (!filter) return true;
  const when = mtime < 10_000_000_000 ? mtime * 1000 : mtime;
  if (filter === "today") {
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    return when >= start.getTime();
  }
  const window = filter === "week" ? 7 : 30;
  return when >= now - window * 24 * 60 * 60 * 1000;
}

/** Folder icon colors, in the order the menu shows them. */
export const FOLDER_COLORS: { id: string; hex: string; label: string }[] = [
  { id: "yellow", hex: "#f9ab00", label: "Yellow" },
  { id: "orange", hex: "#e37400", label: "Orange" },
  { id: "red", hex: "#d93025", label: "Red" },
  { id: "purple", hex: "#a142f4", label: "Purple" },
  { id: "blue", hex: "#1a73e8", label: "Blue" },
  { id: "green", hex: "#188038", label: "Green" },
  { id: "gray", hex: "#5f6368", label: "Gray" },
];

export function folderColorHex(id: string): string {
  return FOLDER_COLORS.find((color) => color.id === id)?.hex ?? "";
}

export function joinPath(dir: string, name: string): string {
  const clean = name.replace(/^\/+/, "").replace(/\/+$/, "");
  if (!clean) return dir || "/";
  if (dir === "/" || dir === "") return `/${clean}`;
  return `${dir.replace(/\/+$/, "")}/${clean}`;
}

export function isTrashPath(path: string): boolean {
  return path === TRASH_PATH || path.startsWith(`${TRASH_PATH}/`);
}

export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function formatBytes(raw: number): string {
  const size = typeof raw === "bigint" || typeof raw === "string" ? toNumber(raw) : raw;
  if (!Number.isFinite(size) || size < 0) return "—";
  if (size < 1024) return `${Math.round(size)} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = size / 1024;
  let index = 0;
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024;
    index += 1;
  }
  const digits = value >= 100 || Math.abs(value - Math.round(value)) < 0.05 ? 0 : 1;
  return `${value.toFixed(digits)} ${units[index]}`;
}

export function meterPercent(used: number): number {
  if (used <= 0) return 0;
  return Math.max(2, Math.min(100, (used / METER_CAP) * 100));
}

export function formatWhen(ms: number, now = Date.now()): string {
  const date = new Date(toNumber(ms));
  if (Number.isNaN(date.getTime())) return "—";
  if (new Date(now).toDateString() === date.toDateString()) {
    return date.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  }
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

export function shortAddress(address: string): string {
  if (address.length < 12) return address;
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

export function felKind(name: string): FelKind | null {
  const lower = name.toLowerCase();
  if (lower.endsWith(".pspen") || lower.endsWith(".fipen") || lower.endsWith(".trepen") || lower.endsWith(".felarumi")) return "felarumi";
  if (lower.endsWith(".psgrid") || lower.endsWith(".figrid") || lower.endsWith(".tregrid") || lower.endsWith(".felanumio")) return "felanumio";
  if (lower.endsWith(".psdeck") || lower.endsWith(".pptx")) return "feladeck";
  if (lower.endsWith(".psboard")) return "felaboard";
  return null;
}

export function splitStem(name: string): { stem: string; ext: string } {
  const dot = name.lastIndexOf(".");
  if (dot <= 0) return { stem: name, ext: "" };
  return { stem: name.slice(0, dot), ext: name.slice(dot) };
}

export function uniqueName(name: string, taken: Set<string>): string {
  if (!taken.has(name)) return name;
  const { stem, ext } = splitStem(name);
  for (let i = 1; i < 1000; i += 1) {
    const next = `${stem} (${i})${ext}`;
    if (!taken.has(next)) return next;
  }
  return `${stem}-${Date.now()}${ext}`;
}

export function copyName(name: string): string {
  const { stem, ext } = splitStem(name);
  return `${stem} (copy)${ext}`;
}

export function breadcrumbs(nav: NavId, cwd: string, rootLabel = "My Folders"): { label: string; path: string }[] {
  if (nav === "recent") return [{ label: "Recent", path: "" }];
  if (nav === "starred") return [{ label: "Starred", path: "" }];
  if (nav === "shared") return [{ label: "Shared with me", path: "" }];
  if (nav === "loose") return [{ label: "Loose pieces", path: "" }];
  if (nav === "storage") return [{ label: "Storage", path: "" }];
  if (nav === "trash") {
    const crumbs = [{ label: "Trash", path: TRASH_PATH }];
    if (cwd === TRASH_PATH || !cwd.startsWith(`${TRASH_PATH}/`)) return crumbs;
    let acc = TRASH_PATH;
    for (const part of cwd.slice(TRASH_PATH.length + 1).split("/").filter(Boolean)) {
      acc = `${acc}/${part}`;
      crumbs.push({ label: part, path: acc });
    }
    return crumbs;
  }
  const crumbs = [{ label: rootLabel, path: "/" }];
  if (cwd !== "/") {
    let acc = "";
    for (const part of cwd.split("/").filter(Boolean)) {
      acc += `/${part}`;
      crumbs.push({ label: part, path: acc });
    }
  }
  return crumbs;
}

export function applySelection(options: {
  ordered: readonly string[];
  selected: readonly string[];
  anchor: string | null;
  path: string;
  shift: boolean;
  toggle: boolean;
}): { selected: string[]; anchor: string | null } {
  const { ordered, path, anchor } = options;
  if (options.shift && anchor && ordered.includes(anchor) && ordered.includes(path)) {
    const start = ordered.indexOf(anchor);
    const end = ordered.indexOf(path);
    const [lo, hi] = start < end ? [start, end] : [end, start];
    return { selected: ordered.slice(lo, hi + 1), anchor };
  }
  if (options.toggle) {
    const selected = options.selected.includes(path)
      ? options.selected.filter((item) => item !== path)
      : [...options.selected, path];
    return { selected, anchor: path };
  }
  return { selected: [path], anchor: path };
}

export function sortStats(
  entries: readonly Stat[],
  key: SortKey,
  dir: 1 | -1,
  foldersFirst: boolean,
  openedAt: (path: string) => number = () => 0,
): Stat[] {
  return [...entries].sort((a, b) => {
    if (foldersFirst && a.type !== b.type) return a.type === "dir" ? -1 : 1;
    let cmp = 0;
    if (key === "name") cmp = a.name.localeCompare(b.name, undefined, { sensitivity: "base", numeric: true });
    else if (key === "size") cmp = toNumber(a.size) - toNumber(b.size);
    else if (key === "mtime") cmp = toNumber(a.mtime) - toNumber(b.mtime);
    else if (key === "opened") cmp = openedAt(a.path) - openedAt(b.path);
    if (cmp === 0) cmp = a.name.localeCompare(b.name, undefined, { sensitivity: "base", numeric: true });
    return cmp * dir;
  });
}

export function defaultSortDir(key: SortKey): 1 | -1 {
  return key === "name" || key === "owner" ? 1 : -1;
}

const MIME_BY_EXT: Record<string, string> = {
  txt: "text/plain",
  md: "text/markdown",
  json: "application/json",
  psdeck: "application/vnd.feladeck+json",
  psboard: "application/vnd.felaboard+json",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  csv: "text/csv",
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  pdf: "application/pdf",
  mp4: "video/mp4",
  webm: "video/webm",
  ogv: "video/ogg",
  mov: "video/quicktime",
  opus: "audio/ogg; codecs=opus",
  mp3: "audio/mpeg",
  ogg: "audio/ogg",
  oga: "audio/ogg",
  wav: "audio/wav",
  m4a: "audio/mp4",
  aac: "audio/aac",
  flac: "audio/flac",
};

export function guessMime(name: string, mime?: string): string {
  if (mime && mime !== "application/octet-stream") return mime;
  const ext = name.toLowerCase().split(".").pop() ?? "";
  return MIME_BY_EXT[ext] ?? mime ?? "application/octet-stream";
}

export type PreviewKind = "image" | "text" | "pdf" | "video" | "audio" | "none";

export function previewKind(mime: string, bytes: Uint8Array): PreviewKind {
  if (mime.startsWith("image/")) return "image";
  if (mime === "application/pdf") return "pdf";
  if (mime.startsWith("video/")) return "video";
  if (mime.startsWith("audio/")) return "audio";
  if (mime.startsWith("text/") || mime === "application/json" || mime.endsWith("+json") || mime.endsWith("+xml")) {
    return "text";
  }
  if (bytes.byteLength <= 256 * 1024 && !bytes.includes(0)) return "text";
  return "none";
}

export function materialIcon(entry: Pick<Stat, "type" | "name" | "mime">): string {
  if (entry.type === "dir") return "folder";
  const mime = guessMime(entry.name, entry.mime);
  if (mime.startsWith("image/")) return "image";
  if (mime.startsWith("video/")) return "movie";
  if (mime.startsWith("audio/")) return "audio_file";
  if (mime === "application/pdf") return "picture_as_pdf";
  if (mime.startsWith("text/") || mime === "application/json") return "description";
  return "draft";
}

export interface AppLinkExtra {
  path?: string;
  volume?: string;
  owner?: string;
  /** Base URL used to resolve a relative editor path such as `./provenpen/`. */
  href?: string;
}

export function appLink(
  kind: FelKind,
  pieceCid: string,
  name: string,
  bases: { felarumi: string; felanumio: string; feladeck?: string; felaboard?: string },
  extra: AppLinkExtra = {},
): string {
  const raw = (bases[kind] || (kind === "feladeck" ? "./provendeck/" : kind === "felaboard" ? "./provenboard/" : "")).trim();
  const href = extra.href || (typeof location !== "undefined" ? location.href : "https://provenstorage.scionbase.ai/");
  const url = new URL(raw, href);
  url.searchParams.set("fifolders", "1");
  url.searchParams.set("name", name);
  if (pieceCid) url.searchParams.set("pieceCid", pieceCid);
  if (extra.path) url.searchParams.set("path", extra.path);
  if (extra.volume) url.searchParams.set("volume", extra.volume);
  if (extra.owner) url.searchParams.set("owner", extra.owner);
  return url.toString();
}

export function sumSizes(entries: readonly Stat[]): number {
  let total = 0;
  for (const entry of entries) {
    // Live manifests can decode sizes as bigint; never mix them with numbers.
    if (entry.type === "file") total += toNumber(entry.size);
  }
  return total;
}

/** Chain and CBOR values arrive as number, bigint, or string; turn them into a finite number. */
export function toNumber(value: unknown): number {
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  if (typeof value === "bigint") return Number(value);
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

/** Same for bigint math (atto-USDFC, epochs, expiries). */
export function toBigInt(value: unknown): bigint {
  if (typeof value === "bigint") return value;
  if (typeof value === "number") return Number.isFinite(value) ? BigInt(Math.trunc(value)) : 0n;
  if (typeof value === "string" && /^-?\d+$/.test(value.trim())) return BigInt(value.trim());
  return 0n;
}

/** One folder in the sidebar tree. Children are listed only while `expanded` is set. */
export interface FolderBranch {
  path: string;
  name: string;
  depth: number;
  childCount: number;
  expanded: boolean;
}

/** Folders under My Folders, indented. Trash is left out. A folder's children show when its path is in `open`. */
export function folderBranches(
  entries: readonly { path: string; name: string; type: string }[],
  open: ReadonlySet<string>,
): FolderBranch[] {
  const byParent = new Map<string, { path: string; name: string }[]>();
  for (const entry of entries) {
    if (entry.type !== "dir" || entry.path === "/" || isTrashPath(entry.path)) continue;
    const parent = parentPath(entry.path);
    const list = byParent.get(parent) ?? [];
    list.push({ path: entry.path, name: entry.name });
    byParent.set(parent, list);
  }
  for (const list of byParent.values()) {
    list.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }));
  }
  const out: FolderBranch[] = [];
  const walk = (parent: string, depth: number) => {
    for (const dir of byParent.get(parent) ?? []) {
      const children = byParent.get(dir.path) ?? [];
      const expanded = open.has(dir.path);
      out.push({ path: dir.path, name: dir.name, depth, childCount: children.length, expanded });
      if (expanded) walk(dir.path, depth + 1);
    }
  };
  walk("/", 0);
  return out;
}
