import { afterEach, describe, expect, it } from "vitest";
import { classifyFile, downloadType, safeFileName } from "../src/preview/classify.js";
import { buildPreview, htmlRenderUrl, revokePreview } from "../src/preview/build.js";
import { previewBodyHtml } from "../src/preview/body.js";
import { parseDelimited, mountTable, columnSort } from "../src/preview/table-viewer.js";
import { PreviewEnhancer } from "../src/preview/enhance.js";
import { saveBytes } from "../src/preview/download.js";

const bytes = (n = 8) => new Uint8Array(n).fill(1);
const kind = (name: string, mime = "", b: Uint8Array = bytes(1024 * 1024)) => classifyFile(name, mime, b);

describe("classification", () => {
  const cases: [string, string, string][] = [
    ["a.png", "image", "image/png"], ["a.jpg", "image", "image/jpeg"], ["a.jpeg", "image", "image/jpeg"], ["a.gif", "image", "image/gif"],
    ["a.webp", "image", "image/webp"], ["a.avif", "image", "image/avif"], ["a.svg", "image", "image/svg+xml"],
    ["a.pdf", "pdf", "application/pdf"],
    ["a.mp4", "video", "video/mp4"], ["a.webm", "video", "video/webm"],
    ["a.mp3", "audio", "audio/mpeg"], ["a.ogg", "audio", "audio/ogg"], ["a.wav", "audio", "audio/wav"], ["a.m4a", "audio", "audio/mp4"],
    ["a.json", "text", "text/plain"], ["a.md", "text", "text/plain"], ["a.py", "text", "text/plain"], ["a.rs", "text", "text/plain"],
    ["a.html", "html", "text/html"],
  ];
  for (const [name, k, mime] of cases) it(`${name} -> ${k}`, () => expect(kind(name)).toMatchObject({ kind: k, mime }));
  for (const [name, v] of [["a.stl", "stl"], ["a.obj", "obj"], ["a.glb", "glb"], ["a.3mf", "3mf"], ["a.csv", "csv"], ["a.tsv", "tsv"]] as const) {
    it(`${name} -> viewer ${v}`, () => expect(kind(name)).toMatchObject({ kind: "viewer", viewer: v }));
  }
  it("uses the declared type when the name has no telling extension", () => {
    expect(kind("photo", "image/png").kind).toBe("image");
    expect(kind("noext", "text/html").kind).toBe("html");
  });
  it("sniffs magic bytes", () => expect(kind("blob", "", new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0, 0, 0])).kind).toBe("image"));
  it("big unknown binary has no preview; small text-like unknown shows as text", () => {
    expect(kind("data.bin", "application/octet-stream", new Uint8Array(1024 * 1024).fill(0)).kind).toBe("none");
    expect(kind("notes", "", new TextEncoder().encode("hello")).kind).toBe("text");
  });
});

describe("safety", () => {
  it("never saves a page-like file with a renderable type", () => {
    for (const [n, m] of [["a.html", "text/html"], ["a.svg", "image/svg+xml"], ["a.xml", "text/xml"], ["a.js", "text/javascript"], ["x", "application/xhtml+xml"]]) {
      expect(downloadType(n!, m)).toBe("application/octet-stream");
    }
    expect(downloadType("a.png", "")).toBe("image/png");
    expect(downloadType("a.pdf", "")).toBe("application/pdf");
    expect(downloadType("a.txt", "text/plain")).toBe("text/plain");
  });
  it("cleans download names", () => {
    expect(safeFileName("../../etc/passwd")).toBe("_.._etc_passwd");
    expect(safeFileName("a/b\\c:d.txt")).toBe("a_b_c_d.txt");
    expect(safeFileName("   ")).toBe("download");
    expect(safeFileName("résumé 2026.pdf")).toBe("résumé 2026.pdf");
  });
  it("shows hostile HTML as escaped text, with a script-less sandbox on request", () => {
    const evil = '<script>window.__x=1</script><img src=x onerror="window.__x=1">';
    const p = buildPreview("pwn.html", "text/html", new TextEncoder().encode(evil));
    expect(p.kind).toBe("html");
    const html = previewBodyHtml(p);
    expect(html).not.toContain("<script");
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain("<iframe");
    p.renderUrl = "blob:x";
    const framed = previewBodyHtml(p);
    expect(framed).toContain('sandbox=""');
    expect(framed).not.toMatch(/allow-scripts|allow-same-origin/);
    revokePreview(p);
  });
  it("escapes text and file names, and cuts huge text", () => {
    const p = buildPreview('x"><b>.txt', "", new TextEncoder().encode("<b>hi</b>"));
    const html = previewBodyHtml(p);
    expect(html).toContain("&lt;b&gt;hi&lt;/b&gt;");
    expect(html).not.toContain("<b>hi");
    const big = buildPreview("big.log", "", new Uint8Array(3 * 1024 * 1024).fill(65));
    expect(big.text!.length).toBeLessThan(600_000);
    expect(big.note).toMatch(/first 512 KB of 3\.0 MB/);
  });
  it("svg is only ever an <img> source and is saved as bytes", () => {
    const p = buildPreview("a.svg", "image/svg+xml", new TextEncoder().encode("<svg onload='alert(1)'/>"));
    expect(previewBodyHtml(p)).toMatch(/^<img /);
  });
  it("pretty prints small JSON", () => expect(buildPreview("a.json", "", new TextEncoder().encode('{"a":1}')).text).toBe('{\n  "a": 1\n}'));
});

describe("blob urls", () => {
  const made: Blob[] = [];
  const revoked: string[] = [];
  const origC = URL.createObjectURL, origR = URL.revokeObjectURL;
  afterEach(() => { URL.createObjectURL = origC; URL.revokeObjectURL = origR; made.length = 0; revoked.length = 0; });
  it("uses the right type and revokes everything on close", () => {
    URL.createObjectURL = ((b: Blob) => { made.push(b); return `blob:${made.length}`; }) as typeof URL.createObjectURL;
    URL.revokeObjectURL = ((u: string) => { revoked.push(u); }) as typeof URL.revokeObjectURL;
    const p = buildPreview("clip.mp4", "", bytes());
    expect(p.kind).toBe("video");
    expect(made.map((b) => b.type)).toEqual(["video/mp4", "video/mp4"]);
    revokePreview(p);
    expect(revoked.sort()).toEqual(["blob:1", "blob:2"]);
    const h = htmlRenderUrl(new TextEncoder().encode("<p>x</p>"));
    expect(h).toBe("blob:3");
  });
});

describe("save", () => {
  it("clicks a hidden anchor with the right name and type, then revokes later", () => {
    const types: string[] = [];
    const orig = URL.createObjectURL;
    URL.createObjectURL = ((b: Blob) => { types.push(b.type); return "blob:dl"; }) as typeof URL.createObjectURL;
    let name = "";
    const click = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () { name = this.download; };
    try {
      saveBytes(bytes(), "Trip plan.pdf", "");
      expect(types).toEqual(["application/pdf"]);
      expect(name).toBe("Trip plan.pdf");
      saveBytes(bytes(), "page.html", "text/html");
      expect(types[1]).toBe("application/octet-stream");
    } finally {
      URL.createObjectURL = orig;
      HTMLAnchorElement.prototype.click = click;
    }
  });
});

describe("table", () => {
  it("parses quoted CSV and caps rows", () => {
    expect(parseDelimited('a,b\n"x, y","say ""hi"""\r\n1,2', ",")).toEqual([["a", "b"], ["x, y", 'say "hi"'], ["1", "2"]]);
    expect(parseDelimited("a\tb", "\t")).toEqual([["a", "b"]]);
    expect(parseDelimited("1\n".repeat(1000), ",", 500)).toHaveLength(500);
  });
  it("sets cells as text, never markup", () => {
    const host = document.createElement("div");
    mountTable(host, new TextEncoder().encode("h\n<img src=x onerror=1>"), ",");
    expect(host.querySelector("img")).toBeNull();
    expect(host.querySelector("td")?.textContent).toBe("<img src=x onerror=1>");
    expect(host.querySelector("[data-testid=table-size]")?.textContent).toBe("1 row · 1 column");
  });
  it("sorts a column numerically and by name", () => {
    expect(columnSort([["b", "10"], ["a", "2"]], 1, 1)).toEqual([["a", "2"], ["b", "10"]]);
    expect(columnSort([["b", "10"], ["a", "2"]], 0, 1)).toEqual([["a", "2"], ["b", "10"]]);
    expect(columnSort([["a", "2"], ["b", "10"]], 1, -1)).toEqual([["b", "10"], ["a", "2"]]);
  });
});

describe("enhancer", () => {
  it("renders a csv through the lazy viewer and survives a re-render", async () => {
    const p = buildPreview("t.csv", "", new TextEncoder().encode("a,b\n1,2"));
    expect(p.kind).toBe("viewer");
    const root = document.createElement("div");
    root.innerHTML = previewBodyHtml(p);
    const e = new PreviewEnhancer();
    e.attach(root, p);
    await new Promise((r) => setTimeout(r, 50));
    expect(root.querySelectorAll("td")).toHaveLength(2);
    root.innerHTML = previewBodyHtml(p); // drive re-render
    e.attach(root, p);
    expect(root.querySelectorAll("td")).toHaveLength(2);
    e.attach(root, null);
    expect(root.querySelector("table")).toBeNull();
  });
  it("shows a friendly error when a 3D file is unusable", async () => {
    const p = buildPreview("bad.stl", "", new Uint8Array(10));
    const root = document.createElement("div");
    root.innerHTML = previewBodyHtml(p);
    new PreviewEnhancer().attach(root, p);
    await new Promise((r) => setTimeout(r, 300));
    expect(root.querySelector("[data-testid=viewer-error]")?.textContent).toMatch(/Download/);
  });
});
