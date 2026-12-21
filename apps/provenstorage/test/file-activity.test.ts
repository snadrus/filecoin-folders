import { describe, expect, it } from "vitest";
import { appendFileEvent, eventsForPath, fileEventLabel, remapFileEvents, type FileEvent } from "../src/file-activity.js";

const uploaded: FileEvent = { path: "/notes.txt", kind: "uploaded", when: 1 };

describe("file activity", () => {
  it("names an upload, a rename, a move, and a new version", () => {
    expect(fileEventLabel(uploaded)).toBe("You uploaded this");
    expect(fileEventLabel({ path: "/letter.txt", kind: "renamed", when: 2, detail: "notes.txt" })).toBe("You renamed this from “notes.txt”");
    expect(fileEventLabel({ path: "/Inbox/letter.txt", kind: "moved", when: 3, detail: "My Folders" })).toBe("You moved this from My Folders");
    expect(fileEventLabel({ path: "/Inbox/letter.txt", kind: "version", when: 4 })).toBe("You saved a new version");
  });

  it("keeps events on the file after a rename or a move", () => {
    const renamed = remapFileEvents(appendFileEvent([], uploaded), "/notes.txt", "/letter.txt");
    const moved = remapFileEvents(renamed, "/letter.txt", "/Inbox/letter.txt");
    expect(eventsForPath(moved, "/Inbox/letter.txt").map((event) => event.kind)).toEqual(["uploaded"]);
    expect(eventsForPath(moved, "/notes.txt")).toEqual([]);
  });
});
