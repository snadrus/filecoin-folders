import { describe, expect, it } from "vitest";
import { templateById, templateBytes } from "../src/blank.js";
import { addShortcut, dropShortcuts, folderPath, shortcutPath } from "../src/shortcuts.js";

describe("templates", () => {
  it("writes meeting notes and a budget sheet", () => {
    const notes = new TextDecoder().decode(templateBytes(templateById("meeting")!));
    expect(notes).toContain("Agenda");
    expect(notes).toContain("Meeting notes");
    const budget = JSON.parse(new TextDecoder().decode(templateBytes(templateById("budget")!))) as { sheets: { cells: Record<string, string> }[] };
    expect(budget.sheets[0]?.cells.A1).toBe("Item");
    expect(budget.sheets[0]?.cells.B1).toBe("Amount");
  });
});

describe("shortcuts", () => {
  it("keeps one shortcut per folder and name", () => {
    const first = addShortcut([], { folder: "/", name: "notes shortcut", target: "/notes.txt" });
    const next = addShortcut(first, { folder: "/", name: "notes shortcut", target: "/other.txt" });
    expect(next).toHaveLength(1);
    expect(next[0]?.target).toBe("/other.txt");
    expect(shortcutPath(next[0]!)).toBe("/notes shortcut");
    expect(dropShortcuts(next, ["/notes shortcut"])).toEqual([]);
    expect(folderPath("Docs")).toBe("/Docs");
    expect(folderPath("/")).toBe("/");
  });
});
