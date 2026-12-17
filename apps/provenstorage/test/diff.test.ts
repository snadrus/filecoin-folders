import { describe, expect, it } from "vitest";
import { lineDiff, looksBinary } from "../src/preview/diff.js";

describe("version compare", () => {
  it("marks a replaced line as removed and added", () => {
    const rows = lineDiff("first draft\n", "second draft!\n");
    expect(rows.filter((row) => row.kind === "del").map((row) => row.text)).toContain("first draft");
    expect(rows.filter((row) => row.kind === "add").map((row) => row.text)).toContain("second draft!");
  });

  it("treats a zero byte as binary", () => {
    expect(looksBinary(new Uint8Array([65, 0, 66]))).toBe(true);
    expect(looksBinary(new TextEncoder().encode("hello"))).toBe(false);
  });
});
