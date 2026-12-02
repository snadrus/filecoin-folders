/**
 * What a file is and how it may be shown. Pure, tiny, and part of the main bundle; the heavy viewers
 * (three.js, table) are separate lazy chunks loaded only when such a file is opened.
 *
 * Safety: only the types listed here are ever given to the browser with a real Content-Type. Everything that
 * can execute (HTML, SVG as a document, XML, JS) is shown as escaped text, an <img>, or a script-less sandbox,
 * and is saved with `application/octet-stream` so a mobile browser never renders it same-origin.
 */
export type PreviewKind = "image" | "pdf" | "video" | "audio" | "text" | "html" | "viewer" | "none";
export type ViewerKind = "stl" | "obj" | "glb" | "3mf" | "csv" | "tsv";

export interface Classified {
  kind: PreviewKind;
  /** Content-Type for the preview Blob (only meaningful for image/pdf/video/audio). */
  mime: string;
  viewer?: ViewerKind;
}

const IMAGE: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  jfif: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  bmp: "image/bmp",
  ico: "image/x-icon",
  svg: "image/svg+xml",
};
const VIDEO: Record<string, string> = { mp4: "video/mp4", m4v: "video/mp4", webm: "video/webm", ogv: "video/ogg", mov: "video/quicktime" };
const AUDIO: Record<string, string> = {
  mp3: "audio/mpeg",
  wav: "audio/wav",
  ogg: "audio/ogg",
  oga: "audio/ogg",
  opus: "audio/ogg",
  m4a: "audio/mp4",
  aac: "audio/aac",
  flac: "audio/flac",
  weba: "audio/webm",
};
const VIEWERS: Record<string, ViewerKind> = { stl: "stl", obj: "obj", glb: "glb", "3mf": "3mf", csv: "csv", tsv: "tsv" };
/** Shown as escaped text. */
const TEXT_EXT = new Set(
  ("txt text md markdown json jsonl ndjson xml yaml yml toml ini cfg conf env log " +
    "js mjs cjs ts tsx jsx css scss less py rb go rs c h cc cpp hpp java kt swift cs php sh bash zsh fish ps1 bat sql " +
    "lua pl r tex bib diff patch gitignore dockerfile makefile gcode").split(" "),
);
const MEDIA_MIME = new Set([...Object.values(IMAGE), ...Object.values(VIDEO), ...Object.values(AUDIO), "application/pdf", "audio/x-wav", "audio/vnd.wave", "image/jpg", "image/vnd.microsoft.icon"]);
const TEXTISH_MIME = /^text\/|^application\/(json|xml|javascript|x-javascript|x-sh|x-yaml|yaml|toml|sql)$|\+(json|xml)$/;

export function baseMime(mime?: string): string {
  return (mime ?? "").split(";")[0]!.trim().toLowerCase();
}

export function extOf(name: string): string {
  const base = name.split("/").pop() ?? name;
  const dot = base.lastIndexOf(".");
  return dot < 0 ? base.toLowerCase() : base.slice(dot + 1).toLowerCase();
}

function sniff(bytes: Uint8Array): Classified | null {
  const b = bytes;
  if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return { kind: "image", mime: "image/png" };
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { kind: "image", mime: "image/jpeg" };
  if (b.length > 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) return { kind: "image", mime: "image/gif" };
  if (b.length > 5 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46) return { kind: "pdf", mime: "application/pdf" };
  return null;
}

export function classifyFile(name: string, declaredMime: string | undefined, bytes: Uint8Array): Classified {
  const ext = extOf(name);
  const declared = baseMime(declaredMime);
  if (IMAGE[ext]) return { kind: "image", mime: IMAGE[ext]! };
  if (ext === "pdf") return { kind: "pdf", mime: "application/pdf" };
  if (VIDEO[ext]) return { kind: "video", mime: VIDEO[ext]! };
  if (AUDIO[ext]) return { kind: "audio", mime: AUDIO[ext]! };
  if (ext === "html" || ext === "htm" || ext === "xhtml") return { kind: "html", mime: "text/html" };
  if (VIEWERS[ext] && ext !== "csv" && ext !== "tsv") return { kind: "viewer", mime: "application/octet-stream", viewer: VIEWERS[ext]! };
  if (ext === "csv" || ext === "tsv") return { kind: "viewer", mime: "text/csv", viewer: VIEWERS[ext]! };
  if (TEXT_EXT.has(ext)) return { kind: "text", mime: "text/plain" };
  // No telling extension: the declared type, then the first bytes.
  if (declared && MEDIA_MIME.has(declared)) {
    const kind = declared.startsWith("image/") ? "image" : declared.startsWith("video/") ? "video" : declared.startsWith("audio/") ? "audio" : "pdf";
    return { kind, mime: declared === "image/jpg" ? "image/jpeg" : declared };
  }
  if (declared === "text/html" || declared === "application/xhtml+xml") return { kind: "html", mime: "text/html" };
  if (declared === "model/stl" || declared === "application/sla") return { kind: "viewer", mime: "application/octet-stream", viewer: "stl" };
  if (declared === "model/gltf-binary") return { kind: "viewer", mime: "application/octet-stream", viewer: "glb" };
  if (declared === "text/csv") return { kind: "viewer", mime: "text/csv", viewer: "csv" };
  if (TEXTISH_MIME.test(declared)) return { kind: "text", mime: "text/plain" };
  const magic = sniff(bytes);
  if (magic) return magic;
  if (bytes.byteLength <= 256 * 1024 && !bytes.includes(0)) return { kind: "text", mime: "text/plain" };
  return { kind: "none", mime: "application/octet-stream" };
}

/** Content-Type for a saved copy. Anything that could render as a page becomes a plain byte download. */
export function downloadType(name: string, declaredMime: string | undefined): string {
  const ext = extOf(name);
  const declared = baseMime(declaredMime);
  const fromExt = IMAGE[ext] ?? VIDEO[ext] ?? AUDIO[ext] ?? (ext === "pdf" ? "application/pdf" : undefined);
  const mime = fromExt ?? declared;
  if (mime === "image/svg+xml") return "application/octet-stream";
  if (MEDIA_MIME.has(mime)) return mime;
  if (["text/plain", "text/markdown", "text/csv", "application/json"].includes(mime) && ext !== "html") return mime;
  return "application/octet-stream";
}

/** A file name that is safe and meaningful as a download name on every OS. */
export function safeFileName(name: string, fallback = "download"): string {
  const cleaned = name.replace(/[\u0000-\u001f\u007f<>:"/\\|?*]+/g, "_").replace(/^[.\s]+|[\s.]+$/g, "").slice(0, 200);
  return cleaned || fallback;
}

export const TEXT_PREVIEW_LIMIT = 512 * 1024;
export const MODEL_LIMIT = 64 * 1024 * 1024;
