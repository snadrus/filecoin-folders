import { describe, expect, it } from "vitest";
import { matchesDateRange, matchesSize } from "../src/model.js";

describe("advanced search bounds", () => {
  it("keeps files in a size band", () => {
    expect(matchesSize("file", 20, "small")).toBe(true);
    expect(matchesSize("file", 2 * 1024 * 1024, "small")).toBe(false);
    expect(matchesSize("file", 2 * 1024 * 1024, "medium")).toBe(true);
    expect(matchesSize("file", 20 * 1024 * 1024, "large")).toBe(true);
    expect(matchesSize("dir", 0, "small")).toBe(false);
  });

  it("keeps a modified time inside the chosen dates", () => {
    const day = Date.parse("2026-06-15T12:00:00");
    expect(matchesDateRange(day, "2026-06-01", "2026-06-30")).toBe(true);
    expect(matchesDateRange(day, "2026-06-16", "")).toBe(false);
    expect(matchesDateRange(day, "", "2026-06-14")).toBe(false);
  });
});
