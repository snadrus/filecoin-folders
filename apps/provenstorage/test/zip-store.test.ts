import { describe, expect, it } from "vitest";
import { zipStore } from "../src/zip-store.js";

describe("zipStore", () => {
  it("stores a file uncompressed with its name", () => {
    const zip = zipStore([{ name: "notes/one.txt", bytes: new TextEncoder().encode("hello") }]);
    expect(Buffer.from(zip.subarray(0, 4)).toString("latin1")).toBe("PK\u0003\u0004");
    const text = Buffer.from(zip).toString("latin1");
    expect(text).toContain("notes/one.txt");
    expect(text).toContain("hello");
    expect(zip.at(-22)).toBe(0x50);
    expect(zip.at(-21)).toBe(0x4b);
    expect(zip.at(-20)).toBe(0x05);
    expect(zip.at(-19)).toBe(0x06);
  });

  it("renames a second file that would collide", () => {
    const zip = zipStore([
      { name: "a.txt", bytes: Uint8Array.of(1) },
      { name: "a.txt", bytes: Uint8Array.of(2) },
    ]);
    const text = Buffer.from(zip).toString("latin1");
    expect(text).toContain("a-2.txt");
  });
});
