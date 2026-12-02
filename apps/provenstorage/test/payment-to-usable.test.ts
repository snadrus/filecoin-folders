// Guards the Stripe-payment-to-drive-usable path. Failures must say PAYMENT-TO-USABLE LATENCY.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { canEnter } from "../src/onboarding-logic.js";
import { renderApp, type ViewModel } from "../src/view.js";
import { creditLooksReady, creditHandoverConfirmed, waitForCredit } from "@provenstorage/sponsored-client";
import { resumeOnboarding } from "../src/onboarding-controller.js";
import { DriveApp } from "../src/drive-app.js";

const LATENCY = "PAYMENT-TO-USABLE LATENCY";
const ACCOUNT = "0x00000000000000000000000000000000000000aa" as const;

function failLatency(detail: string): never {
  throw new Error(`${LATENCY}: ${detail}`);
}

describe("payment-to-usable budget (mocked chain)", () => {
  beforeEach(() => vi.stubEnv("VITE_SPONSOR_URL", "https://sponsor.example"));
  afterEach(() => vi.unstubAllEnvs());

  it("never treats bind as unusable just because assign inclusion is 60s away", () => {
    const inclusionAt = 60_000;
    let now = 0;
    const status = (t: number) => ({
      status: "done" as const,
      account: ACCOUNT,
      finality: t >= inclusionAt ? "included" : "sent",
    });
    const panel = { paymentsReady: true, sessionReady: false, selectedDatasetId: "59223", legacyRegistry: false };
    const bound = status(0);
    if (!creditLooksReady(bound)) failLatency("creditLooksReady waited for inclusion/finality instead of the bound spare");
    if (creditHandoverConfirmed(bound)) failLatency("creditHandoverConfirmed is for writes, not drive-open; bind is finality=sent");
    if (!canEnter(panel)) failLatency("canEnter blocked the drive until sessionReady / SKR login");
    if (now >= inclusionAt) failLatency(`drive usable only after mocked inclusion (${now}ms)`);
    expect(now).toBeLessThan(3_000);
  });

  it("waitForCredit returns when the spare is bound, without waiting for finality included", async () => {
    let polls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        polls += 1;
        return {
          ok: true,
          status: 200,
          json: async () => ({ status: "done", account: ACCOUNT, finality: "sent", path: "pool" }),
        };
      }),
    );
    const t0 = Date.now();
    const status = await waitForCredit("cs_test_budget", { timeoutMs: 5_000, intervalMs: 10, chain: "calibration" });
    const elapsed = Date.now() - t0;
    if (!creditLooksReady(status)) failLatency("waitForCredit did not treat a bound credit as ready");
    if (status.finality === "included") failLatency("waitForCredit waited until finality included");
    if (elapsed >= 3_000) failLatency(`waitForCredit took ${elapsed}ms of simulated/real time; budget is under 3s`);
    expect(polls).toBeGreaterThan(0);
    expect(elapsed).toBeLessThan(3_000);
  });

  it("does not render a blocking wait-setup / Finishing account setup screen after payment", () => {
    const model = {
      connected: false,
      costsOpen: false,
      costs: { depositNote: "", datasetNote: "" },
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
      volumeName: "My Drive",
      encrypt: false,
      encrypted: false,
      owner: ACCOUNT,
      nav: "drive",
      cwdLabel: "",
      crumbs: [],
      query: "",
      entries: [],
      selected: [],
      stars: new Set(),
      storageUsed: 0,
      newMenu: false,
      accountMenu: true,
      context: null,
      dialog: null,
      details: null,
      downloads: { active: null, pending: [], error: null, finished: [] },
      preview: null,
      uploads: [],
      toasts: [],
      walletPrompts: [],
      setupNote: "Registering this browser on Filecoin… You can browse and stage uploads; the first save waits until the key lands.",
      setupStep: { action: "authorize", label: "Authorize session key" },
      dropPath: null,
      dragging: false,
      felarumiUrl: "",
      felanumioUrl: "",
      connectError: "",
      wallets: [],
      walletRdns: "",
      panel: {
        address: ACCOUNT,
        fil: "0",
        usdfc: "0",
        deposit: "4.85",
        availableFunds: "",
        lockupRate: "0",
        paymentsReady: true,
        sessionReady: false,
        // This browser's key registration is in flight (authorize running in the background).
        sessionPending: true,
        sessionExpiry: "",
        datasets: [{ id: "59223", label: "Private dataset", visibility: "private" }],
        selectedDatasetId: "59223",
        createPrimary: false,
        legacyRegistry: false,
        signatures: 0,
        connectPrompts: 0,
      },
      setupError: "",
      stagedCount: 0,
    } as unknown as ViewModel;
    const root = document.createElement("div");
    root.innerHTML = renderApp(model);
    const html = root.innerHTML;
    if (html.includes("data-testid=\"setup-wait\"") || /Finishing account setup/.test(html) || html.includes("wait-setup")) {
      failLatency("view still holds a blocking wait-setup / Finishing account setup screen after payment");
    }
    // Ready sponsored shell: no setup modal; the drive frame is shown immediately.
    expect(root.querySelector("[data-testid=setup]")).toBeNull();
    expect(root.querySelector("[data-testid=drive-pending], [data-testid=browser]")).toBeTruthy();

    const open = document.createElement("div");
    open.innerHTML = renderApp({ ...model, connected: true, loadState: "ready", entries: [] } as never);
    if (open.innerHTML.includes("data-testid=\"setup-wait\"") || /Finishing account setup/.test(open.innerHTML)) {
      failLatency("account menu still uses a blocking Finishing account setup spinner after payment");
    }
    expect(open.querySelector("[data-testid=session-progress]")?.textContent).toMatch(/Registering this browser/);
  
    // Paid, but no key in this browser and nothing registering (new device / cleared data): offer Authorize,
    // never a "Registering…" line that hides the only way forward.
    const stuck = document.createElement("div");
    stuck.innerHTML = renderApp({ ...model, connected: true, loadState: "ready", entries: [], panel: { ...(model.panel as object), sessionPending: false } } as never);
    expect(stuck.querySelector("[data-testid=session-progress]")).toBeNull();
    expect(stuck.querySelector("[data-testid=authorize-session]")).toBeTruthy();
  });

  it("resumeOnboarding opens the sponsored drive when payments and dataset are ready even if the session key is not on chain yet", async () => {
    const io = {
      silent: async () => ACCOUNT,
      snapshot: async () => ({
        address: ACCOUNT,
        fil: "0",
        usdfc: "0",
        deposit: "5",
        availableFunds: "5",
        lockupRate: "0",
        paymentsReady: true,
        sessionReady: false,
        sessionExpiry: "",
        datasets: [{ id: "1", label: "ds", visibility: "private" }],
        selectedDatasetId: "1",
        createPrimary: false,
        legacyRegistry: false,
        signatures: 0,
        connectPrompts: 0,
      }),
      discover: async () => [],
      connect: async () => {},
      authorize: async () => {
        failLatency("resumeOnboarding awaited authorize / SKR login before opening the drive");
      },
      selectDataset: () => {},
      enter: async () => ({
        volume: { configure() {}, tx: async () => ({}) },
        owner: ACCOUNT,
        chain: "calibration" as const,
        encrypted: false,
        volumeName: "My Drive",
        cas: { takeMerged: () => false },
        datasetId: "1",
        removalAdapters: {},
      }),
      peek: async () => null,
    };
    const app = new DriveApp({
      volume: null,
      owner: "",
      chain: "calibration",
      encrypted: false,
      volumeName: "My Drive",
      cas: { takeMerged: () => false },
      felarumiUrl: "https://felarumi.example",
      felanumioUrl: "https://felanumio.example",
    });
    const opened = await resumeOnboarding(app, io as never);
    if (!opened || !app.volume) failLatency("resumeOnboarding refused to open the drive until sessionReady");
    expect(opened).toBe(true);
  });
});

describe("Buy credits still shows before payment", () => {
  beforeEach(() => vi.stubEnv("VITE_SPONSOR_URL", "https://sponsor.example"));
  afterEach(() => vi.unstubAllEnvs());

  it("does not replace Buy storage credits with a wait-setup spinner", () => {
    const model = {
      connected: false,
      costsOpen: false,
      costs: { depositNote: "minimum $5", datasetNote: "" },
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
      volumeName: "My Drive",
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
      setupStep: { action: "fix-payments", label: "Buy storage credits" },
      dropPath: null,
      dragging: false,
      felarumiUrl: "",
      felanumioUrl: "",
      connectError: "",
      wallets: [],
      walletRdns: "",
      panel: {
        address: ACCOUNT,
        fil: "0",
        usdfc: "0",
        deposit: "0",
        availableFunds: "",
        lockupRate: "0",
        paymentsReady: false,
        sessionReady: false,
        sessionExpiry: "",
        datasets: [],
        selectedDatasetId: "",
        createPrimary: true,
        legacyRegistry: false,
        signatures: 0,
        connectPrompts: 0,
      },
      setupError: "",
      stagedCount: 0,
    } as unknown as ViewModel;
    const root = document.createElement("div");
    root.innerHTML = renderApp(model);
    expect(root.querySelector("[data-testid=fix-payments]")?.textContent).toMatch(/Buy storage credits/);
    expect(root.querySelector("[data-testid=setup-wait]")).toBeNull();
  });
});
