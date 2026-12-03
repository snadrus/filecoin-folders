// The localStorage record that tells a first-time browser from one that has opened or created a drive.
import { beforeEach, describe, expect, it } from "vitest";
import { hasDriveRecord } from "../src/live-onboarding.js";
import { createLiveOnboarding } from "../src/live-onboarding.js";

describe("hasDriveRecord", () => {
  beforeEach(() => localStorage.clear());
  it("is false in a fresh browser", () => {
    expect(hasDriveRecord()).toBe(false);
    expect(createLiveOnboarding().knownVisitor?.()).toBe(false);
  });
  it("is true once the known-drive flag (new key) or a saved passkey exists; existing key names are untouched", () => {
    localStorage.setItem("fifolders:known-drive", "1");
    expect(hasDriveRecord()).toBe(true);
    localStorage.clear();
    localStorage.setItem("fifolders:passkey", JSON.stringify({ credentialId: "abc", x: "0x01", y: "0x02" }));
    expect(hasDriveRecord()).toBe(true);
  });
});
