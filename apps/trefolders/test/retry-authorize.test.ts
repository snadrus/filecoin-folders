// t204u Fix 2: paid sponsored account with no session key in this browser (new device / cleared data).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prepareOnboarding } from "../src/onboarding-controller.js";
import { DriveApp } from "../src/drive-app.js";

const ACCOUNT = "0x00000000000000000000000000000000000000aa";

function panel(sessionReady: boolean) {
  return {
    address: ACCOUNT, fil: "0", usdfc: "0", deposit: "5", availableFunds: "5", lockupRate: "0",
    paymentsReady: true, sessionReady, sessionExpiry: "",
    datasets: [{ id: "1", label: "ds", visibility: "private" }], selectedDatasetId: "1",
    createPrimary: false, legacyRegistry: false, signatures: 0, connectPrompts: 0,
  };
}

function fakeIo() {
  let keyStored = false;
  const io = {
    discover: async () => [],
    connect: vi.fn(async () => undefined),
    silent: async () => true,
    snapshot: vi.fn(async () => panel(keyStored)),
    authorize: vi.fn(async () => {
      keyStored = true;
    }),
    selectDataset: () => undefined,
    peek: async () => null,
    enter: vi.fn(async () => {
      if (!keyStored) throw new Error("Authorize the session key first.");
      return {
        volume: { configure() {}, tx: async () => ({}) }, owner: ACCOUNT, chain: "calibration" as const, encrypted: false,
        volumeName: "My Drive", cas: { takeMerged: () => false }, datasetId: "1", removalAdapters: {},
      };
    }),
  };
  return Object.assign(io, { store: () => void (keyStored = true) });
}

function newApp() {
  return new DriveApp({
    volume: null, owner: "", chain: "calibration", encrypted: false, volumeName: "My Drive",
    cas: { takeMerged: () => false }, felarumiUrl: "https://felarumi.example", felanumioUrl: "https://felanumio.example",
  });
}

describe("Retry and the account menu with no local session key", () => {
  beforeEach(() => vi.stubEnv("VITE_SPONSOR_URL", "https://sponsor.example"));
  afterEach(() => vi.unstubAllEnvs());

  it("Retry registers this browser's key, then opens the drive", async () => {
    const io = fakeIo();
    const app = newApp();
    await prepareOnboarding(app, io as never);
    app.showPanel(panel(false) as never);
    await app.onRetryLoad!();
    expect(io.authorize).toHaveBeenCalledTimes(1);
    expect(io.enter).toHaveBeenCalledTimes(1);
    expect(app.volume).toBeTruthy();
  });

  it("Retry with a key already stored only reopens (no new authorize)", async () => {
    const io = fakeIo();
    await io.authorize();
    io.authorize.mockClear();
    const app = newApp();
    await prepareOnboarding(app, io as never);
    app.showPanel(panel(true) as never);
    await app.onRetryLoad!();
    expect(io.authorize).not.toHaveBeenCalled();
    expect(app.volume).toBeTruthy();
  });

  it("Sign in marks the registration pending, then refreshes the menu when the key is stored", async () => {
    const io = fakeIo();
    let finish!: () => void;
    const registered = new Promise<void>((resolve) => (finish = resolve));
    const enter = io.enter.getMockImplementation()!;
    io.authorize.mockImplementation(async () => {
      await registered;
      io.store();
    });
    // Like live enter: the open waits for this browser's in-flight registration.
    io.enter.mockImplementation(async () => {
      await io.authorize.mock.results[0]?.value;
      return enter();
    });
    const app = newApp();
    await prepareOnboarding(app, io as never);
    const connecting = app.onConnect!({ chain: "calibration", volumeName: "My Drive", encrypt: false } as never);
    await vi.waitFor(() => expect(io.authorize).toHaveBeenCalled());
    expect(app.panel?.sessionPending).toBe(true);
    const before = io.snapshot.mock.calls.length;
    finish();
    await connecting;
    await vi.waitFor(() => expect(io.snapshot.mock.calls.length).toBeGreaterThan(before));
    await vi.waitFor(() => expect(app.panel?.sessionReady).toBe(true));
    expect(app.volume).toBeTruthy();
  });
});
