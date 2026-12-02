import { describe, expect, it } from "vitest";
import { MemoryRegistry, MemoryStorage, openVolume } from "fil-folders";
import { DriveApp } from "../src/drive-app.js";
import { addressAfterResolve, isUsableAccountAddress, shouldPeekOnResume } from "../src/boot-owner.js";
import { resumeOnboarding } from "../src/onboarding-controller.js";
import type { OnboardingIO } from "../src/onboarding-io.js";
import type { WalletPanel } from "../src/onboarding-logic.js";
import type { Session } from "../src/session.js";

const PAYER = "0x5ebD1127c77C72CcE8FAE64A06d83037BfdF1A4b";

describe("boot owner restore", () => {
  it("rejects the dummy passkey address and keeps a resolved payer if connect clears payer", () => {
    expect(isUsableAccountAddress(`0x${"0".repeat(40)}`)).toBe(false);
    expect(isUsableAccountAddress(PAYER)).toBe(true);
    expect(isUsableAccountAddress(undefined)).toBe(false);
    expect(addressAfterResolve(PAYER, null, null)).toBe(PAYER);
    expect(addressAfterResolve(null, null, `0x${"0".repeat(40)}`)).toBeUndefined();
  });

  it("does not public-peek a private folder that is ready to open", () => {
    expect(shouldPeekOnResume({ encrypt: false, canEnter: true, selectedVisibility: "private" })).toBe(false);
    expect(shouldPeekOnResume({ encrypt: false, canEnter: false, selectedVisibility: "public" })).toBe(true);
    expect(shouldPeekOnResume({ encrypt: true, canEnter: false, selectedVisibility: "public" })).toBe(false);
  });
});

function panel(visibility: "private" | "public"): WalletPanel {
  return {
    address: PAYER,
    fil: "0",
    usdfc: "0",
    deposit: "0.5",
    availableFunds: "0",
    lockupRate: "0",
    paymentsReady: true,
    sessionReady: true,
    sessionExpiry: "soon",
    datasets: [{ id: "58691", provider: "p", providerId: "1", pieceCount: "0", size: "—", created: "—", visibility }],
    selectedDatasetId: "58691",
    createPrimary: false,
    autoPicked: true,
    legacyRegistry: false,
    signatures: 0,
    connectPrompts: 0,
  };
}

describe("resumeOnboarding after a reload", () => {
  it("opens a ready private dataset without waiting on a hung public peek", async () => {
    const order: string[] = [];
    let peekStarted = false;
    const volume = await openVolume({
      storage: new MemoryStorage(),
      registry: new MemoryRegistry(PAYER),
      owner: PAYER,
      name: "My Drive",
    });
    const session: Session = {
      volume,
      owner: PAYER,
      chain: "calibration",
      encrypted: true,
      volumeName: "My Drive",
      cas: { takeMerged: () => false },
      datasetId: "58691",
    };
    const io: OnboardingIO = {
      discover: async () => [],
      connect: async () => undefined,
      silent: async () => {
        order.push("silent");
        return true;
      },
      snapshot: async () => {
        order.push("snapshot");
        return panel("private");
      },
      authorize: async () => undefined,
      sessionGate: async () => "ok",
      fixPayments: async () => undefined,
      createDataset: async () => undefined,
      selectDataset: () => undefined,
      enter: async () => {
        order.push("enter");
        return session;
      },
      reopen: async () => session,
      peek: () => {
        peekStarted = true;
        order.push("peek");
        return new Promise(() => undefined);
      },
      disconnect: () => undefined,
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
    const result = await Promise.race([
      resumeOnboarding(app, io),
      new Promise<boolean>((_, reject) => setTimeout(() => reject(new Error("resume hung on peek")), 1_000)),
    ]);
    expect(result).toBe(true);
    expect(peekStarted).toBe(false);
    expect(order[0]).toBe("silent");
    expect(order[1]).toBe("snapshot");
    expect(order).toContain("enter");
    expect(order.indexOf("enter")).toBeGreaterThan(order.indexOf("silent"));
    expect(app.volume).toBe(volume);
  });
});
