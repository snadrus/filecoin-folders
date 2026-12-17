import { describe, expect, it } from "vitest";
import { felFileName, felTitle } from "../src/blank.js";
import {
  applySelection,
  appLink,
  breadcrumbs,
  copyName,
  felKind,
  formatBytes,
  isTrashPath,
  meterPercent,
  folderBranches,
  itemCountLabel,
  statusCount,
  recentGroup,
  sortStats,
  uniqueName,
} from "../src/model.js";
import type { Stat } from "fil-folders";

function stat(name: string, type: "file" | "dir", extra: Partial<Stat> = {}): Stat {
  return { name, path: `/${name}`, type, size: type === "dir" ? 0 : 10, mtime: 1, ...extra };
}

describe("model", () => {
  it("formats sizes and the storage meter", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(meterPercent(0)).toBe(0);
    expect(meterPercent(1)).toBeGreaterThan(0);
  });

  it("recognizes new and legacy editor files and builds app links", () => {
    expect(felKind("Notes.pspen")).toBe("felarumi");
    expect(felKind("Notes.fipen")).toBe("felarumi");
    expect(felKind("Notes.trepen")).toBe("felarumi");
    expect(felKind("Budget.psgrid")).toBe("felanumio");
    expect(felKind("Budget.tregrid")).toBe("felanumio");
    expect(felKind("Notes.Felarumi")).toBe("felarumi");
    expect(felKind("Budget.figrid")).toBe("felanumio");
    expect(felKind("scene.felanumio")).toBe("felanumio");
    expect(felKind("notes.txt")).toBeNull();
    expect(felFileName("Notes", "felarumi")).toBe("Notes.pspen");
    expect(felFileName("Notes.felarumi", "felarumi")).toBe("Notes.pspen");
    expect(felFileName("Budget.felanumio", "felanumio")).toBe("Budget.psgrid");
    expect(felTitle("Notes.felarumi", "felarumi")).toBe("Notes");
    expect(felTitle("Notes.trepen", "felarumi")).toBe("Notes");
    expect(felTitle("Notes.pspen", "felarumi")).toBe("Notes");
    const link = appLink("felarumi", "bafy", "a.trepen", {
      felarumi: "https://trepen.example/",
      felanumio: "https://tregrid.example",
    });
    expect(link).toContain("pieceCid=bafy");
    expect(link).toContain("name=a.trepen");
    expect(link.startsWith("https://trepen.example/")).toBe(true);
  });

  it("builds breadcrumbs and trash paths", () => {
    expect(breadcrumbs("drive", "/docs/img").map((crumb) => crumb.label)).toEqual(["My Folders", "docs", "img"]);
    expect(breadcrumbs("trash", "/.trash")).toEqual([{ label: "Trash", path: "/.trash" }]);
    expect(isTrashPath("/.trash/a.txt")).toBe(true);
    expect(isTrashPath("/trash")).toBe(false);
  });

  it("selects with shift ranges and ctrl toggles", () => {
    const ordered = ["/a", "/b", "/c"];
    const ranged = applySelection({ ordered, selected: ["/a"], anchor: "/a", path: "/c", shift: true, toggle: false });
    expect(ranged.selected).toEqual(["/a", "/b", "/c"]);
    const toggled = applySelection({ ordered, selected: ranged.selected, anchor: "/c", path: "/b", shift: false, toggle: true });
    expect(toggled.selected).toEqual(["/a", "/c"]);
  });

  it("sorts folders first and names copies", () => {
    const sorted = sortStats([stat("b.txt", "file"), stat("A", "dir"), stat("a.txt", "file", { size: 3 })], "name", 1, true);
    expect(sorted.map((entry) => entry.name)).toEqual(["A", "a.txt", "b.txt"]);
    expect(copyName("notes.txt")).toBe("notes (copy).txt");
    const taken = new Set(["notes (copy).txt"]);
    expect(uniqueName("notes (copy).txt", taken)).toBe("notes (copy) (1).txt");
  });

  it("sorts by last opened, newest first, with folders still first", () => {
    const entries = [stat("a.txt", "file"), stat("b.txt", "file"), stat("Docs", "dir")];
    const opened = new Map<string, number>([["/b.txt", 20], ["/a.txt", 10]]);
    const sorted = sortStats(entries, "opened", -1, true, (path) => opened.get(path) ?? 0);
    expect(sorted.map((entry) => entry.name)).toEqual(["Docs", "b.txt", "a.txt"]);
  });

  it("sorts names with numbers the way people count", () => {
    const sorted = sortStats([stat("file10.txt", "file"), stat("file2.txt", "file"), stat("file1.txt", "file")], "name", 1, true);
    expect(sorted.map((entry) => entry.name)).toEqual(["file1.txt", "file2.txt", "file10.txt"]);
  });

  it("counts folders and files the way Drive does", () => {
    expect(itemCountLabel([])).toBe("");
    expect(itemCountLabel([{ type: "file" }])).toBe("1 file");
    expect(itemCountLabel([{ type: "dir" }, { type: "file" }, { type: "file" }])).toBe("1 folder, 2 files");
    expect(statusCount([{ type: "file" }], "note")).toBe("1 result");
    expect(statusCount([{ type: "file" }, { type: "dir" }], "note")).toBe("2 results");
    expect(statusCount([], "note")).toBe("");
    expect(statusCount([{ type: "file" }], "  ")).toBe("1 file");
  });

  it("lists sidebar folders and hides a collapsed parent's children", () => {
    const entries = [
      { path: "/Docs", name: "Docs", type: "dir" },
      { path: "/Docs/Plans", name: "Plans", type: "dir" },
      { path: "/Zoo", name: "Zoo", type: "dir" },
      { path: "/notes.txt", name: "notes.txt", type: "file" },
      { path: "/.trash/Old", name: "Old", type: "dir" },
    ];
    const closed = folderBranches(entries, new Set());
    expect(closed.map((node) => node.name)).toEqual(["Docs", "Zoo"]);
    expect(closed[0]?.childCount).toBe(1);
    expect(closed[0]?.expanded).toBe(false);
    const open = folderBranches(entries, new Set(["/Docs"]));
    expect(open.map((node) => `${node.depth}:${node.name}`)).toEqual(["0:Docs", "1:Plans", "0:Zoo"]);
  });

  it("groups recent files the way Drive does", () => {
    const now = Date.parse("2026-12-17T15:00:00");
    expect(recentGroup(now, now)).toBe("Today");
    expect(recentGroup(now - 24 * 60 * 60 * 1000, now)).toBe("Yesterday");
    expect(recentGroup(now - 3 * 24 * 60 * 60 * 1000, now)).toBe("Earlier this week");
    expect(recentGroup(now - 20 * 24 * 60 * 60 * 1000, now)).toBe("Earlier this month");
    expect(recentGroup(now - 40 * 24 * 60 * 60 * 1000, now)).toBe("Older");
  });
});
