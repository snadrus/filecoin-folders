import { classifyFile, downloadType, safeFileName, TEXT_PREVIEW_LIMIT, type PreviewKind, type ViewerKind } from "./classify.js";
import type { DiffLine } from "./diff.js";
import { imageSize } from "./image-size.js";
import { pdfPageCount } from "./pdf-pages.js";

export interface PreviewData {
  name: string;
  kind: PreviewKind;
  /** Blob URL for image/pdf/video/audio. */
  url?: string;
  text?: string;
  /** "Showing the first 512 KB of 3.1 MB" when the text was cut. */
  note?: string;
  viewer?: ViewerKind;
  /** Kept for lazy viewers; never serialised. */
  bytes?: Uint8Array;
  /** Blob URL for a copy to save (always present for a loaded file). */
  downloadUrl?: string;
  /** Sandboxed, script-less rendering of an HTML file; made on request. */
  renderUrl?: string;
  /** PDF page count, when more than one page was found. */
  pdfPages?: number;
  /** 1-based page shown in the PDF preview. */
  pdfPage?: number;
  /** Pixel size of a PNG, GIF, or JPEG, when the header could be read. */
  width?: number;
  height?: number;
  /** Line comparison of an older version against the current one. */
  diff?: DiffLine[];
  /** Every Blob URL to revoke when the preview closes. */
  urls?: string[];
}

function sizeText(n: number): string {
  if (n >= 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(n / 1024))} KB`;
}

function blobUrl(bytes: Uint8Array, type: string): string {
  return URL.createObjectURL(new Blob([bytes as unknown as BlobPart], { type }));
}

/** JSON up to 1 MB is indented so it reads well; anything else shows as stored. */
function prettyJson(text: string, name: string): string {
  if (!/\.json$/i.test(name) || text.length > 1_000_000) return text;
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
}

export function buildPreview(name: string, declaredMime: string | undefined, bytes: Uint8Array): PreviewData {
  const c = classifyFile(name, declaredMime, bytes);
  const urls: string[] = [];
  const out: PreviewData = { name: safeFileName(name, "file"), kind: c.kind, urls };
  const dl = blobUrl(bytes, downloadType(name, declaredMime));
  urls.push(dl);
  out.downloadUrl = dl;
  if (c.kind === "image" || c.kind === "pdf" || c.kind === "video" || c.kind === "audio") {
    out.url = blobUrl(bytes, c.mime);
    urls.push(out.url);
    if (c.kind === "pdf") {
      const pages = pdfPageCount(bytes);
      if (pages > 1) out.pdfPages = pages;
    }
    if (c.kind === "image") {
      const size = imageSize(bytes);
      if (size) {
        out.width = size.width;
        out.height = size.height;
      }
    }
  } else if (c.kind === "text" || c.kind === "html") {
    const cut = bytes.byteLength > TEXT_PREVIEW_LIMIT;
    const text = new TextDecoder().decode(cut ? bytes.subarray(0, TEXT_PREVIEW_LIMIT) : bytes);
    out.text = cut ? text : prettyJson(text, name);
    if (cut) out.note = `Showing the first ${sizeText(TEXT_PREVIEW_LIMIT)} of ${sizeText(bytes.byteLength)}. Download for the whole file.`;
    out.kind = c.kind === "html" ? "html" : "text";
    if (c.kind === "html") out.bytes = bytes;
  } else if (c.kind === "viewer") {
    out.viewer = c.viewer;
    out.bytes = bytes;
  }
  return out;
}

/** HTML rendered with no scripts, no network, no same-origin access (iframe sandbox="" adds the rest). */
export function htmlRenderUrl(bytes: Uint8Array): string {
  const lock = new TextEncoder().encode(`<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; font-src data:; media-src data: blob:">`);
  const body = bytes.byteLength > 8 * 1024 * 1024 ? bytes.subarray(0, 8 * 1024 * 1024) : bytes;
  const merged = new Uint8Array(lock.length + body.length);
  merged.set(lock, 0);
  merged.set(body, lock.length);
  return blobUrl(merged, "text/html");
}

export function revokePreview(preview: PreviewData | null | undefined): void {
  for (const url of preview?.urls ?? []) URL.revokeObjectURL(url);
}
