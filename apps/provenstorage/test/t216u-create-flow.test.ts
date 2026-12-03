// t216u: landing copy, "Create a new storage folder" -> straight to Checkout, post-Checkout settling (no added latency),
// random wallet names the same in every view, and no ellipsis on names.
// t223u: the post-Checkout folder-name card is gone; the wallet guest name is the only name.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { BROWSER_ID_KEY, WALLET_KEY, guestName, resolveDisplayName } from "provenperson/view";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DriveApp } from "../src/drive-app.js";
import { checkoutPending, markCheckoutPending } from "../src/checkout-pending.js";
import { PASSKEY_EXISTING, PASSKEY_NEW, PASSKEY_RDNS } from "../src/live-onboarding.js";
import { createMockOnboarding } from "../src/mock-onboarding.js";
import { prepareOnboarding } from "../src/onboarding-controller.js";
import type { OnboardingIO } from "../src/onboarding-io.js";
import { openMockSession } from "../src/session.js";
import { SPONSORED_DEPOSIT_NOTE, SPONSORED_FIRST_PURCHASE_NOTE } from "../src/sponsored.js";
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
      expect(box.querySelector("[data-testid=create-setup-fee]")!.textContent).toBe(SPONSORED_FIRST_PURCHASE_NOTE);
      const make = box.querySelector<HTMLButtonElement>("[data-testid=passkey-new]")!;
      expect([make.name, make.value, make.type]).toEqual(["wallet", PASSKEY_NEW, "submit"]);
      expect(make.textContent).toBe("Create a new storage folder");
      // No folder-name field on the landing page (the wallet guest name is the account name).
      expect(root.querySelector("[data-testid=volume-name]")).toBeNull();
      expect(root.querySelector("[data-testid=folder-name-input]")).toBeNull();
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

describe("t216u settling after Checkout", () => {
  beforeEach(() => vi.stubEnv("VITE_SPONSOR_URL", "https://sponsor.example"));
  afterEach(() => { vi.unstubAllEnvs(); localStorage.clear(); document.body.innerHTML = ""; });

  it("replaces the landing while the account settles, then yields to the drive (never blocks it)", () => {
    const settling = mount(renderApp(model({ wallets: passkeyChoices, settling: true, loadStep: "Applying your payment…" })));
    expect(settling.querySelector("[data-testid=connect]")).toBeNull();
    expect(settling.querySelector("[data-testid=folder-name-input]")).toBeNull();
    expect(settling.querySelector("[data-testid=folder-name-save]")).toBeNull();
    expect(settling.querySelector("[data-testid=settling]")).toBeTruthy();
    expect(settling.querySelector("[data-testid=settling-status]")!.textContent).toContain("Applying your payment…");
    expect(settling.querySelector("h1")!.textContent).toBe("Payment received");
    // Panel ready (still opening): same card. A setup problem shows the setup shell instead.
    expect(mount(renderApp(model({ panel: readyPanel(), settling: true }))).querySelector("[data-testid=settling]")).toBeTruthy();
    const stuck = mount(renderApp(model({ panel: { ...(readyPanel() as object), paymentsReady: false } as never, settling: true })));
    expect(stuck.querySelector("[data-testid=settling]")).toBeNull();
    expect(stuck.querySelector("[data-testid=fix-payments]")).toBeTruthy();
    // Drive connected: the drive shows at once; no naming banner.
    const drive = mount(renderApp(model({ connected: true, owner: "0x00000000000000000000000000000000000000aa", settling: true })));
    expect(drive.querySelector("[data-testid=settling]")).toBeNull();
    expect(drive.querySelector("[data-testid=naming]")).toBeNull();
    expect(drive.querySelector("[data-testid=account]")).toBeTruthy();
    expect(drive.querySelector("[data-testid=breadcrumb]")!.textContent).toBe("My Folders");
    expect(drive.querySelector("[data-testid=nav-drive]")!.textContent).toContain("My Folders");
    expect(drive.querySelector("[data-testid=folder-rename]")).toBeNull();
  });

  it("attaching the drive clears the settling flag and leaves the registry key alone", async () => {
    markCheckoutPending("calibration");
    const session = await openMockSession();
    const app = new DriveApp({ volume: null, owner: "", chain: "calibration", encrypted: false, volumeName: "My Drive", cas: { takeMerged: () => false }, felarumiUrl: "x", felanumioUrl: "y" });
    app.mount(document.body.appendChild(document.createElement("div")));
    app.settling = true;
    app.attach({ volume: session.volume, owner: session.owner, chain: "calibration", encrypted: false, volumeName: session.volumeName, cas: session.cas, felarumiUrl: "x", felanumioUrl: "y" });
    await app.settled;
    expect(app.settling).toBe(false);
    expect(checkoutPending("calibration")).toBe(false);
    expect(app.volumeName).toBe(session.volumeName);
    expect(document.querySelector("[data-testid=settling]")).toBeNull();
    expect(document.querySelector("[data-testid=folder-name-input]")).toBeNull();
    expect(document.querySelector("[data-testid=breadcrumb]")!.textContent).toBe("My Folders");
    expect(document.querySelector("[data-testid=account-label]")!.textContent).toBeTruthy();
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

  it("passkey then Checkout with no setup screen in between; the settling return is armed", async () => {
    const { app, calls } = await setup({});
    app.walletRdns = PASSKEY_NEW;
    await app.onConnect!({ chain: "calibration", volumeName: "My Drive", encrypt: false, create: true });
    expect(calls.slice(0, 2)).toEqual(["connect", "fixPayments"]);
    expect(app.panel).toBeNull(); // no "Buy storage credits" screen was shown
    expect(app.connectStatus).toBe("Taking you to checkout…");
    expect(checkoutPending("calibration")).toBe(true);
  });

  it("a failed Checkout start shows the error on the landing and disarms settling", async () => {
    const { app } = await setup({ fixPayments: async () => { throw new Error("sponsor down"); } });
    app.walletRdns = PASSKEY_NEW;
    await expect(app.onConnect!({ chain: "calibration", volumeName: "My Drive", encrypt: false, create: true })).rejects.toThrow("sponsor down");
    expect(checkoutPending("calibration")).toBe(false);
  });

  it("sign-in (not create) never starts Checkout by itself", async () => {
    const { app, calls } = await setup({});
    app.walletRdns = PASSKEY_EXISTING;
    await app.onConnect!({ chain: "calibration", volumeName: "My Drive", encrypt: false });
    expect(calls).not.toContain("fixPayments");
    expect(checkoutPending("calibration")).toBe(false);
  });

  it("returning from Checkout arms the settling card; a cancel disarms it; a top-up return does not show it", () => {
    markCheckoutPending("calibration");
    const mk = () => new DriveApp({ volume: null, owner: "", chain: "calibration", encrypted: false, volumeName: "My Drive", cas: { takeMerged: () => false }, felarumiUrl: "x", felanumioUrl: "y" });
    history.replaceState(null, "", "/?checkout=success&session_id=cs_test_1");
    expect(mk().settling).toBe(true);
    history.replaceState(null, "", "/?checkout=cancel");
    expect(mk().settling).toBe(false);
    expect(checkoutPending("calibration")).toBe(false);
    history.replaceState(null, "", "/?checkout=success&session_id=cs_test_2");
    expect(mk().settling).toBe(false);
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

  it("menu, drive header, ProvenPen/ProvenGrid and the share page all show one guest name", () => {
    localStorage.setItem(BROWSER_ID_KEY, "a1b2c3d4e5f60718293a4b5c");
    localStorage.setItem(WALLET_KEY, OWNER); // what the drive writes when it opens (rememberSelf)
    const want = guestName(OWNER);
    const entry = { path: "/a.txt", name: "a.txt", type: "file", size: 3, mtime: 0, cid: "" };
    const html = renderApp(model({ connected: true, owner: OWNER, accountMenu: true, entries: [entry] as never, panel: readyPanel(OWNER) }));
    const root = mount(html);
    expect(root.querySelector("[data-testid=account-label]")!.textContent).toBe(want);
    expect(root.querySelector("[data-testid=identity-name]")!.textContent).toBe(want);
    expect(root.querySelector(".cell.owner")).toBeNull();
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
