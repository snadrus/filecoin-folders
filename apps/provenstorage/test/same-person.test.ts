import { BROWSER_ID_KEY, WALLET_KEY, guestName, resolveDisplayName } from "provenperson/view";
import { afterEach, describe, expect, it } from "vitest";
import { DriveApp } from "../src/drive-app.js";
import { openMockSession } from "../src/session.js";
import { personOf } from "../src/view.js";

describe("same ProvenPerson in ProvenStorage and ProvenPen/ProvenGrid", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    localStorage.clear();
  });

  it("opening the drive tells the editors who you are, so both show the same guest name", async () => {
    localStorage.setItem(BROWSER_ID_KEY, "a1b2c3d4e5f60718293a4b5c"); // the editors' random per-browser id
    const session = await openMockSession();
    const app = new DriveApp({ volume: session.volume, owner: session.owner, chain: "calibration", encrypted: false, volumeName: session.volumeName, cas: session.cas, felarumiUrl: "https://pen.example", felanumioUrl: "https://grid.example" });
    app.mount(document.body.appendChild(document.createElement("div")));
    await app.settled;
    expect(localStorage.getItem(WALLET_KEY)).toBe(session.owner.toLowerCase());
    // ProvenPen/ProvenGrid's name is resolveDisplayName(); ProvenStorage' is personOf(owner).
    expect(resolveDisplayName()).toBe(personOf(session.owner).displayName);
    expect(resolveDisplayName()).toBe(guestName(session.owner.toLowerCase()));
    expect(resolveDisplayName()).not.toBe(guestName("a1b2c3d4e5f60718293a4b5c"));
  });
});
