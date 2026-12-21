import { describe, expect, it } from "vitest";
import { highlightCode, numberedCode, prettyJson, renderMarkdown } from "../src/preview/rich-text.js";

describe("rich text preview", () => {
  it("renders markdown headings and lists and escapes html", () => {
    const html = renderMarkdown("# Hello\n\n- one\n- **two**\n\n<script>alert(1)</script>");
    expect(html).toContain("<h1>Hello</h1>");
    expect(html).toContain("<li>one</li>");
    expect(html).toContain("<strong>two</strong>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain("<script>");
  });

  it("numbers code lines and escapes html", () => {
    const html = numberedCode('const name = "hi"\n// <script>', "app.js");
    expect(html).toContain('<span class="code-no" data-testid="code-no">1</span>');
    expect(html).toContain('<span class="code-no" data-testid="code-no">2</span>');
    expect(html).toContain('<span class="tok-kw">const</span>');
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain("<script>");
  });

  it("colors code keywords and escapes html", () => {
    const html = highlightCode('const name = "hi"\n// <script>', "app.js");
    expect(html).toContain('<span class="tok-kw">const</span>');
    expect(html).toContain('<span class="tok-lit">&quot;hi&quot;</span>');
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain("<script>");
  });

  it("pretty-prints json and leaves broken json alone", () => {
    expect(prettyJson('{"b":1,"a":2}')).toBe('{\n  "b": 1,\n  "a": 2\n}');
    expect(prettyJson("{nope")).toBe("{nope");
  });

  it("renders https links and tables and drops other urls", () => {
    const html = renderMarkdown("[Docs](https://example.com/docs)\n\n[bad](javascript:alert(1))\n\n| Name | Size |\n| --- | --- |\n| Ada | 2 |\n");
    expect(html).toContain('<a href="https://example.com/docs" target="_blank" rel="noopener noreferrer">Docs</a>');
    expect(html).not.toContain("href=\"javascript:");
    expect(html).toContain("<th>Name</th>");
    expect(html).toContain("<td>Ada</td>");
    expect(html).not.toContain("<td>---</td>");
  });
});
