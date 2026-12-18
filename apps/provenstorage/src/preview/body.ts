import type { PreviewData } from "./build.js";
import { isCodeName, isJsonName, isMarkdownName, numberedCode, prettyJson, renderMarkdown } from "./rich-text.js";

function esc(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

const VIEWER_LABEL: Record<string, string> = { stl: "3D viewer", obj: "3D viewer", glb: "3D viewer", "3mf": "3D viewer", csv: "table", tsv: "table" };

function rateButtons(): string {
  return `<div class="rate-bar" data-testid="rate-bar" role="toolbar" aria-label="Playback speed">${[0.5, 1, 1.5, 2]
    .map((rate) => `<button type="button" data-action="playback-rate" data-rate="${rate}" data-testid="rate-${String(rate).replace(".", "")}" aria-pressed="${rate === 1 ? "true" : "false"}">${rate}×</button>`)
    .join("")}</div>`;
}

function wordCount(text: string): string {
  const words = text.trim() ? text.trim().split(/\s+/).length : 0;
  const label = words === 1 ? "1 word" : `${words} words`;
  return `<p class="preview-note" data-testid="preview-words">${label}</p>`;
}

/** Body of the preview dialog for a loaded file. Plain strings; lazy viewers fill `[data-viewer-slot]` afterwards. */
export function previewBodyHtml(p: PreviewData): string {
  const name = esc(p.name);
  const note = p.note ? `<p class="preview-note" data-testid="preview-note">${esc(p.note)}</p>` : "";
  if (p.diff?.length) {
    const rows = p.diff
      .map((line) => {
        const mark = line.kind === "add" ? "+" : line.kind === "del" ? "−" : " ";
        return `<div class="diff-line diff-${line.kind}" data-testid="diff-${line.kind}">${mark} ${esc(line.text)}</div>`;
      })
      .join("");
    return `<div class="diff" data-testid="preview-diff">${rows}</div>`;
  }
  if (p.kind === "image" && p.url) {
    const size = p.width && p.height ? `<p class="preview-note" data-testid="preview-dimensions">${p.width} × ${p.height}</p>` : "";
    return `<img alt="${name}" data-testid="preview-image" src="${p.url}" />${size}`;
  }
  if (p.kind === "pdf" && p.url) {
    const pages = p.pdfPages ?? 0;
    const page = Math.min(pages || 1, Math.max(1, p.pdfPage ?? 1));
    const src = pages > 1 ? `${p.url}#page=${page}` : p.url;
    const nav = pages > 1
      ? `<div class="pdf-pages" data-testid="pdf-pages"><button type="button" data-action="pdf-prev" data-testid="pdf-prev" aria-label="Previous page"${page <= 1 ? " disabled" : ""}>Previous</button><span data-testid="pdf-page">Page ${page} of ${pages}</span><button type="button" data-action="pdf-next" data-testid="pdf-next" aria-label="Next page"${page >= pages ? " disabled" : ""}>Next</button></div>`
      : "";
    return `<iframe title="${name}" data-testid="preview-pdf" src="${src}"></iframe>${nav}<p class="preview-note">Can't see the PDF? <a href="${p.url}" target="_blank" rel="noreferrer" data-testid="preview-pdf-open">Open it in a new tab</a> or download it.</p>`;
  }
  if (p.kind === "video" && p.url) return `<video controls playsinline preload="metadata" data-testid="preview-video" src="${p.url}"></video>${rateButtons()}`;
  if (p.kind === "audio" && p.url) {
    return `<div class="audio-preview"><span class="material-symbols-outlined audio-art" aria-hidden="true">music_note</span><audio controls preload="metadata" data-testid="preview-audio" aria-label="${name}" src="${p.url}"></audio>${rateButtons()}</div>`;
  }
  if (p.kind === "text" && isMarkdownName(p.name)) return `${note}<div class="markdown" data-testid="preview-markdown">${renderMarkdown(p.text ?? "")}</div>${wordCount(p.text ?? "")}`;
  if (p.kind === "text" && isJsonName(p.name)) return `${note}<pre data-testid="preview-json">${esc(prettyJson(p.text ?? ""))}</pre>`;
  if (p.kind === "text" && isCodeName(p.name)) return `${note}<pre data-testid="preview-code">${numberedCode(p.text ?? "", p.name)}</pre>`;
  if (p.kind === "text") return `${note}<pre data-testid="preview-text">${esc(p.text ?? "")}</pre>${wordCount(p.text ?? "")}`;
  if (p.kind === "html") {
    if (p.renderUrl) {
      return `<p class="preview-note">Shown without scripts or network access. <button type="button" data-action="preview-html-source" data-testid="preview-html-source">Show source</button></p><iframe sandbox="" referrerpolicy="no-referrer" title="${name}" data-testid="preview-html-frame" src="${p.renderUrl}"></iframe>`;
    }
    return `<p class="preview-note">HTML is shown as text. <button type="button" data-action="preview-html-render" data-testid="preview-html-render">Show the page (no scripts)</button></p>${note}<pre data-testid="preview-text">${esc(p.text ?? "")}</pre>`;
  }
  if (p.kind === "viewer" && p.viewer) {
    return `<div class="viewer-slot" data-viewer-slot data-testid="preview-viewer" data-viewer="${p.viewer}"><p class="preview-loading" role="status"><span class="spinner" aria-hidden="true"></span> Loading ${VIEWER_LABEL[p.viewer] ?? "viewer"}…</p></div>`;
  }
  return `<p data-testid="preview-none">No preview for this file type. Use Download to save it.</p>`;
}

export function previewActionsHtml(p: PreviewData): string {
  if (!p.downloadUrl) return "";
  const name = esc(p.name);
  return `<a class="icon-link" data-testid="preview-download" href="${p.downloadUrl}" download="${name}" aria-label="Download" title="Download"><span class="material-symbols-outlined" aria-hidden="true">download</span></a>`;
}
