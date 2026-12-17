import { describe, expect, it } from "vitest";
import { describeShareUrl, dropShare, pageLooksShared, rememberShare, shareKind } from "../src/shared-with-me.js";

describe("shared with me", () => {
  it("names a private share link and a pasted file link", () => {
    const share = describeShareUrl("https://cal.scionbase.ai/share/?name=notes.txt#fp=secret", 5);
    expect(share).toMatchObject({ name: "notes.txt", kind: "Document", openedAt: 5 });
    expect(share?.url).toContain("#fp=secret");
    expect(shareKind("Budget.psgrid")).toBe("Spreadsheet");
    expect(describeShareUrl("not a link")).toBeNull();
  });

  it("keeps the newest open first and can drop a link", () => {
    const first = rememberShare([], "https://cal.scionbase.ai/share/?name=a.txt#fp=1", 1);
    const both = rememberShare(first, "https://cal.scionbase.ai/share/?name=a.txt#fp=1", 2);
    expect(both).toHaveLength(1);
    expect(both[0]?.openedAt).toBe(2);
    expect(dropShare(both, both[0]!.url)).toEqual([]);
  });

  it("recognizes a share page without treating a folder hash as one", () => {
    expect(pageLooksShared("https://cal.scionbase.ai/share/?name=a.txt#fp=secret")).toBe(true);
    expect(pageLooksShared("https://folders.example/?name=a.txt")).toBe(true);
    expect(pageLooksShared("https://folders.example/#/Docs")).toBe(false);
    expect(pageLooksShared("https://folders.example/")).toBe(false);
  });
});
