/**
 * Guest view of a private share link (`/share/#v=pf1&…`). The key, the throwaway signer and the delivery are
 * in the URL fragment, which the browser never sends to any server. The page fetches the encrypted piece from
 * the storage provider's gated `/download/` with a signed request, decrypts it here, and offers Open/Download.
 */
import { openFileShare, parseShareFragment, type FileShare } from "fil-folders/private";
import { buildPreview, htmlRenderUrl } from "../preview/build.js";
import { previewBodyHtml } from "../preview/body.js";
import { PreviewEnhancer } from "../preview/enhance.js";
import "../preview/preview.css";

function esc(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

function size(bytes?: number): string {
  if (!bytes) return "";
  const units = ["bytes", "KB", "MB", "GB"];
  let n = bytes;
  let i = 0;
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i++;
  }
  return i === 0 ? `${n} bytes` : `${n.toFixed(n < 10 ? 1 : 0)} ${units[i]}`;
}


/** Sender-controlled MIME must never make a blob render as HTML, SVG, or XML in a new tab. */
const SAFE_OPEN_MIME = new Set([
  "application/pdf",
  "application/json",
  "text/plain",
  "text/markdown",
  "text/csv",
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/gif",
  "image/webp",
  "image/avif",
  "image/bmp",
  "audio/mpeg",
  "audio/wav",
  "audio/ogg",
  "audio/webm",
  "video/mp4",
  "video/webm",
  "video/ogg",
]);

const SAFE_PREVIEW_MIME = new Set(["text/plain", "text/markdown", "text/csv", "application/json"]);

export function normalizeShareMime(mime?: string): string {
  return (mime ?? "").split(";")[0]!.trim().toLowerCase();
}

/** Blob Content-Type used for Open/Download. Dangerous or unknown types become a download. */
export function shareBlobType(mime?: string): string {
  const type = normalizeShareMime(mime);
  return SAFE_OPEN_MIME.has(type) ? type : "application/octet-stream";
}

export function canOpenShare(mime?: string): boolean {
  return SAFE_OPEN_MIME.has(normalizeShareMime(mime));
}

export function canPreviewShare(mime?: string, bytes = 0): boolean {
  return SAFE_PREVIEW_MIME.has(normalizeShareMime(mime)) && bytes < 200_000;
}

export async function mountPrivateShare(root: HTMLElement, hash = location.hash, fetchImpl?: typeof fetch): Promise<void> {
  const share = parseShareFragment(hash);
  if (!share || share.kind !== "file") {
    root.innerHTML = `<div class="wrap"><header><h1>Shared file</h1></header><section class="card"><p data-testid="share-missing">This private link is incomplete. Ask the sender for a new link.</p></section></div>`;
    return;
  }
  document.title = `${share.name} · ProvenStorage`;
  root.innerHTML = `<div class="wrap"><header><h1>Shared file</h1></header><section class="card" data-testid="private-share">
    <p class="name" data-testid="share-name">🔒 ${esc(share.name)}</p>
    <p class="note">${esc(size(share.size))}${share.size ? " · " : ""}Private file. It is decrypted in this browser; the key in this link never leaves it.</p>
    <p class="note">Shared by <code>${esc(share.owner)}</code></p>
    <p data-testid="share-status" role="status">Fetching and decrypting…</p>
    <div class="actions"></div>
  </section></div>`;
  const status = root.querySelector<HTMLElement>("[data-testid=share-status]")!;
  const actions = root.querySelector<HTMLElement>(".actions")!;
  try {
    const bytes = await openFileShare(share as FileShare, fetchImpl ? { fetchImpl } : {});
    const preview = buildPreview(share.name, share.mime, bytes);
    status.textContent = "Ready.";
    const href = preview.downloadUrl ?? "";
    const open = canOpenShare(share.mime)
      ? `<a class="button primary" data-testid="share-open" href="${href}" target="_blank" rel="noreferrer">Open</a>\n      `
      : "";
    actions.innerHTML = `${open}<a class="button${open ? "" : " primary"}" data-testid="share-download" href="${href}" download="${esc(share.name)}">Download</a>`;
    if (preview.kind !== "none") {
      const box = document.createElement("div");
      box.className = "preview-embed";
      box.dataset.testid = "share-preview-box";
      const paint = (): void => {
        box.innerHTML = previewBodyHtml(preview);
        if (preview.kind === "text") box.querySelector("[data-testid=preview-text]")?.setAttribute("data-testid", "share-preview");
      };
      paint();
      box.addEventListener("click", (event) => {
        const action = (event.target as HTMLElement).closest<HTMLElement>("[data-action]")?.dataset.action;
        if (preview.kind !== "html" || !preview.bytes) return;
        if (action === "preview-html-render") preview.renderUrl = htmlRenderUrl(preview.bytes);
        else if (action === "preview-html-source") delete preview.renderUrl;
        else return;
        paint();
      });
      actions.after(box);
      new PreviewEnhancer().attach(box, preview);
    }
  } catch (error) {
    status.dataset.testid = "share-error";
    status.textContent = error instanceof Error ? error.message : "This private file could not be opened.";
  }
}
