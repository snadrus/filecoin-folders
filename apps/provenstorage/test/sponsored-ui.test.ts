// Gasless UI: passkey-first sign-in, USDFC credit balance, and the card ("Add credits") entry points.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderApp, type ViewModel } from "../src/view.js";
import { DEFAULT_SPONSOR_LIMITS, SPONSORED_DEPOSIT_NOTE, sponsoredPurchaseUsd } from "../src/sponsored.js";
import { PASSKEY_EXISTING, PASSKEY_NEW, PASSKEY_RDNS } from "../src/live-onboarding.js";
import { recoverPasskeyCandidates } from "../src/passkey.js";
import { p256 } from "@noble/curves/p256";
import { hexToBytes, sha256 } from "viem";
import { DEFAULT_PRICING } from "../sponsor/pricing.js";

function model(over: Partial<ViewModel>): ViewModel {
  return {
    connected: false,
    costsOpen: false,
    costs: { depositNote: SPONSORED_DEPOSIT_NOTE, datasetNote: "" },
    chainSteps: [],
    activity: [],
    activityPending: false,
    runway: { headline: "", detail: "", low: false, showAdd: false, datasetLabel: "" },
    loose: [],
    looseSummary: "",
    txlogOpen: false,
    badges: {},
    chain: "calibration",
    mainnetBlocked: false,
    volumeName: "My files",
    encrypt: false,
    encrypted: false,
    owner: "",
    nav: "drive",
    cwdLabel: "",
    crumbs: [],
    query: "",
    entries: [],
    selected: [],
    stars: new Set(),
    storageUsed: 0,
    newMenu: false,
    accountMenu: false,
    context: null,
    dialog: null,
    details: null,
    downloads: { active: null, pending: [], error: null, finished: [] },
    preview: null,
    uploads: [],
    toasts: [],
    walletPrompts: [],
    setupNote: "",
    setupStep: null,
    dropPath: null,
    dragging: false,
    felarumiUrl: "",
    felanumioUrl: "",
    connectError: "",
    wallets: [],
    walletRdns: "",
    panel: null,
    setupError: "",
    stagedCount: 0,
    ...over,
  } as unknown as ViewModel;
}

const panel = (paymentsReady: boolean) => ({
  address: "0x00000000000000000000000000000000000000aa",
  fil: "0",
  usdfc: "0",
  deposit: paymentsReady ? "4.85" : "0",
  availableFunds: "",
  lockupRate: "0",
  paymentsReady,
  sessionReady: false,
  sessionExpiry: "",
  datasets: [],
  selectedDatasetId: "",
  createPrimary: false,
  legacyRegistry: false,
  signatures: 0,
  connectPrompts: 0,
});

function mount(html: string): HTMLElement {
  const root = document.createElement("div");
  root.innerHTML = html;
  return root;
}

describe("gasless UI (sponsor configured)", () => {
  beforeEach(() => vi.stubEnv("VITE_SPONSOR_URL", "https://sponsor.example"));
  afterEach(() => vi.unstubAllEnvs());

  it("landing leads with sign-in; the $5 create box is second; a full wallet stays last and collapsed", () => {
    const choices = [
      { rdns: PASSKEY_NEW, name: "Create a new Folder" },
      { rdns: PASSKEY_EXISTING, name: "Sign in with your passkey" },
      { rdns: "io.metamask", name: "MetaMask" },
    ];
    const root = mount(renderApp(model({ wallets: choices, walletRdns: PASSKEY_EXISTING, volumeName: "My Drive" })));
    expect(root.querySelector(".lede")!.textContent).toMatch(/^Sign in/);
    const signIn = root.querySelector("[data-testid=passkey-signin]")!;
    const create = root.querySelector("[data-testid=create-volume]")!;
    const advanced = root.querySelector<HTMLDetailsElement>("[data-testid=advanced]")!;
    expect(signIn.compareDocumentPosition(create) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(create.compareDocumentPosition(advanced) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const existing = root.querySelector<HTMLButtonElement>("[data-testid=passkey-existing]")!;
    expect(existing.className).toBe("primary");
    expect(existing.textContent).toBe("Sign in to an existing storage folder");
    expect([existing.name, existing.value, existing.type]).toEqual(["wallet", PASSKEY_EXISTING, "submit"]);
    expect(root.querySelector("[data-testid=passkey-continue]")).toBeNull();
    expect(root.querySelector("[data-testid=volume-name]")).toBeNull(); // no folder-name field on the landing page
    const make = root.querySelector<HTMLButtonElement>("[data-testid=passkey-new]")!;
    expect(make.className).toBe("primary");
    expect(make.textContent).toBe("Create a new storage folder");
    expect([make.name, make.value, make.type]).toEqual(["wallet", PASSKEY_NEW, "submit"]);
    expect(signIn.contains(make)).toBe(false);
    expect(advanced.open).toBe(false);
    expect(advanced.querySelector("summary")!.textContent).toBe("Connect full wallet");
    expect([...advanced.querySelectorAll<HTMLOptionElement>("[data-testid=wallet-pick] option")].map((o) => o.value)).toEqual(["io.metamask"]);
    expect(advanced.querySelector("[data-testid=connect-wallet]")?.textContent).toBe("Connect full wallet");
    expect(advanced.querySelector("[data-testid=encrypt]")).toBeTruthy();
  });

  it("a browser that never opened or created a drive sees only Create; sign-in hides behind 'I already have a drive'", () => {
    const choices = [{ rdns: PASSKEY_NEW, name: "" }, { rdns: PASSKEY_EXISTING, name: "" }, { rdns: "io.metamask", name: "MetaMask" }];
    const root = mount(renderApp(model({ wallets: choices, walletRdns: PASSKEY_NEW, knownVisitor: false })));
    const create = root.querySelector("[data-testid=create-volume]")!;
    expect(create.querySelector<HTMLButtonElement>("[data-testid=passkey-new]")!.textContent).toBe("Create a new storage folder");
    const hidden = root.querySelector<HTMLDetailsElement>("[data-testid=have-drive]")!;
    expect(hidden.open).toBe(false);
    expect(hidden.querySelector("[data-testid=have-drive-link]")!.textContent).toBe("I already have a drive");
    // Sign-in (and the wallet option) live only inside the collapsed link, after Create; nothing sign-in-ish is outside it.
    expect(hidden.querySelector("[data-testid=passkey-existing]")).toBeTruthy();
    expect(hidden.querySelector("[data-testid=advanced]")).toBeTruthy();
    expect(hidden.contains(create)).toBe(false);
    expect(create.compareDocumentPosition(hidden) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    for (const button of root.querySelectorAll("button")) if (!hidden.contains(button)) expect(button.dataset.testid).toBe("passkey-new");
    expect(root.querySelector(".lede")!.textContent).not.toMatch(/Sign in/);
    // A connect error re-opens the link so the visitor sees where it came from.
    expect(mount(renderApp(model({ wallets: choices, knownVisitor: false, connectError: "nope" }))).querySelector<HTMLDetailsElement>("[data-testid=have-drive]")!.open).toBe(true);
  });

  it("a browser that has opened a drive (knownVisitor true or unknown) keeps sign-in first and no hidden link", () => {
    const choices = [{ rdns: PASSKEY_NEW, name: "" }, { rdns: PASSKEY_EXISTING, name: "" }];
    for (const knownVisitor of [true, undefined]) {
      const root = mount(renderApp(model({ wallets: choices, walletRdns: PASSKEY_EXISTING, knownVisitor })));
      expect(root.querySelector("[data-testid=have-drive]")).toBeNull();
      expect(root.querySelector(".lede")!.textContent).toMatch(/^Sign in/);
      expect(root.querySelector("[data-testid=passkey-signin]")!.compareDocumentPosition(root.querySelector("[data-testid=create-volume]")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
  });

  it("without passkey support a first-time browser still gets sign-in/wallet (nothing to hide behind)", () => {
    const root = mount(renderApp(model({ wallets: [{ rdns: "io.metamask", name: "MetaMask" }], knownVisitor: false })));
    expect(root.querySelector("[data-testid=have-drive]")).toBeNull();
    expect(root.querySelector("[data-testid=connect-wallet]")).toBeTruthy();
  });

  it("sign-in: a passkey saved on this device is the one-tap default", () => {
    const root = mount(renderApp(model({ wallets: [{ rdns: PASSKEY_RDNS, name: "Continue with your passkey" }, { rdns: PASSKEY_NEW, name: "" }, { rdns: PASSKEY_EXISTING, name: "" }], walletRdns: PASSKEY_RDNS })));
    const buttons = [...root.querySelectorAll<HTMLButtonElement>("[data-testid=passkey-signin] button")];
    expect(buttons.map((b) => b.dataset.testid)).toEqual(["passkey-continue", "passkey-existing"]);
    expect(buttons[0]!.className).toBe("primary");
    expect(buttons[0]!.textContent).toBe("Sign in to an existing storage folder");
    expect(buttons[1]!.className).toBe("");
    expect(buttons[1]!.textContent).toBe("Use a passkey from another device");
    const make = root.querySelector<HTMLButtonElement>("[data-testid=passkey-new]")!;
    expect(make.textContent).toBe("Create a new storage folder");
    expect(make.className).toBe("primary");
    expect(root.querySelector("[data-testid=create-volume]")!.contains(make)).toBe(true);
  });

  it("an empty folder offers one Upload files button (one click for a first upload); other views do not", () => {
    const root = mount(renderApp(model({ connected: true, owner: "0x00000000000000000000000000000000000000aa" })));
    const upload = root.querySelector<HTMLButtonElement>("[data-testid=empty-upload]");
    expect(upload?.dataset.action).toBe("upload-file");
    expect(upload?.textContent).toContain("Upload files");
    for (const nav of ["trash", "starred", "recent", "loose"]) {
      const other = mount(renderApp(model({ connected: true, owner: "0x00000000000000000000000000000000000000aa", nav } as Partial<ViewModel>)));
      expect(other.querySelector("[data-testid=empty-upload]")).toBeNull();
    }
    const searching = mount(renderApp(model({ connected: true, owner: "0x00000000000000000000000000000000000000aa", query: "zzz" })));
    expect(searching.querySelector("[data-testid=empty-upload]")).toBeNull();
  });

  it("an uploading row explains the wait instead of sitting on a bare bar", () => {
    const root = mount(renderApp(model({ connected: true, owner: "0x00000000000000000000000000000000000000aa", uploads: [{ id: "/a.txt", name: "a.txt", progress: 40, status: "uploading" }] })));
    expect(root.querySelector("[data-testid=upload-note]")?.textContent).toContain("about a minute");
  });

  it("no credits yet: 'Buy storage credits' opens checkout, note states the minimums", () => {
    const root = mount(renderApp(model({ panel: panel(false) as never })));
    const buy = root.querySelector<HTMLButtonElement>("[data-testid=fix-payments]")!;
    expect(buy.textContent).toBe("Buy storage credits");
    expect(buy.dataset.action).toBe("fix-payments");
    expect(root.querySelector("[data-testid=credit-balance]")).toBeNull();
    expect(root.textContent).toContain("Top-ups from $5");
    expect(root.textContent).not.toContain("First purchase");
    expect(root.textContent).not.toContain("one-time $1.50");
  });

  it("funded: shows the available USDFC and an 'Add credits' button", () => {
    const root = mount(renderApp(model({ panel: panel(true) as never })));
    expect(root.querySelector("[data-testid=payment-status]")!.textContent).toBe("Storage payment ready");
    expect(root.querySelector("[data-testid=credit-balance]")!.textContent).toBe("Storage credits: 4.85 USDFC available");
    const add = root.querySelector<HTMLButtonElement>("[data-testid=add-credits]")!;
    expect(add.textContent).toBe("Add credits");
    expect(add.dataset.action).toBe("add-funds");
    expect(root.textContent).not.toContain("First purchase");
    expect(root.textContent).not.toContain("one-time $1.50");
  });
});

describe("card amount", () => {
  it("suggests $5, raised to the minimum and capped at $200", () => {
    expect(sponsoredPurchaseUsd(DEFAULT_SPONSOR_LIMITS, true)).toBe(5);
    expect(sponsoredPurchaseUsd(DEFAULT_SPONSOR_LIMITS, false)).toBe(5);
    expect(sponsoredPurchaseUsd({ ...DEFAULT_SPONSOR_LIMITS, suggestedUsd: 20 }, true)).toBe(20); // sponsor's /pricing suggestion
    expect(sponsoredPurchaseUsd(DEFAULT_SPONSOR_LIMITS, true, 2)).toBe(5);
    expect(sponsoredPurchaseUsd(DEFAULT_SPONSOR_LIMITS, false, 1)).toBe(5);
    expect(sponsoredPurchaseUsd(DEFAULT_SPONSOR_LIMITS, false, 500)).toBe(200);
  });
  it("client fallback minimums match the sponsor's", () => {
    expect(DEFAULT_SPONSOR_LIMITS).toEqual({ minFirstUsd: DEFAULT_PRICING.minFirstCents / 100, minTopUpUsd: DEFAULT_PRICING.minTopUpCents / 100, maxUsd: DEFAULT_PRICING.maxCents / 100, suggestedUsd: DEFAULT_PRICING.suggestedCents / 100 });
  });
});

describe("existing passkey on a new device", () => {
  it("recovers the passkey public key from a signature (one of two candidates)", () => {
    const priv = p256.utils.randomPrivateKey();
    const pub = p256.getPublicKey(priv, false);
    const hex = (b: Uint8Array) => `0x${Buffer.from(b).toString("hex")}`;
    const message = hexToBytes(sha256(new TextEncoder().encode("authenticatorData || sha256(clientDataJSON)")));
    const sig = p256.sign(message, priv, { prehash: false, lowS: true });
    const candidates = recoverPasskeyCandidates(message, sig.r, sig.s);
    expect(candidates.length).toBeGreaterThanOrEqual(1);
    expect(candidates).toContainEqual({ x: hex(pub.slice(1, 33)), y: hex(pub.slice(33)) });
  });
});

  it("setup: Private is the default dataset choice; Public is still offered", () => {
    const root = mount(renderApp(model({
      connected: false,
      panel: { ...panel(true), sessionReady: true, createPrimary: true } as never,
    })));
    const priv = root.querySelector<HTMLInputElement>("[data-testid=visibility-private]")!;
    const pub = root.querySelector<HTMLInputElement>("[data-testid=visibility-public]")!;
    expect(priv.checked).toBe(true);
    expect(pub.checked).toBe(false);
    expect(root.querySelector("[data-testid=create-dataset]")?.textContent).toBe("Create dataset");
    expect(root.querySelector("[data-testid=create-private-dataset]")).toBeNull();
  });
