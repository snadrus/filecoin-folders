import { describe, expect, it } from "vitest";
import { contentSnippet, searchableFile } from "../src/content-search.js";
import { matchesType } from "../src/model.js";

describe("content search", () => {
  it("keeps a short window around the match", () => {
    const text = `${"word ".repeat(20)}lighthouse on the coast ${"more ".repeat(20)}`;
    const snippet = contentSnippet(text, "lighthouse");
    expect(snippet).toContain("lighthouse");
    expect(snippet!.startsWith("…")).toBe(true);
    expect(snippet!.endsWith("…")).toBe(true);
  });

  it("returns null when the text does not contain the query", () => {
    expect(contentSnippet("hello there", "missing")).toBeNull();
    expect(contentSnippet("hello", "  ")).toBeNull();
  });

  it("opens text files and skips pictures and large files", () => {
    expect(searchableFile("notes.txt", 12)).toBe(true);
    expect(searchableFile("photo.png", 12)).toBe(false);
    expect(searchableFile("notes.txt", 300 * 1024)).toBe(false);
  });

  it("treats video and audio as their own types", () => {
    expect(matchesType({ name: "clip.mp4", type: "file" }, "video")).toBe(true);
    expect(matchesType({ name: "song.mp3", type: "file" }, "audio")).toBe(true);
    expect(matchesType({ name: "notes.txt", type: "file" }, "video")).toBe(false);
    expect(matchesType({ name: "clip.mp4", type: "file" }, "document")).toBe(false);
  });
});
