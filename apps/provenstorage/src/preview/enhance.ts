import type { PreviewData } from "./build.js";

/**
 * Mounts the lazy viewers into `[data-viewer-slot]`. Each viewer is a dynamic import, so three.js and friends are
 * fetched only when such a file is opened. The drive re-renders its whole DOM often; the viewer lives in a wrapper
 * element that is simply moved into the fresh slot, so the canvas survives every render.
 */
export class PreviewEnhancer {
  #key: Uint8Array | null = null;
  #wrap: HTMLElement | null = null;
  #dispose: (() => void) | null = null;
  #gone = false;

  attach(root: ParentNode, preview: PreviewData | null | undefined): void {
    if (!preview || preview.kind !== "viewer" || !preview.viewer || !preview.bytes) {
      this.dispose();
      return;
    }
    const slot = root.querySelector<HTMLElement>("[data-viewer-slot]");
    if (!slot) return;
    if (this.#key === preview.bytes && this.#wrap) {
      slot.replaceChildren(this.#wrap);
      return;
    }
    this.dispose();
    this.#gone = false;
    this.#key = preview.bytes;
    const wrap = document.createElement("div");
    wrap.className = "viewer-wrap";
    wrap.innerHTML = slot.innerHTML;
    this.#wrap = wrap;
    slot.replaceChildren(wrap);
    const { bytes, viewer, name } = preview;
    void (async () => {
      try {
        let dispose: () => void;
        if (viewer === "csv" || viewer === "tsv") {
          dispose = (await import("./table-viewer.js")).mountTable(wrap, bytes, viewer === "tsv" ? "\t" : ",");
        } else {
          dispose = await (await import("./model-viewer.js")).mountModel(wrap, bytes, viewer);
        }
        if (this.#gone || this.#wrap !== wrap) dispose();
        else this.#dispose = dispose;
      } catch (error) {
        if (this.#wrap !== wrap) return;
        console.error("ProvenStorage viewer", error);
        wrap.replaceChildren();
        const p = document.createElement("p");
        p.dataset.testid = "viewer-error";
        p.setAttribute("role", "alert");
        p.textContent = `Couldn't show ${name} here${error instanceof Error && error.message ? ` (${error.message})` : ""}. Use Download to save it.`;
        wrap.append(p);
      }
    })();
  }

  dispose(): void {
    this.#gone = true;
    try {
      this.#dispose?.();
    } catch {
      /* viewer already gone */
    }
    this.#dispose = null;
    this.#wrap?.remove();
    this.#wrap = null;
    this.#key = null;
  }
}
