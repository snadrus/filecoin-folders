import { downloadType, safeFileName } from "./classify.js";

/** Save bytes under the right name. Works on desktop and mobile (anchor `download` on a Blob URL kept alive long enough). */
export function saveBytes(bytes: Uint8Array, name: string, declaredMime?: string): void {
  const blob = new Blob([bytes as unknown as BlobPart], { type: downloadType(name, declaredMime) });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = safeFileName(name);
  link.rel = "noopener";
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Mobile browsers read the blob after the click returns; revoking early truncates or cancels the save.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
