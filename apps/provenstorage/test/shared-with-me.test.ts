import { describe, expect, it } from "vitest";
import { SHARED_META_PATH, describeShareUrl, dropShare, isHiddenMetaPath, isSharedStorageKey, pageLooksShared, parseSharedList, rememberShare, scrubSharedStorage, shareKind } from "../src/shared-with-me.js";

const BY = `0x${"ab".repeat(20)}`;
const PRIVATE = `v=pf1&d=doc&k=keymaterial&by=${BY}`;

describe("shared with me", () => {
  it("names a private share link and a pasted file link", () => {
    const share = describeShareUrl("https://cal.scionbase.ai/share/?name=notes.txt#fp=secret", 5);
    expect(share).toMatchObject({ name: "notes.txt", kind: "Document", openedAt: 5 });
    expect(share?.url).toContain("#fp=secret");
    expect(shareKind("Budget.psgrid")).toBe("Spreadsheet");
    expect(shareKind("Pitch.psdeck")).toBe("Presentation");
    expect(pageLooksShared("https://cal.scionbase.ai/provendeck/?name=Pitch.psdeck#fp=secret")).toBe(true);
    expect(describeShareUrl("not a link")).toBeNull();
  });

  it("keeps the newest open first and can drop a link", () => {
    const first = rememberShare([], "https://cal.scionbase.ai/share/?name=a.txt#fp=1", 1);
    const both = rememberShare(first, "https://cal.scionbase.ai/share/?name=a.txt#fp=1", 2);
    expect(both).toHaveLength(1);
    expect(both[0]?.openedAt).toBe(2);
    expect(dropShare(both, both[0]!.url)).toEqual([]);
  });

  it("recognizes only a real share url", () => {
    expect(pageLooksShared("https://cal.scionbase.ai/share/?name=a.txt#fp=secret")).toBe(true);
    expect(pageLooksShared("https://folders.example/?name=notes.txt#fp=sharedsecret")).toBe(true);
    expect(pageLooksShared(`https://folders.example/#${PRIVATE}`)).toBe(true);
    expect(pageLooksShared(`https://folders.example/share/?cid=${"a".repeat(32)}`)).toBe(true);
    expect(pageLooksShared("https://folders.example/share/?src=https://cdn.example/file.bin")).toBe(true);
    expect(pageLooksShared("https://folders.example/?name=a.txt")).toBe(false);
    expect(pageLooksShared("https://folders.example/#/Docs")).toBe(false);
    expect(pageLooksShared(`https://folders.example/#${"not-a-share".repeat(4)}`)).toBe(false);
    expect(pageLooksShared("https://folders.example/share/")).toBe(false);
    expect(pageLooksShared("https://folders.example/")).toBe(false);
  });

  it("parses a saved list and hides the metadata path", () => {
    const raw = JSON.stringify([{ url: "https://folders.example/?name=a.txt#fp=1", openedAt: 4 }, { url: "nope" }]);
    expect(parseSharedList(raw)).toMatchObject([{ name: "a.txt", openedAt: 4 }]);
    expect(parseSharedList("not json")).toEqual([]);
    expect(isHiddenMetaPath(SHARED_META_PATH)).toBe(true);
    expect(isHiddenMetaPath("/.provenstorage")).toBe(true);
    expect(isHiddenMetaPath("/Docs/notes.txt")).toBe(false);
  });

  it("removes leftover plaintext share keys and ignores every other key", () => {
    const kept = new Map<string, string>([
      ["fifolders:shared-with-me", "https://folders.example/#fp=secret"],
      ["fifolders:shared-with-me:314159", "https://folders.example/#fp=other"],
      ["fifolders:mem-volume:0xabc:Folders", "[]"],
    ]);
    const storage = {
      get length() {
        return kept.size;
      },
      key(index: number) {
        return [...kept.keys()][index] ?? null;
      },
      removeItem(key: string) {
        kept.delete(key);
      },
    };
    expect(isSharedStorageKey("fifolders:shared-with-me:314159")).toBe(true);
    scrubSharedStorage(storage);
    expect([...kept.keys()]).toEqual(["fifolders:mem-volume:0xabc:Folders"]);
  });
});
