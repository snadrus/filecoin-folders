import { describe, expect, it } from "vitest";
import { pdfPageCount } from "../src/preview/pdf-pages.js";

describe("pdf page count", () => {
  it("counts page objects and skips the pages tree", () => {
    const pdf = `%PDF-1.4
1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj
2 0 obj << /Type /Pages /Count 2 /Kids [3 0 R 4 0 R] >> endobj
3 0 obj << /Type /Page /Parent 2 0 R >> endobj
4 0 obj << /Type /Page /Parent 2 0 R >> endobj
%%EOF`;
    expect(pdfPageCount(new TextEncoder().encode(pdf))).toBe(2);
  });
});
