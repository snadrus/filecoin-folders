/** Encode and decode ProvenSign PDF bytes stored in the shared `fel-save` ops log. */

export const PDF_SAVE_KIND = "provensign-pdf";
export const PDF_COPY_KIND = "provensign-copy";
export const PDF_MIME = "application/pdf";

export function isPdfPath(path: string): boolean {
  return path.toLowerCase().endsWith(".pdf");
}

export function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

export function base64ToBytes(value: string): Uint8Array {
  const bin = atob(value);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

export function encodePdfSave(bytes: Uint8Array, title: string): string {
  return JSON.stringify({ kind: PDF_SAVE_KIND, title, file: bytesToBase64(bytes) });
}

/** Bytes and MIME to write for one editor save. PDF ops carry base64 so binary survives JSON storage. */
export function decodeFelSave(path: string, content: string): { bytes: Uint8Array; mime: string } {
  if (isPdfPath(path)) {
    try {
      const parsed = JSON.parse(content) as { kind?: string; file?: unknown; base?: unknown };
      const file = typeof parsed.file === "string" && parsed.file ? parsed.file : typeof parsed.base === "string" ? parsed.base : "";
      if (file && (parsed.kind === PDF_SAVE_KIND || parsed.kind === PDF_COPY_KIND || parsed.kind === undefined)) {
        return { bytes: base64ToBytes(file), mime: PDF_MIME };
      }
    } catch {
      /* a raw PDF string is not valid JSON */
    }
  }
  const mime = path.toLowerCase().endsWith(".psboard")
    ? "application/vnd.felaboard+json"
    : path.toLowerCase().endsWith(".psdeck")
      ? "application/vnd.feladeck+json"
      : isPdfPath(path)
        ? PDF_MIME
        : "application/json";
  return { bytes: new TextEncoder().encode(content), mime };
}

export function pdfAppLink(
  pieceCid: string,
  name: string,
  extra: { path?: string; volume?: string; owner?: string; href?: string } = {},
  base = "./provensign/",
): string {
  const href = extra.href || (typeof location !== "undefined" ? location.href : "https://provenstorage.scionbase.ai/");
  const url = new URL(base, href);
  url.searchParams.set("fifolders", "1");
  url.searchParams.set("name", name);
  if (pieceCid) url.searchParams.set("pieceCid", pieceCid);
  if (extra.path) url.searchParams.set("path", extra.path);
  if (extra.volume) url.searchParams.set("volume", extra.volume);
  if (extra.owner) url.searchParams.set("owner", extra.owner);
  return url.toString();
}
