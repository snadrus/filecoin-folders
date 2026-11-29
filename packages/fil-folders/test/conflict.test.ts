import { describe, expect, it } from "vitest";
import { CasConflictError, NotFoundError } from "../src/index.js";
import { decode, makeVolume, text } from "./helpers.js";

describe("compare-and-swap merge", () => {
  it("merges non-overlapping paths and surfaces a true conflict", async () => {
    const { volume: left, storage, registry } = await makeVolume();
    const right = (await makeVolume({ storage, registry })).volume;

    await right.tx(async (draft) => {
      await left.put("/a.txt", text("A"));
      await draft.put("/b.txt", text("B"));
    });
    expect(decode(await right.get("/a.txt"))).toBe("A");
    expect(decode(await right.get("/b.txt"))).toBe("B");
    expect(decode(await left.get("/b.txt"))).toBe("B");

    const third = (await makeVolume({ storage, registry })).volume;
    const fourth = (await makeVolume({ storage, registry, onConflict: "throw" })).volume;
    await expect(
      fourth.tx(async (draft) => {
        await third.put("/a.txt", text("from-third"));
        await draft.put("/a.txt", text("from-fourth"));
      }),
    ).rejects.toBeInstanceOf(CasConflictError);
    expect(decode(await third.get("/a.txt"))).toBe("from-third");
    expect(decode(await left.get("/b.txt"))).toBe("B");
  });

  it("merges a delete with a disjoint add and conflicts when the same file is edited", async () => {
    const { volume: left, storage, registry } = await makeVolume();
    await left.put("/a.txt", text("1"));
    await left.put("/b.txt", text("2"));
    const right = (await makeVolume({ storage, registry })).volume;

    await right.tx(async (draft) => {
      await left.rm("/a.txt");
      await draft.put("/c.txt", text("3"));
    });
    await expect(right.get("/a.txt")).rejects.toBeInstanceOf(NotFoundError);
    expect(decode(await right.get("/b.txt"))).toBe("2");
    expect(decode(await right.get("/c.txt"))).toBe("3");

    await left.put("/b.txt", text("left"));
    const editor = (await makeVolume({ storage, registry, onConflict: "throw" })).volume;
    await expect(
      editor.tx(async (draft) => {
        await left.put("/b.txt", text("raced"));
        await draft.put("/b.txt", text("draft"));
      }),
    ).rejects.toMatchObject({ name: "CasConflictError", paths: ["/b.txt"] });
    expect(decode(await left.get("/b.txt"))).toBe("raced");
  });

  it("A 2026-11-28: by default two writers' same-name adds keep both, edits of one file keep the later, delete beside edit keeps the edit", async () => {
    const { volume: left, storage, registry } = await makeVolume();
    await left.put("/b.txt", text("base"));
    await left.put("/gone.txt", text("g"));
    const right = (await makeVolume({ storage, registry })).volume;
    await right.tx(async (draft) => {
      await left.put("/a.txt", text("from-left"));
      await left.put("/b.txt", text("left-edit"));
      await left.rm("/gone.txt");
      await draft.put("/a.txt", text("from-right"));
      await draft.put("/b.txt", text("right-edit"));
      await draft.put("/gone.txt", text("g-edited"));
    });
    const names = (await right.ls("/")).map((e) => e.name);
    expect(names.filter((n) => n.startsWith("a"))).toHaveLength(2);
    const bodies = await Promise.all(names.filter((n) => n.startsWith("a")).map(async (n) => decode(await right.get(`/${n}`))));
    expect(bodies.sort()).toEqual(["from-left", "from-right"]);
    expect(["left-edit", "right-edit"]).toContain(decode(await right.get("/b.txt")));
    expect(decode(await right.get("/gone.txt"))).toBe("g-edited");
    // Both devices compute the same answer.
    const other = (await makeVolume({ storage, registry })).volume;
    expect((await other.ls("/")).map((e) => e.name)).toEqual(names);
  });

  it("merges encrypted volumes when the paths do not overlap", async () => {
    const { volume: left, storage, registry } = await makeVolume({ encryption: true });
    const right = (await makeVolume({ storage, registry, encryption: true })).volume;
    await right.tx(async (draft) => {
      await left.put("/left.txt", text("L"));
      await draft.put("/right.txt", text("R"));
    });
    expect(decode(await right.get("/left.txt"))).toBe("L");
    expect(decode(await left.get("/right.txt"))).toBe("R");
  });
});
