import { afterEach, describe, expect, it, vi } from "vitest";
import { canOpenShare, canPreviewShare, mountPrivateShare, shareBlobType } from "../src/private/share-page.js";
import { openFileShare, parseShareFragment } from "fil-folders/private";

vi.mock("fil-folders/private", async (importOriginal) => {
  const mod = await importOriginal<typeof import("fil-folders/private")>();
  return {
    ...mod,
    openFileShare: vi.fn(),
    parseShareFragment: vi.fn(),
  };
});

const XSS = '<img src="x" onerror="window.__xss=1"><script>window.__xss=1</script>';

afterEach(() => {
  document.body.innerHTML = "";
  delete (window as Window & { __xss?: unknown }).__xss;
  vi.mocked(openFileShare).mockReset();
  vi.mocked(parseShareFragment).mockReset();
});

describe("share MIME allowlist", () => {
  it("forces download for HTML, SVG, and XML", () => {
    for (const mime of [
      "text/html",
      "text/html; charset=utf-8",
      "application/xhtml+xml",
      "image/svg+xml",
      "text/xml",
      "application/xml",
      "application/xhtml+xml;charset=utf-8",
    ]) {
      expect(shareBlobType(mime), mime).toBe("application/octet-stream");
      expect(canOpenShare(mime), mime).toBe(false);
      expect(canPreviewShare(mime, 100), mime).toBe(false);
    }
    expect(shareBlobType("text/plain")).toBe("text/plain");
    expect(shareBlobType("image/png")).toBe("image/png");
    expect(shareBlobType(undefined)).toBe("application/octet-stream");
  });

  it("does not execute a text/html payload on the share page", async () => {
    const bytes = new TextEncoder().encode(XSS);
    vi.mocked(parseShareFragment).mockReturnValue({
      kind: "file",
      name: "pwn.html",
      mime: "text/html",
      size: bytes.byteLength,
      owner: "0x0000000000000000000000000000000000000001",
    } as unknown as ReturnType<typeof parseShareFragment>);
    vi.mocked(openFileShare).mockResolvedValue(bytes);

    const types: string[] = [];
    const orig = URL.createObjectURL.bind(URL);
    URL.createObjectURL = ((blob: Blob | MediaSource) => {
      if (blob instanceof Blob) types.push(blob.type);
      return orig(blob);
    }) as typeof URL.createObjectURL;

    const root = document.createElement("main");
    document.body.append(root);
    await mountPrivateShare(root, "#v=pf1&test");

    expect(types).toEqual(["application/octet-stream"]);
    expect(root.querySelector("[data-testid=share-open]")).toBeNull();
    expect(root.querySelector("[data-testid=share-download]")?.getAttribute("download")).toBe("pwn.html");
    expect(root.querySelector("[data-testid=share-preview]")).toBeNull();
    expect(root.querySelector("script")).toBeNull();
    expect(root.querySelector("img")).toBeNull();
    expect((window as Window & { __xss?: unknown }).__xss).toBeUndefined();
    // Shown as escaped text only: no live markup.
    expect(root.innerHTML).not.toContain("<img");
    expect(root.innerHTML).not.toContain("<script");
    expect(root.querySelector("iframe")).toBeNull();
  });
});
