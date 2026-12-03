import { describe, expect, it } from "vitest";
import { felKindOfPath } from "../src/fel-names";
import { felKind } from "../src/model";

describe("pre-rename file names", () => {
  it("opens .pspen and .psgrid, and older .trepen, .fipen, .felarumi (and grid twins)", () => {
    expect(felKind("Notes.pspen")).toBe("felarumi");
    expect(felKind("Budget.psgrid")).toBe("felanumio");
    expect(felKind("Notes.fipen")).toBe("felarumi");
    expect(felKind("Budget.figrid")).toBe("felanumio");
    expect(felKind("Notes.trepen")).toBe("felarumi");
    expect(felKind("Budget.tregrid")).toBe("felanumio");
    expect(felKind("OLD.FIPEN")).toBe("felarumi");
    expect(felKind("older.felarumi")).toBe("felarumi");
    expect(felKind("older.felanumio")).toBe("felanumio");
    expect(felKind("readme.txt")).toBeNull();
  });

  it("keeps routing a .figrid path to the spreadsheet editor", () => {
    expect(felKindOfPath("/Budget.psgrid")).toBe("felanumio");
    expect(felKindOfPath("/Budget.figrid")).toBe("felanumio");
    expect(felKindOfPath("/Budget.tregrid")).toBe("felanumio");
    expect(felKindOfPath("/Notes.pspen")).toBe("felarumi");
    expect(felKindOfPath("/Notes.fipen")).toBe("felarumi");
  });

  it("writes new files as .pspen and .psgrid", async () => {
    const { felFileName, felTitle } = await import("../src/blank");
    expect(felFileName("Notes", "felarumi")).toBe("Notes.pspen");
    expect(felFileName("Notes.fipen", "felarumi")).toBe("Notes.pspen");
    expect(felFileName("Budget", "felanumio")).toBe("Budget.psgrid");
    expect(felFileName("Budget.figrid", "felanumio")).toBe("Budget.psgrid");
    expect(felTitle("Notes.pspen", "felarumi")).toBe("Notes");
    expect(felTitle("Notes.trepen", "felarumi")).toBe("Notes");
    expect(felTitle("Notes.fipen", "felarumi")).toBe("Notes");
    expect(felTitle("Notes.felarumi", "felarumi")).toBe("Notes");
    expect(felTitle("Budget.psgrid", "felanumio")).toBe("Budget");
    expect(felTitle("Budget.tregrid", "felanumio")).toBe("Budget");
  });

  it("keeps an existing file's extension when the title changes", async () => {
    const { felTarget } = await import("../src/fel-names");
    expect(felTarget("/Notes.trepen", "Renamed")).toEqual({ from: "/Notes.trepen", to: "/Renamed.trepen" });
    expect(felTarget("/Work/Plan.fipen", "Plan v2")).toEqual({ from: "/Work/Plan.fipen", to: "/Work/Plan v2.fipen" });
    expect(felTarget("/Untitled document.pspen", "New notes")).toEqual({
      from: "/Untitled document.pspen",
      to: "/New notes.pspen",
    });
    expect(felTarget("/Budget.psgrid", "Q1")).toEqual({ from: "/Budget.psgrid", to: "/Q1.psgrid" });
  });
});
