import { describe, expect, it } from "vitest";
import { prettyJson, renderMarkdown } from "../src/preview/rich-text.js";

describe("rich text preview", () => {
  it("renders markdown headings and lists and escapes html", () => {
    const html = renderMarkdown("# Hello\n\n- one\n- **two**\n\n<script>alert(1)</script>");
    expect(html).toContain("<h1>Hello</h1>");
    expect(html).toContain("<li>one</li>");
    expect(html).toContain("<strong>two</strong>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain("<script>");
  });

  it("pretty-prints json and leaves broken json alone", () => {
    expect(prettyJson('{"b":1,"a":2}')).toBe('{\n  "b": 1,\n  "a": 2\n}');
    expect(prettyJson("{nope")).toBe("{nope");
  });
});
