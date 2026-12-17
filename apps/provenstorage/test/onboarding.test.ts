import { MemoryRegistry, folderCommitPermission, namespaceId, volumeKey } from "fil-folders";
import type { Address } from "viem";
import { afterEach, describe, expect, it } from "vitest";
import { DriveApp } from "../src/drive-app.js";
import { createMockOnboarding } from "../src/mock-onboarding.js";
import { datasetVisibilityFor, prepareOnboarding, resumeOnboarding } from "../src/onboarding-controller.js";
import { privateVolumeName } from "../src/private/private-volume.js";
import {
  pickOpenVolumeName,
  storeVolumeName,
  storedVolumeName,
  volumeLabel,
  volumeRegistryNameCandidates,
  volumeStorageName,
} from "../src/session.js";
import { opsStorageKey } from "../src/ops.js";
import {
  SESSION_PERMISSION_ERROR,
  SESSION_NOT_LANDED_ERROR,
  SESSION_RENEW_MARGIN_SEC,
  SESSION_WARN_SEC,
  SIGNATURES,
  chooseDataset,
  provenstoragePermissions,
  isSessionPermissionError,
  paymentsReady,
  saveSession,
  SESSION_ADD_MIN_SEC,
  sessionGateFromExpiries,
  sessionKeyNeedsRefresh,
  sessionUsable,
  waitForSessionLogin,
} from "../src/onboarding-logic.js";

afterEach(() => {
  localStorage.clear();
  document.body.innerHTML = "";
});

/** happy-dom delivers some clicks as microtasks, after `settled` was read. */
async function settle(app: DriveApp): Promise<void> {
  await Promise.resolve();
  await app.settled;
  await app.settled;
}

describe("onboarding choices", () => {
  it("selects the last-used dataset, otherwise the only one", () => {
    expect(chooseDataset([{ id: "a" }, { id: "b" }], "b")).toEqual({ selectedId: "b", auto: true });
    expect(chooseDataset([{ id: "a" }], null)).toEqual({ selectedId: "a", auto: true });
    expect(chooseDataset([{ id: "a" }, { id: "b" }], null)).toEqual({ selectedId: "b", auto: true });
    expect(chooseDataset([{ id: "12" }, { id: "9" }, { id: "provider:3" }], null)).toEqual({ selectedId: "12", auto: true });
    expect(chooseDataset([], "a")).toEqual({ selectedId: null, auto: false });
  });

  it("treats payment as ready only with a deposit and operator approval", () => {
    expect(paymentsReady(0n, true)).toBe(false);
    expect(paymentsReady(1n, false)).toBe(false);
    expect(paymentsReady(1n, true)).toBe(true);
  });

  it("keeps a session key only while the stored expiry has slack", () => {
    const session = {
      v: 1 as const,
      chainId: 314159,
      root: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8" as const,
      privateKey: "0x11" as const,
      sessionAddress: "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC" as const,
      expiry: "1000",
    };
    expect(sessionUsable(session, 900n)).toBe(true);
    expect(sessionUsable(session, 950n)).toBe(false);
    expect(provenstoragePermissions()).toHaveLength(5);
    expect(provenstoragePermissions()).toContain(folderCommitPermission());
    expect(SIGNATURES.firstTimePaymentsReady).toBe(1);
    expect(SIGNATURES.firstTimePaymentsMissing).toBe(3);
    expect(SIGNATURES.returning).toBe(0);
  });

  it("requires every permission to clear the margin, and warns inside a day", () => {
    const now = 1_000_000n;
    const ok = now + BigInt(SESSION_WARN_SEC) + 10n;
    const soon = now + 12n * 60n * 60n;
    const margin = now + BigInt(SESSION_RENEW_MARGIN_SEC);
    expect(sessionGateFromExpiries([ok, ok, ok, ok, ok], now)).toBe("ok");
    expect(sessionGateFromExpiries([ok, soon, ok, ok, ok], now)).toBe("soon");
    expect(sessionGateFromExpiries([ok, ok, ok, margin, ok], now)).toBe("expired");
    expect(sessionGateFromExpiries([ok, 0n, ok, ok, ok], now)).toBe("expired");
    expect(sessionGateFromExpiries([], now)).toBe("expired");
    // Refresh only a key that is registered but about to expire; a key not registered yet is waited for, not refreshed.
    expect(sessionKeyNeedsRefresh([margin, margin, margin, margin, margin], now)).toBe(true);
    // Curio contract (t252u): less than 2 h of key life refreshes before an add, 2 h and more does not.
    const twoHours = BigInt(SESSION_ADD_MIN_SEC);
    expect(SESSION_ADD_MIN_SEC).toBe(7200);
    expect(sessionKeyNeedsRefresh([now + 3600n, ok, ok, ok, ok], now)).toBe(true);
    expect(sessionKeyNeedsRefresh([now + twoHours, ok, ok, ok, ok], now)).toBe(true);
    expect(sessionKeyNeedsRefresh([now + twoHours + 1n, now + twoHours + 1n, now + twoHours + 1n, now + twoHours + 1n, now + twoHours + 1n], now)).toBe(false);
    expect(sessionGateFromExpiries([now + 3600n, ok, ok, ok, ok], now)).toBe("soon"); // drive still opens; only an add refreshes first
    expect(sessionKeyNeedsRefresh([ok, ok, ok, ok, ok], now)).toBe(false);
    expect(sessionKeyNeedsRefresh([0n, 0n, 0n, 0n, 0n], now)).toBe(false);
    expect(sessionKeyNeedsRefresh([ok, 0n, ok, ok, ok], now)).toBe(false);
    expect(sessionKeyNeedsRefresh([], now)).toBe(false);
    expect(isSessionPermissionError(new Error(SESSION_PERMISSION_ERROR))).toBe(true);
    expect(isSessionPermissionError(`wrapped: ${SESSION_PERMISSION_ERROR}`)).toBe(true);
    expect(isSessionPermissionError(new Error("dataset was not created"))).toBe(false);
  });
});

describe("mocked wallet and SessionKeyRegistry", () => {
  it("authorizes once, fixes payment, creates a dataset, then resumes with no signature", async () => {
    const root = document.createElement("div");
    document.body.appendChild(root);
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
    const io = createMockOnboarding(new URLSearchParams(""));
    await prepareOnboarding(app, io);
    app.mount(root);
    await app.settled;

    root.querySelector("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await settle(app);
    expect(root.querySelector("[data-testid=setup]")).toBeTruthy();
    // Storage payment is asked for up front, before the session key.
    expect(root.querySelector("[data-testid=fix-payments]")).toBeTruthy();
    expect(root.querySelector("[data-testid=wallet-signatures]")?.textContent).toContain("Wallet signatures 0");

    root.querySelector<HTMLButtonElement>("[data-testid=fix-payments]")?.click();
    await settle(app);
    // Lazy session key: payment takes 2 signatures; creating the dataset (the first write) authorizes the key.
    expect(root.querySelector("[data-testid=wallet-signatures]")?.textContent).toContain("Wallet signatures 2");

    root.querySelector<HTMLButtonElement>("[data-testid=create-dataset]")?.click();
    await settle(app);
    expect(root.querySelector("[data-testid=nav-drive]")).toBeTruthy();
    expect(root.querySelector("[data-testid=wallet-signatures]")?.textContent).toBe("3");

    const again = document.createElement("div");
    document.body.appendChild(again);
    const resumed = new DriveApp({
      volume: null,
      owner: "",
      chain: "calibration",
      encrypted: false,
      volumeName: "My Drive",
      cas: { takeMerged: () => false },
      felarumiUrl: "https://felarumi.example",
      felanumioUrl: "https://felanumio.example",
    });
    const next = createMockOnboarding(new URLSearchParams(""));
    await prepareOnboarding(resumed, next);
    expect(await resumeOnboarding(resumed, next)).toBe(true);
    resumed.mount(again);
    await resumed.settled;
    expect(again.querySelector("[data-testid=nav-drive]")).toBeTruthy();
    expect(again.querySelector("[data-testid=wallet-signatures]")?.textContent).toBe("0");
  });

  it("does not resume an expired session key", async () => {
    saveSession({
      v: 1,
      chainId: 314159,
      root: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
      privateKey: "0x11",
      sessionAddress: "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC",
      expiry: "1",
    });
    localStorage.setItem("fifolders:wallet-permitted", "1");
    localStorage.setItem("fifolders:mock-registry", JSON.stringify({}));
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
    const io = createMockOnboarding(new URLSearchParams("pay=ready&datasets=1"));
    await prepareOnboarding(app, io);
    expect(await resumeOnboarding(app, io)).toBe(false);
    expect(app.volume).toBeNull();
  });

  it("opens after reload when the on-chain session gate looks expired (r5p)", async () => {
    // A usable local session + payments/dataset, but ensureSession reports expired
    // the way a reload does when confirmedLogins is gone and the RPC still reads 0.
    // openDrive must enter anyway, not await Reconnect forever.
    const io = createMockOnboarding(new URLSearchParams("pay=ready&datasets=1&wallet-permitted=1"));
    await io.connect({ rdns: "mock.wallet", chain: "calibration" });
    await io.authorize("calibration");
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
    app.onEnsureSession = async () => "expired";
    const opened = resumeOnboarding(app, io);
    const hung = new Promise<never>((_, reject) => {
      setTimeout(() => reject(new Error("hung waiting for reconnect")), 2000);
    });
    expect(await Promise.race([opened, hung])).toBe(true);
    expect(app.volume).toBeTruthy();
  });
});

describe("lazy session key (Andy decision 1-3)", () => {
  it("Connect asks for no session key; the first upload authorizes it, shows progress, then saves", async () => {
    const root = document.createElement("div");
    document.body.appendChild(root);
    const app = new DriveApp({
      volume: null, owner: "", chain: "calibration", encrypted: false, volumeName: "My Drive",
      cas: { takeMerged: () => false }, felarumiUrl: "https://felarumi.example", felanumioUrl: "https://felanumio.example",
    });
    const io = createMockOnboarding(new URLSearchParams("pay=ready&datasets=1&authdelay=150"));
    await prepareOnboarding(app, io);
    app.mount(root);
    await app.settled;
    root.querySelector("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await settle(app);
    expect(root.querySelector("[data-testid=nav-drive]")).toBeTruthy();
    expect(root.querySelector("[data-testid=wallet-signatures]")?.textContent).toBe("0");
    const pending = app.uploadFiles([new File(["hi"], "lazy.txt", { type: "text/plain" })]);
    await until(() => root.querySelector("[data-testid=setup-note]")?.textContent?.includes("Setting up your wallet session") === true);
    await until(() => root.querySelector("[data-testid=upload-title]")?.textContent?.includes("waiting for wallet setup") === true);
    await pending;
    await until(() => root.querySelector("[data-testid=wallet-signatures]")?.textContent === "1");
    await settle(app);
    expect((await app.volume!.ls("/")).some((e) => e.name === "lazy.txt")).toBe(true);
    expect(root.querySelector("[data-testid=upload-title]")?.textContent).toContain("complete");
  });

  it("Disconnect session and refund forgets the key; the next save authorizes again", async () => {
    const { app, root } = await openMockDrive();
    if (!root.querySelector("[data-testid=account-menu]")) root.querySelector<HTMLElement>("[data-action=account]")?.click();
    if (!root.querySelector("[data-testid=tools-menu]")) root.querySelector<HTMLElement>("[data-testid=tools-toggle]")?.click();
    expect(root.querySelector("[data-testid=refund-session]")).toBeTruthy();
    root.querySelector<HTMLElement>("[data-testid=refund-session]")?.click();
    await settle(app);
    expect(root.textContent).toContain("refunded to your wallet");
    if (!root.querySelector("[data-testid=account-menu]")) root.querySelector<HTMLElement>("[data-action=account]")?.click();
    expect(root.querySelector("[data-testid=session-status]")?.textContent).toContain("Session key missing");
    await app.uploadFiles([new File(["x"], "after.txt", { type: "text/plain" })]);
    await until(() => root.querySelector("[data-testid=wallet-signatures]")?.textContent === "2");
    await settle(app);
    expect((await app.volume!.ls("/")).some((e) => e.name === "after.txt")).toBe(true);
  });
});

describe("expired session key renews and retries", () => {
  it("keeps the upload queued, renews the same key with one signature, then stores the file", async () => {
    const { app, root } = await openMockDrive();
    const before = readStoredSession();
    setMockExpiry(-60);
    const pending = app.uploadFiles([new File(["hello"], "note.txt", { type: "text/plain" })]);
    await until(() => root.querySelector("[data-testid=session-renew]")?.textContent?.includes("Reconnect wallet session") === true);
    expect(root.querySelector("[data-testid=txlog-toggle] [data-testid=txlog-spinner]")).toBeTruthy();
    expect(root.querySelector(".setup-backdrop")).toBeNull();
    const queued = loadOpsFile();
    expect(queued.some((op) => op.kind === "commit" && op.status === "pending")).toBe(true);
    expect(queued.some((op) => op.status === "error")).toBe(false);
    expect(root.textContent).not.toContain("does not have the required permissions");

    root.querySelector<HTMLButtonElement>("[data-testid=session-renew-button]")?.click();
    await pending;
    await settle(app);

    const names = (await app.volume!.ls("/")).map((entry) => entry.name);
    expect(names).toContain("note.txt");
    expect(root.querySelector("[data-testid=session-renew]")).toBeNull();
    expect(root.querySelector("[data-testid=wallet-signatures]")?.textContent).toBe("2");
    expect(root.textContent).not.toContain("does not have the required permissions");
    const after = readStoredSession();
    expect(after.sessionAddress).toBe(before.sessionAddress);
    expect(BigInt(after.expiry)).toBeGreaterThan(BigInt(Math.floor(Date.now() / 1000)) + 6n * 24n * 60n * 60n);
    expect(loadOpsFile().some((op) => op.name === "note.txt" && op.status === "error")).toBe(false);
  });

  it("routes the Synapse permission error into the same renew-and-retry path", async () => {
    const { app, root } = await openMockDrive();
    const volume = app.volume!;
    const original = volume.tx.bind(volume);
    let calls = 0;
    let depth = 0;
    volume.tx = async (fn) => {
      // Staged saves replay into the draft with nested tx calls; count top-level saves only.
      if (depth === 0) calls += 1;
      if (calls === 1 && depth === 0) throw new Error(SESSION_PERMISSION_ERROR);
      depth += 1;
      try {
        return await original(fn);
      } finally {
        depth -= 1;
      }
    };
    const pending = app.uploadFiles([new File(["again"], "retry.txt", { type: "text/plain" })]);
    // The renew banner can paint a tick before the commit is stored. Wait for both.
    await until(() => root.querySelector("[data-testid=session-renew]")?.getAttribute("data-prompt") === "expired"
      && loadOpsFile().some((op) => op.kind === "commit" && op.status === "pending"));
    expect(loadOpsFile().some((op) => op.kind === "commit" && op.status === "pending")).toBe(true);
    expect(root.textContent).not.toContain("does not have the required permissions");
    root.querySelector<HTMLButtonElement>("[data-testid=session-renew-button]")?.click();
    await pending;
    await settle(app);
    expect(calls).toBe(2);
    expect((await app.volume!.ls("/")).map((entry) => entry.name)).toContain("retry.txt");
    expect(root.querySelector("[data-testid=wallet-signatures]")?.textContent).toBe("2");
    expect(root.textContent).not.toContain("does not have the required permissions");
  });

  it("prompts when the key expires within a day and still completes the upload", async () => {
    const { app, root } = await openMockDrive();
    setMockExpiry(12 * 60 * 60);
    const pending = app.uploadFiles([new File(["soon"], "soon.txt", { type: "text/plain" })]);
    await pending;
    await settle(app);
    expect(root.querySelector("[data-testid=txlog-spinner]")).toBeTruthy();
    root.querySelector<HTMLButtonElement>("[data-testid=txlog-toggle]")!.click();
    const banner = root.querySelector("[data-testid=session-renew]");
    expect(banner?.getAttribute("data-prompt")).toBe("soon");
    expect(banner?.textContent).toContain("Reconnect wallet session");
    expect(banner?.textContent).toContain("ends soon");
    expect((await app.volume!.ls("/")).map((entry) => entry.name)).toContain("soon.txt");
    expect(root.querySelector("[data-testid=wallet-signatures]")?.textContent).toBe("1");
  });
});

async function openMockDrive(): Promise<{ app: DriveApp; root: HTMLElement }> {
  const root = document.createElement("div");
  document.body.appendChild(root);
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
  const io = createMockOnboarding(new URLSearchParams("pay=ready&datasets=1"));
  await prepareOnboarding(app, io);
  app.mount(root);
  await app.settled;
  root.querySelector("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  await settle(app);
  expect(root.querySelector("[data-testid=nav-drive]")).toBeTruthy();
  // Lazy session key: Connect asks for nothing; the key is authorized at the first save (or here, by hand).
  expect(root.querySelector("[data-testid=wallet-signatures]")?.textContent).toBe("0");
  root.querySelector<HTMLElement>("[data-action=account]")?.click();
  root.querySelector<HTMLElement>("[data-testid=authorize-session]")?.click();
  await settle(app);
  expect(root.querySelector("[data-testid=wallet-signatures]")?.textContent).toBe("1");
  return { app, root };
}

function readStoredSession(): { sessionAddress: string; expiry: string; privateKey: string } {
  const key = Object.keys(localStorage).find((item) => item.startsWith("fifolders:session:"));
  if (!key) throw new Error("missing session");
  return JSON.parse(localStorage.getItem(key) ?? "{}") as { sessionAddress: string; expiry: string; privateKey: string };
}

function setMockExpiry(secondsFromNow: number): void {
  const session = readStoredSession();
  const expiry = (Math.floor(Date.now() / 1000) + secondsFromNow).toString();
  const key = Object.keys(localStorage).find((item) => item.startsWith("fifolders:session:"));
  if (!key) throw new Error("missing session");
  localStorage.setItem(key, JSON.stringify({ ...session, expiry }));
  const book = JSON.parse(localStorage.getItem("fifolders:mock-registry") || "{}") as Record<string, string>;
  book[`0x70997970c51812dc3a010c7d01b50e0d17dc79c8:${session.sessionAddress.toLowerCase()}`] = expiry;
  localStorage.setItem("fifolders:mock-registry", JSON.stringify(book));
}

function loadOpsFile(): { kind: string; status: string; name?: string }[] {
  const parsed = JSON.parse(localStorage.getItem(opsStorageKey()) || "{\"ops\":[]}") as { ops?: { kind: string; status: string; name?: string }[] };
  return parsed.ops ?? [];
}

async function until(ready: () => boolean): Promise<void> {
  const started = Date.now();
  while (!ready()) {
    if (Date.now() - started > 2000) throw new Error("timed out waiting for the session banner");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

describe("storage-payment approval check (matches synapse-core isFwssMaxApproved)", () => {
  it("treats a plain approval as missing and a max approval as ready", async () => {
    const { isMaxApproved } = await import("../src/live-onboarding.js");
    const max = 2n ** 256n - 1n;
    expect(isMaxApproved({ isApproved: true, rateAllowance: 10n, lockupAllowance: 10n, maxLockupPeriod: 86400n })).toBe(false);
    expect(isMaxApproved({ isApproved: true, rateAllowance: max, lockupAllowance: max, maxLockupPeriod: 86400n })).toBe(true);
    expect(isMaxApproved({ isApproved: true, rateAllowance: max, lockupAllowance: max, maxLockupPeriod: 100n })).toBe(false);
    expect(isMaxApproved([true, max, max, 0n, 0n, 86400n])).toBe(true);
    expect(isMaxApproved(null)).toBe(false);
  });
});

describe("dataset visibility", () => {
  it("create-dataset defaults to private, public only when chosen", () => {
    expect(datasetVisibilityFor("create-dataset")).toBe("private");
    expect(datasetVisibilityFor("create-dataset", "private")).toBe("private");
    expect(datasetVisibilityFor("create-dataset", "public")).toBe("public");
    expect(datasetVisibilityFor("create-private-dataset")).toBe("private");
  });

  it("first-run Create dataset makes a private data set", async () => {
    const root = document.createElement("div");
    document.body.appendChild(root);
    const app = new DriveApp({
      volume: null, owner: "", chain: "calibration", encrypted: false, volumeName: "My Drive",
      cas: { takeMerged: () => false }, felarumiUrl: "https://felarumi.example", felanumioUrl: "https://felanumio.example",
    });
    const io = createMockOnboarding(new URLSearchParams("pay=ready"));
    await prepareOnboarding(app, io);
    app.mount(root);
    await app.settled;
    root.querySelector("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await settle(app);
    expect(root.querySelector<HTMLInputElement>("[data-testid=visibility-private]")?.checked).toBe(true);
    root.querySelector<HTMLButtonElement>("[data-testid=create-dataset]")?.click();
    await settle(app);
    expect(root.querySelector("[data-testid=nav-drive]")).toBeTruthy();
    root.querySelector<HTMLButtonElement>("[data-testid=account]")?.click();
    await settle(app);
    expect(root.querySelector("[data-testid=dataset-visibility]")?.textContent).toContain("Private");
  });

  it("a passkey without PRF falls back to a public dataset with a notice, not a hard fail", async () => {
    const root = document.createElement("div");
    document.body.appendChild(root);
    const app = new DriveApp({
      volume: null, owner: "", chain: "calibration", encrypted: false, volumeName: "My Drive",
      cas: { takeMerged: () => false }, felarumiUrl: "https://felarumi.example", felanumioUrl: "https://felanumio.example",
    });
    const io = createMockOnboarding(new URLSearchParams("pay=ready&noprf=1"));
    await prepareOnboarding(app, io);
    app.mount(root);
    await app.settled;
    root.querySelector("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await settle(app);
    root.querySelector<HTMLButtonElement>("[data-testid=create-dataset]")?.click();
    await settle(app);
    expect(root.querySelector("[data-testid=nav-drive]")).toBeTruthy();
    const notice = root.querySelector("[data-testid=private-fallback-notice]");
    expect(notice?.textContent).toMatch(/public/i);
    expect(root.querySelector("[data-testid=connect-full-wallet]")).toBeTruthy();
    root.querySelector<HTMLButtonElement>("[data-testid=account]")?.click();
    await settle(app);
    expect(root.querySelector("[data-testid=dataset-visibility]")?.textContent).toMatch(/Public/i);
  });
});


describe("open volume follows the selected dataset", () => {
  it("creating a second dataset opens that dataset, not the previous one", async () => {
    const { app, root } = await openMockDrive();
    expect(root.querySelector("[data-testid=open-dataset]")?.getAttribute("data-dataset-id")).toBe("1");
    expect(app.openDatasetId).toBe("1");
    const openMenu = async () => {
      if (!root.querySelector("[data-testid=account-menu]")) {
        root.querySelector<HTMLElement>("[data-action=account], [data-testid=account]")?.click();
        await settle(app);
      }
      if (!root.querySelector("[data-testid=tools-menu]")) {
        root.querySelector<HTMLElement>("[data-testid=tools-toggle]")?.click();
        await settle(app);
      }
    };
    await openMenu();
    await openMenu();
    expect(root.querySelector("[data-testid=create-dataset]")).toBeTruthy();
    root.querySelector<HTMLButtonElement>("[data-testid=create-dataset]")?.click();
    for (let i = 0; i < 10 && app.openDatasetId !== "2"; i++) await settle(app);
    expect(app.openDatasetId).toBe("2");
    expect(root.querySelector("[data-testid=open-dataset]")?.getAttribute("data-dataset-id")).toBe("2");
  });

  it("picks up an already-created dataset after a dropped create fetch, without another click", async () => {
    const root = document.createElement("div");
    document.body.appendChild(root);
    const app = new DriveApp({
      volume: null, owner: "", chain: "calibration", encrypted: false, volumeName: "My Drive",
      cas: { takeMerged: () => false }, felarumiUrl: "https://felarumi.example", felanumioUrl: "https://felanumio.example",
    });
    const io = createMockOnboarding(new URLSearchParams("pay=ready&datasets=1&createfail=fetch"));
    await prepareOnboarding(app, io);
    app.mount(root);
    await app.settled;
    root.querySelector("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await settle(app);
    expect(root.querySelector("[data-testid=nav-drive]")).toBeTruthy();
    root.querySelector<HTMLElement>("[data-action=account]")?.click();
    root.querySelector<HTMLElement>("[data-testid=authorize-session]")?.click();
    await settle(app);
    expect(root.querySelector("[data-testid=open-dataset]")?.getAttribute("data-dataset-id") ?? app.openDatasetId).toBe("1");
    const openMenu = async () => {
      if (!root.querySelector("[data-testid=account-menu]")) {
        root.querySelector<HTMLElement>("[data-action=account], [data-testid=account]")?.click();
        await settle(app);
      }
      if (!root.querySelector("[data-testid=tools-menu]")) {
        root.querySelector<HTMLElement>("[data-testid=tools-toggle]")?.click();
        await settle(app);
      }
    };
    await openMenu();
    await openMenu();
    root.querySelector<HTMLButtonElement>("[data-testid=create-dataset]")?.click();
    for (let i = 0; i < 10 && app.openDatasetId !== "2"; i++) await settle(app);
    expect(app.openDatasetId).toBe("2");
    expect(root.querySelector("[data-testid=open-dataset]")?.getAttribute("data-dataset-id")).toBe("2");
  });

  it("ignores a stale volume attach after a dataset switch", () => {
    const app = new DriveApp({
      volume: null, owner: "", chain: "calibration", encrypted: false, volumeName: "My Drive",
      cas: { takeMerged: () => false }, felarumiUrl: "https://felarumi.example", felanumioUrl: "https://felanumio.example",
    });
    const started = app.openGeneration;
    app.resetForDataset();
    expect(app.openGeneration).toBe(started + 1);
    const stale = { name: "stale" };
    const fresh = { name: "fresh" };
    app.attach({
      volume: stale as never, owner: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8", chain: "calibration",
      encrypted: false, volumeName: "My Drive", cas: { takeMerged: () => false },
      felarumiUrl: "https://felarumi.example", felanumioUrl: "https://felanumio.example",
      datasetId: "1", openGeneration: started,
    });
    expect(app.volume).toBeNull();
    expect(app.openDatasetId).toBe("");
    app.attach({
      volume: fresh as never, owner: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8", chain: "calibration",
      encrypted: false, volumeName: "My Drive", cas: { takeMerged: () => false },
      felarumiUrl: "https://felarumi.example", felanumioUrl: "https://felanumio.example",
      datasetId: "2", openGeneration: app.openGeneration,
    });
    expect(app.openDatasetId).toBe("2");
    expect(app.volume).toBe(fresh);
  });
});

describe("default volume display name", () => {
  it("shows My Folders for the stored My Drive key and maps it back", () => {
    expect(volumeLabel("My Drive")).toBe("My Folders");
    expect(volumeLabel("Work")).toBe("Work");
    expect(volumeStorageName("My Folders")).toBe("My Drive");
    expect(volumeStorageName("")).toBe("My Drive");
    expect(volumeStorageName("Work")).toBe("Work");
    expect(volumeStorageName("My Folders (private)")).toBe("My Drive");
    expect(volumeStorageName("My Drive (private)")).toBe("My Drive");
    expect(volumeLabel("My Drive (private)")).toBe("My Folders (private)");
    expect(privateVolumeName("My Folders")).toBe("My Drive (private)");
    expect(privateVolumeName("My Folders (private)")).toBe("My Drive (private)");
    expect(privateVolumeName("My Drive")).toBe("My Drive (private)");
    expect(volumeRegistryNameCandidates("My Folders", true)).toEqual(["My Drive (private)", "My Folders (private)"]);
  });

  it("normalizes a leaked display name when reading the stored volume", () => {
    localStorage.setItem("fifolders:volume-name", "My Folders");
    storeVolumeName("My Folders (private)");
    expect(storedVolumeName()).toBe("My Drive");
  });

  it("opens the misnamed My Folders (private) head written by the display-name leak (t163u)", async () => {
    const owner = "0xf4ef141a4c27495fb6f2442d5476e18ba321b5af" as Address;
    const registry = new MemoryRegistry(owner);
    const piece = new Uint8Array(32).fill(7);
    await registry.commit({
      owner,
      ns: namespaceId(),
      key: volumeKey("My Folders (private)"),
      pieceCid: piece,
      prevPieceCid: new Uint8Array(),
    });
    const name = await pickOpenVolumeName({
      registry,
      owner,
      volumeName: "My Drive",
      privateName: "My Drive (private)",
    });
    expect(name).toBe("My Folders (private)");
    const empty = await pickOpenVolumeName({
      registry: new MemoryRegistry(owner),
      owner,
      volumeName: "My Folders",
      privateName: "My Drive (private)",
    });
    expect(empty).toBe("My Drive (private)");
  });

  it("the connect form labels the default volume My Folders", async () => {
    const root = document.createElement("div");
    document.body.appendChild(root);
    const app = new DriveApp({
      volume: null, owner: "", chain: "calibration", encrypted: false, volumeName: "My Drive",
      cas: { takeMerged: () => false }, felarumiUrl: "https://felarumi.example", felanumioUrl: "https://felanumio.example",
    });
    const io = createMockOnboarding(new URLSearchParams(""));
    await prepareOnboarding(app, io);
    app.mount(root);
    await settle(app);
    const input = root.querySelector<HTMLInputElement>("[data-testid=volume-name]");
    expect(input?.value).toBe("My Folders");
    // Re-render must not copy the display label into the storage/registry name (t163u).
    expect(app.volumeName).toBe("My Drive");
  });
});

describe("waitForSessionLogin", () => {
  it("returns once SKR expiries are live", async () => {
    let reads = 0;
    const waits: number[] = [];
    await waitForSessionLogin({
      nowSec: () => 1_700_000_000n,
      timeoutMs: 1_000,
      intervalMs: 1,
      sleep: async () => undefined,
      onWait: (elapsed) => waits.push(elapsed),
      expiries: async () => {
        reads += 1;
        return reads < 3 ? [0n] : [1_800_000_000n, 1_800_000_000n];
      },
    });
    expect(reads).toBe(3);
    expect(waits.length).toBeGreaterThan(0);
  });

  it("throws a terminal error instead of looping when the session never lands", async () => {
    let reads = 0;
    await expect(
      waitForSessionLogin({
        nowSec: () => 1_700_000_000n,
        timeoutMs: 5,
        intervalMs: 1,
        sleep: async () => undefined,
        expiries: async () => {
          reads += 1;
          return [0n];
        },
      }),
    ).rejects.toThrow(SESSION_NOT_LANDED_ERROR);
    expect(reads).toBeGreaterThan(0);
  });
});
