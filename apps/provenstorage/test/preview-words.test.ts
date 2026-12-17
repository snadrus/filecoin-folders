import { describe, expect, it } from "vitest";
import { previewBodyHtml } from "../src/preview/body.js";
import type { PreviewData } from "../src/preview/build.js";

function textPreview(name: string, text: string): PreviewData {
  return { name, kind: "text", text };
}

describe("preview word count", () => {
  it("counts words in a plain text preview", () => {
    expect(previewBodyHtml(textPreview("notes.txt", "hello from the preview"))).toContain('data-testid="preview-words">4 words');
  });

  it("counts one word", () => {
    expect(previewBodyHtml(textPreview("notes.txt", "hello"))).toContain(">1 word<");
  });

  it("counts words under a markdown preview and skips code", () => {
    expect(previewBodyHtml(textPreview("notes.md", "one two"))).toContain(">2 words<");
    expect(previewBodyHtml(textPreview("notes.ts", "one two"))).not.toContain("preview-words");
  });
});
