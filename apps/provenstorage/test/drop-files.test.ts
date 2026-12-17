import { describe, expect, it } from "vitest";
import { filesFromDrop } from "../src/drop-files.js";

function fileEntry(name: string, text: string) {
  return {
    isFile: true,
    isDirectory: false,
    name,
    file: (ok: (file: File) => void) => ok(new File([text], name, { type: "text/plain" })),
  };
}

function dirEntry(name: string, children: ReturnType<typeof fileEntry>[]) {
  return {
    isFile: false,
    isDirectory: true,
    name,
    createReader: () => ({
      readEntries: (ok: (entries: unknown[]) => void) => {
        const batch = children.splice(0, children.length);
        ok(batch);
      },
    }),
  };
}

describe("filesFromDrop", () => {
  it("keeps the folder path of a dropped folder", async () => {
    const folder = dirEntry("Docs", [fileEntry("one.txt", "hello")]);
    const transfer = {
      items: [{ webkitGetAsEntry: () => folder }],
      files: [],
    } as unknown as DataTransfer;
    const dropped = await filesFromDrop(transfer);
    expect(dropped.map((item) => item.rel)).toEqual(["Docs/one.txt"]);
    expect(new TextDecoder().decode(new Uint8Array(await dropped[0]!.file.arrayBuffer()))).toBe("hello");
  });

  it("falls back to the file list when the browser has no entries", async () => {
    const file = new File(["x"], "plain.txt", { type: "text/plain" });
    const transfer = { items: [{}], files: [file] } as unknown as DataTransfer;
    const dropped = await filesFromDrop(transfer);
    expect(dropped.map((item) => item.rel)).toEqual(["plain.txt"]);
  });
});
