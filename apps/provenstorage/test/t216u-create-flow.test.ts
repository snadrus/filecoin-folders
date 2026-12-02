// t216u: landing copy, "Create a new storage folder" -> straight to Checkout, post-Checkout naming (no added latency),
// random wallet names the same in every view, and no ellipsis on names.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { BROWSER_ID_KEY, WALLET_KEY, guestName, resolveDisplayName } from "provenperson/view";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DriveApp } from "../src/drive-app.js";
import { applyPendingFolderLabel, cleanFolderLabel, clearNamingPending, loadFolderLabel, markNamingPending, namingPending, pendingFolderLabel, setPendingFolderLabel } from "../src/folder-label.js";
import { PASSKEY_EXISTING, PASSKEY_NEW, PASSKEY_RDNS } from "../src/live-onboarding.js";
import { createMockOnboarding } from "../src/mock-onboarding.js";
import { prepareOnboarding } from "../src/onboarding-controller.js";
import type { OnboardingIO } from "../src/onboarding-io.js";
import { openMockSession } from "../src/session.js";
import { SPONSORED_DEPOSIT_NOTE } from "../src/sponsored.js";
import { personOf, renderApp, type ViewModel } from "../src/view.js";
import { sharePageHtml } from "../src/share/share-page.js";

function model(over: Partial<ViewModel>): ViewModel {
  return {
    connected: false, costsOpen: false, costs: { depositNote: SPONSORED_DEPOSIT_NOTE, datasetNote: "" }, chainSteps: [], activity: [], activityPending: false,
    runway: { headline: "", detail: "", low: false, showAdd: false, datasetLabel: "" }, loose: [], looseSummary: "", txlogOpen: false, badges: {}, chain: "calibration",
    mainnetBlocked: false, volumeName: "My Drive", encrypt: false, encrypted: false, owner: "", nav: "drive", cwdLabel: "", crumbs: [{ label: "My Folders", path: "/" }], query: "", entries: [],
    selected: [], stars: new Set(), storageUsed: 0, newMenu: false, accountMenu: false, context: null, dialog: null, details: null,
    downloads: { active: null, pending: [], error: null, finished: [] }, preview: null, uploads: [], toasts: [], walletPrompts: [], setupNote: "", setupStep: null,
    dropPath: null, dragging: false, felarumiUrl: "", felanumioUrl: "", connectError: "", wallets: [], walletRdns: "", panel: null, setupError: "", stagedCount: 0, view: "list",
    sortKey: "name", sortDir: 1, ...over,
  } as unknown as ViewModel;
}
const mount = (html: string) => Object.assign(document.createElement("div"), { innerHTML: html });
const passkeyChoices = [{ rdns: PASSKEY_NEW, name: "" }, { rdns: PASSKEY_EXISTING, name: "" }];
const readyPanel = (address = "0x00000000000000000000000000000000000000aa") =>
  ({ address, fil: "0", usdfc: "0", deposit: "2.99", availableFunds: "", lockupRate: "0", paymentsReady: true, sessionReady: false, sessionExpiry: "", datasets: [{ id: "7" }], selectedDatasetId: "7", createPrimary: false, legacyRegistry: false, signatures: 0, connectPrompts: 0 }) as never;

describe("t216u landing", () => {
  beforeEach(() => vi.stubEnv("VITE_SPONSOR_URL", "https://sponsor.example"));
  afterEach(() => vi.unstubAllEnvs());

  it("sign-in says 'Sign in to an existing storage folder' (no passkey), then a box sells a $5 folder", () => {
    for (const wallets of [passkeyChoices, [{ rdns: PASSKEY_RDNS, name: "" }, ...passkeyChoices]]) {
      const root = mount(renderApp(model({ wallets })));
      const signIn = root.querySelector<HTMLButtonElement>("[data-testid=passkey-continue], [data-testid=passkey-existing]")!;
      expect(signIn.textContent).toBe("Sign in to an existing storage folder");
      expect(signIn.className).toBe("primary");
      expect(signIn.textContent!.toLowerCase()).not.toContain("passkey");
      const box = root.querySelector("[data-testid=create-volume]")!;
      expect(box.classList.contains("create-box")).toBe(true);
      expect(root.querySelector("[data-testid=passkey-signin]")!.compareDocumentPosition(box) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(box.querySelector("[data-testid=create-title]")!.textContent).toBe("Create a new storage folder, just $5");
      expect(box.querySelector("[data-testid=create-pitch]")!.textContent).toBe("No need for a crypto wallet.");
      const make = box.querySelector<HTMLButtonElement>("[data-testid=passkey-new]")!;
      expect([make.name, make.value, make.type]).toEqual(["wallet", PASSKEY_NEW, "submit"]);
      expect(make.textContent).toBe("Create a new storage folder");
      // The folder is named after Checkout, not on the landing page.
      expect(root.querySelector("[data-testid=volume-name]")).toBeNull();
    }
  });

  it("no passkey support: no create box, and the sign-in note says so", () => {
    const root = mount(renderApp(model({ wallets: [] })));
    expect(root.querySelector("[data-testid=create-volume]")).toBeNull();
    expect(root.querySelector("[data-testid=passkey-unavailable]")).toBeTruthy();
  });

  it("shows what Create is doing while the passkey and Checkout open", () => {
    const root = mount(renderApp(model({ wallets: passkeyChoices, connectStatus: "Taking you to checkout…" })));
    expect(root.querySelector("[data-testid=connect-status]")!.textContent).toContain("Taking you to checkout…");
  });
});

describe("t216u naming after Checkout", () => {
  beforeEach(() => vi.stubEnv("VITE_SPONSOR_URL", "https://sponsor.example"));
  afterEach(() => { vi.unstubAllEnvs(); localStorage.clear(); document.body.innerHTML = ""; });

  it("replaces the landing while the account settles, then yields to the drive (never blocks it)", () => {
    const settling = mount(renderApp(model({ wallets: passkeyChoices, naming: { active: true, value: "My Folders", submitted: false }, loadStep: "Applying your payment…" })));
    expect(settling.querySelector("[data-testid=connect]")).toBeNull();
    expect(settling.querySelector<HTMLInputElement>("[data-testid=folder-name-input]")!.value).toBe("My Folders");
    expect(settling.querySelector("[data-testid=naming-status]")!.textContent).toContain("Applying your payment…");
    expect(settling.querySelector("[data-testid=folder-name-save]")).toBeTruthy();
    // Panel ready (still opening): same card. A setup problem shows the setup shell instead.
    expect(mount(renderApp(model({ panel: readyPanel(), naming: { active: true, value: "x", submitted: false } }))).querySelector("[data-testid=folder-name-input]")).toBeTruthy();
    const stuck = mount(renderApp(model({ panel: { ...(readyPanel() as object), paymentsReady: false } as never, naming: { active: true, value: "x", submitted: false } })));
    expect(stuck.querySelector("[data-testid=folder-name-input]")).toBeNull();
    expect(stuck.querySelector("[data-testid=fix-payments]")).toBeTruthy();
    // Drive connected before a name was saved: the drive shows, the name is a banner.
    const drive = mount(renderApp(model({ connected: true, owner: "0x00000000000000000000000000000000000000aa", naming: { active: true, value: "My Folders", submitted: false } })));
    expect(drive.querySelector("[data-testid=browser] [data-testid=naming]")).toBeTruthy();
    expect(drive.querySelector("[data-testid=account]")).toBeTruthy();
  });

  it("saved but not ready yet: input locked, says it will be applied", () => {
    const root = mount(renderApp(model({ naming: { active: true, value: "Photos", submitted: true } })));
    expect(root.querySelector<HTMLInputElement>("[data-testid=folder-name-input]")!.disabled).toBe(true);
    expect(root.querySelector("[data-testid=naming-status]")!.textContent).toContain("applied the moment your storage is ready");
  });

  it("folder-label helpers: clean, queue, bind to the account once", () => {
    expect(cleanFolderLabel("  Family \n photos\t ")).toBe("Family photos");
    expect(cleanFolderLabel("   ")).toBe("My Folders");
    expect(cleanFolderLabel("x".repeat(100))).toHaveLength(60);
    setPendingFolderLabel("Taxes", "calibration");
    expect(pendingFolderLabel("calibration")).toBe("Taxes");
    expect(applyPendingFolderLabel("0xAbC0000000000000000000000000000000000001", "calibration")).toBe("Taxes");
    expect(pendingFolderLabel("calibration")).toBeNull();
    expect(loadFolderLabel("0xabc0000000000000000000000000000000000001", "calibration")).toBe("Taxes");
    expect(applyPendingFolderLabel("0xabc0000000000000000000000000000000000001", "calibration")).toBeNull();
  });

  it("a name saved before the drive is ready is queued and applied on attach; saved after, applied at once", async () => {
    markNamingPending("calibration");
    const session = await openMockSession();
    const app = new DriveApp({ volume: null, owner: "", chain: "calibration", encrypted: false, volumeName: "My Drive", cas: { takeMerged: () => false }, felarumiUrl: "x", felanumioUrl: "y" });
    app.mount(document.body.appendChild(document.createElement("div")));
    app.naming = { active: true, value: "My Folders", submitted: false };
    app.submitFolderName("  Photos  ");
    expect(app.folderLabel).toBe("");
    expect(pendingFolderLabel("calibration")).toBe("Photos");
    expect(document.querySelector<HTMLInputElement>("[data-testid=folder-name-input]")!.disabled).toBe(true);
    app.attach({ volume: session.volume, owner: session.owner, chain: "calibration", encrypted: false, volumeName: session.volumeName, cas: session.cas, felarumiUrl: "x", felanumioUrl: "y" });
    await app.settled;
    expect(app.folderLabel).toBe("Photos");
    expect(app.naming.active).toBe(false);
    expect(pendingFolderLabel("calibration")).toBeNull();
    expect(namingPending("calibration")).toBe(false);
    expect(document.querySelector("[data-testid=naming]")).toBeNull();
    expect(document.body.textContent).toContain("Photos");
    expect(document.querySelector("[data-testid=breadcrumb]")!.textContent).toBe("Photos");
    expect(document.querySelector("[data-action=drive]")?.textContent ?? document.body.textContent).toContain("Photos");
    // Drive already ready: the banner applies immediately.
    app.naming = { active: true, value: "x", submitted: false };
    app.submitFolderName("Taxes 2026");
    expect(app.folderLabel).toBe("Taxes 2026");
    expect(app.naming.active).toBe(false);
  });

  it("the volume registry key is never touched by a folder name", async () => {
    const session = await openMockSession();
    const app = new DriveApp({ volume: session.volume, owner: session.owner, chain: "calibration", encrypted: false, volumeName: session.volumeName, cas: session.cas, felarumiUrl: "x", felanumioUrl: "y" });
    app.mount(document.body.appendChild(document.createElement("div")));
    app.submitFolderName("Anything goes");
    expect(app.volumeName).toBe(session.volumeName);
  });
});

describe("t216u create goes straight to Checkout", () => {
  beforeEach(() => vi.stubEnv("VITE_SPONSOR_URL", "https://sponsor.example"));
  afterEach(() => { vi.unstubAllEnvs(); localStorage.clear(); document.body.innerHTML = ""; });

  async function setup(over: Partial<OnboardingIO>) {
    const calls: string[] = [];
    const base = createMockOnboarding(new URLSearchParams());
    const io: OnboardingIO = {
      ...base,
      connect: async () => { calls.push("connect"); },
      fixPayments: async () => { calls.push("fixPayments"); },
      snapshot: async () => { calls.push("snapshot"); return { ...(readyPanel() as object), paymentsReady: false } as never; },
      ...over,
    };
    const app = new DriveApp({ volume: null, owner: "", chain: "calibration", encrypted: false, volumeName: "My Drive", cas: { takeMerged: () => false }, felarumiUrl: "x", felanumioUrl: "y" });
    app.mount(document.body.appendChild(document.createElement("div")));
    await prepareOnboarding(app, io);
    return { app, io, calls };
  }

  it("passkey then Checkout with no setup screen in between; the naming step is armed", async () => {
    const { app, calls } = await setup({});
    app.walletRdns = PASSKEY_NEW;
    await app.onConnect!({ chain: "calibration", volumeName: "My Drive", encrypt: false, create: true });
    expect(calls.slice(0, 2)).toEqual(["connect", "fixPayments"]);
    expect(app.panel).toBeNull(); // no "Buy storage credits" screen was shown
    expect(app.connectStatus).toBe("Taking you to checkout…");
    expect(namingPending("calibration")).toBe(true);
  });

  it("a failed Checkout start shows the error on the landing and disarms naming", async () => {
    const { app } = await setup({ fixPayments: async () => { throw new Error("sponsor down"); } });
    app.walletRdns = PASSKEY_NEW;
    await expect(app.onConnect!({ chain: "calibration", volumeName: "My Drive", encrypt: false, create: true })).rejects.toThrow("sponsor down");
    expect(namingPending("calibration")).toBe(false);
  });

  it("sign-in (not create) never starts Checkout by itself", async () => {
    const { app, calls } = await setup({});
    app.walletRdns = PASSKEY_EXISTING;
    await app.onConnect!({ chain: "calibration", volumeName: "My Drive", encrypt: false });
    expect(calls).not.toContain("fixPayments");
    expect(namingPending("calibration")).toBe(false);
  });

  it("returning from Checkout arms the naming step; a cancel disarms it; a top-up return does not show it", () => {
    markNamingPending("calibration");
    const mk = () => new DriveApp({ volume: null, owner: "", chain: "calibration", encrypted: false, volumeName: "My Drive", cas: { takeMerged: () => false }, felarumiUrl: "x", felanumioUrl: "y" });
    history.replaceState(null, "", "/?checkout=success&session_id=cs_test_1");
    expect(mk().naming.active).toBe(true);
    history.replaceState(null, "", "/?checkout=cancel");
    expect(mk().naming.active).toBe(false);
    expect(namingPending("calibration")).toBe(false);
    history.replaceState(null, "", "/?checkout=success&session_id=cs_test_2");
    expect(mk().naming.active).toBe(false);
    history.replaceState(null, "", "/");
  });
});

describe("t216u random wallet names", () => {
  afterEach(() => { localStorage.clear(); document.body.innerHTML = ""; });
  const OWNER = "0x60c343f29f391000000000000000000000000aca";

  it("the pending (no account yet) state never prints 'Passkey…'", () => {
    const root = mount(renderApp(model({ connected: false, panel: { ...(readyPanel() as object), paymentsReady: false, address: "Passkey 0x1234567890…" } as never, owner: "Passkey 0x1234567890…" })));
    const text = root.textContent ?? "";
    expect(text).not.toMatch(/Passkey 0x|Passkey…/);
    expect(root.querySelector("[data-testid=account-label]")!.textContent).toBe("New account");
  });

  it("menu, drive header, owner column, ProvenPen/ProvenGrid and the share page all show one guest name", () => {
    localStorage.setItem(BROWSER_ID_KEY, "a1b2c3d4e5f60718293a4b5c");
    localStorage.setItem(WALLET_KEY, OWNER); // what the drive writes when it opens (rememberSelf)
    const want = guestName(OWNER);
    const entry = { path: "/a.txt", name: "a.txt", type: "file", size: 3, mtime: 0, cid: "" };
    const html = renderApp(model({ connected: true, owner: OWNER, accountMenu: true, entries: [entry] as never, panel: readyPanel(OWNER) }));
    const root = mount(html);
    expect(root.querySelector("[data-testid=account-label]")!.textContent).toBe(want);
    expect(root.querySelector("[data-testid=identity-name]")!.textContent).toBe(want);
    expect(root.querySelector(".cell.owner")!.textContent!.trim()).toBe(want);
    expect(personOf(OWNER).displayName).toBe(want);
    expect(resolveDisplayName()).toBe(want);
    expect(sharePageHtml({ cid: "a".repeat(30), name: "a.txt", size: 3, owner: OWNER, chain: "calibration", direct: "" }, null)).toContain(`>${want}<`);
  });
});

describe("t216u no ellipsis, no clipped names", () => {
  const dir = join(import.meta.dirname, "..", "src");
  const css: string[] = [];
  const walk = (d: string) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else if (p.endsWith(".css")) css.push(p); } };
  walk(dir);

  it("no stylesheet truncates text with an ellipsis", () => {
    expect(css.length).toBeGreaterThan(3);
    for (const file of css) expect(readFileSync(file, "utf8"), file).not.toMatch(/text-overflow\s*:\s*ellipsis|line-clamp/);
  });

  it("name chips have no fixed max-width", () => {
    const all = css.map((f) => readFileSync(f, "utf8")).join("\n");
    for (const sel of [".account-text", ".treperson-name", ".treperson-chip", ".cell.owner", ".who"]) {
      const rules = [...all.matchAll(new RegExp(`${sel.replace(".", "\\.")}[^{]*\\{([^}]*)\\}`, "g"))].map((m) => m[1]);
      for (const body of rules) expect(body, sel).not.toMatch(/max-width\s*:\s*\d+px/);
    }
    expect(readFileSync(join(dir, "..", "..", "..", "packages/provenperson/src/view/dom.ts"), "utf8")).not.toMatch(/text-overflow|max-width:\s*\d+px/);
  });

  it("the phone top bar shows the account name (not hidden)", () => {
    const all = readFileSync(join(dir, "styles.css"), "utf8");
    expect(all).not.toMatch(/\.topbar \.account-text\s*\{\s*display:\s*none/);
  });
});
