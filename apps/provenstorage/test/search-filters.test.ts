import { describe, expect, it } from "vitest";
import { matchesModified } from "../src/model.js";

const now = Date.parse("2026-12-17T17:00:00Z");

describe("matchesModified", () => {
  it("keeps today and drops an older file", () => {
    const today = Date.parse("2026-12-17T09:00:00Z");
    const older = Date.parse("2026-11-01T09:00:00Z");
    expect(matchesModified(today, "today", now)).toBe(true);
    expect(matchesModified(older, "today", now)).toBe(false);
    expect(matchesModified(older, "month", now)).toBe(false);
    expect(matchesModified(today, "week", now)).toBe(true);
    expect(matchesModified(older, "", now)).toBe(true);
  });

  it("accepts a timestamp in seconds", () => {
    const todaySeconds = Date.parse("2026-12-17T09:00:00Z") / 1000;
    expect(matchesModified(todaySeconds, "today", now)).toBe(true);
  });
});
