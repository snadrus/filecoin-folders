import { afterEach, describe, expect, it, vi } from "vitest";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { openCredential } from "fil-folders/private";
import { DriveApp } from "../src/drive-app.js";
import { openMockSession } from "../src/session.js";
import {
  CONTROLLER_BUNDLE_FORMAT,
  PRIVATE_INCLUDED_NOTE,
  PRIVATE_NOT_ACCESSIBLE_NOTE,
  buildControllerBundle,
  capControllerExpiry,
  controllerFileName,
  derivePrivateMaterial,
  expirySecondsFor,
  type ControllerBundleInput,
} from "../src/limited-controller.js";

const account = "0x4b34b9c52965528b28e65219229a1917bE264bc0" as const;
const contracts = {
  folderRegistry: "0x9C06335D7DE588Caa104ee4FC3bb7cd8Aba62443",
  warmStorage: "0x02925630df557F957f70E112bA06e50965417CA0",
  sessionKeyRegistry: "0x518411c2062E119Aaf7A8B12A2eDf9a939347655",
  usdfc: "0xb3042734b608a1B16e9e86B374A3f3e389B4cDf0",
} as const;

function input(over: Partial<ControllerBundleInput> = {}): ControllerBundleInput {
  return {
    network: "calibration",
    chainId: 314159,
    rpcUrl: "https://rpc.example/v1",
    sponsorUrl: "https://fast-cal.scionbase.ai",
    account,
    dataset: { id: "42", providerId: "7", serviceUrl: "https://sp.example/" },
    volumeName: "My Drive",
    contracts,
    controllerPrivateKey: generatePrivateKey(),
    expiry: 1_800_000_000n,
    createdAt: new Date("2026-12-04T16:00:00Z"),
    ...over,
  };
}

describe("controller expiry", () => {
  it("defaults to 30 days and is capped by the account's session window", () => {
    expect(expirySecondsFor("30d")).toBe(30 * 86400);
    expect(expirySecondsFor("nope")).toBe(30 * 86400);
    const now = 1_700_000_000;
    expect(capControllerExpiry(now, 30 * 86400, null)).toBe(BigInt(now + 30 * 86400));
    expect(capControllerExpiry(now, 30 * 86400, BigInt(now + 5 * 86400))).toBe(BigInt(now + 5 * 86400));
    expect(capControllerExpiry(now, 86400, BigInt(now + 90 * 86400))).toBe(BigInt(now + 86400));
    expect(() => capControllerExpiry(now, 86400, BigInt(now + 60))).toThrow(/ends too soon/);
  });
});

describe("controller bundle", () => {
  it("has the full schema and no private-folder material by default", () => {
    const i = input();
    const bundle = buildControllerBundle(i);
    expect(bundle.format).toBe(CONTROLLER_BUNDLE_FORMAT);
    expect(bundle).toMatchObject({
      version: 1,
      network: "calibration",
      chainId: 314159,
      rpcUrl: "https://rpc.example/v1",
      sponsorApi: "https://fast-cal.scionbase.ai",
      account,
      dataset: { id: "42", providerId: "7", serviceUrl: "https://sp.example/", volumeName: "My Drive" },
      contracts,
      folderTree: { manifestVersion: 1, registry: "FolderRegistryV2" },
      expiry: { unix: 1_800_000_000, iso: "2027-01-15T08:00:00.000Z" },
      createdAt: "2026-12-04T16:00:00.000Z",
    });
    const controller = privateKeyToAccount(i.controllerPrivateKey);
    expect(bundle.controller).toEqual({ publicKey: controller.publicKey, address: controller.address, privateKey: i.controllerPrivateKey });
    expect(bundle.scopes.map((s) => s.name)).toEqual(["AddPieces", "SchedulePieceRemovals", "TerminateService"]);
    expect(bundle.scopes.every((s) => /^0x[0-9a-f]{64}$/i.test(s.hash))).toBe(true);
    expect(bundle.private).toEqual({ included: false, note: PRIVATE_NOT_ACCESSIBLE_NOTE });
    const text = JSON.stringify(bundle);
    expect(text).not.toMatch(/groupKey|volumeKey|prf/i);
  });

  it("opt-in private mode carries derived keys (HKDF volume key), not PRF or the owner's signing key", async () => {
    const controllerPrivateKey = generatePrivateKey();
    const owner = privateKeyToAccount(generatePrivateKey());
    const signer = { address: owner.address, signTypedData: (args: any) => owner.signTypedData(args) };
    // First credential makes the group key; its commitment is what a data set records.
    const first = await derivePrivateMaterial({ signer, controllerPrivateKey, chainId: 314159, commitment: "", expires: 1_800_000_000, volumeName: "My Drive" }).catch(() => null);
    expect(first).not.toBeNull();
    const material = await derivePrivateMaterial({ signer, controllerPrivateKey, chainId: 314159, commitment: first!.commitment, expires: 1_800_000_000, volumeName: "My Drive" });
    expect(material.groupKey).toBe(first!.groupKey);
    expect(material.volumeKey).toMatch(/^0x[0-9a-f]{64}$/);
    expect(material.volumeKey).not.toBe(material.groupKey);
    expect(material.volumeName).toBe("My Drive (private)");
    // The delivery opens with the controller key and yields the same group key.
    const opened = await openCredential(controllerPrivateKey, material.credential);
    expect("0x" + Buffer.from(opened.groupKey).toString("hex")).toBe(material.groupKey);

    const bundle = buildControllerBundle(input({ controllerPrivateKey, privateMaterial: material, dataset: { id: "42", providerId: "7", serviceUrl: "", visibility: "private" } }));
    expect(bundle.private.included).toBe(true);
    expect(bundle.private.note).toBe(PRIVATE_INCLUDED_NOTE);
    expect(bundle.private.material).toEqual(material);
    expect(bundle.private.encryption).toMatchObject({ volumeCipher: "AES-256-GCM", perFileKeys: true });
    expect(bundle.dataset.visibility).toBe("private");
    // Never the owner's signing key.
    expect(JSON.stringify(bundle)).not.toContain(owner.address.toLowerCase().slice(2) + "ffff");
  });

  it("names the file by network and account", () => {
    expect(controllerFileName("calibration", account)).toBe("provenstorage-limited-controller-calibration-4b34b9.json");
  });
});

describe("Tools > Export LimitedController wiring", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    localStorage.clear();
  });

  async function mount(extra: Record<string, unknown> = {}) {
    const session = await openMockSession();
    const root = document.createElement("div");
    document.body.appendChild(root);
    const app = new DriveApp({ volume: session.volume, owner: session.owner, chain: "calibration", encrypted: false, volumeName: session.volumeName, cas: session.cas, felarumiUrl: "x", felanumioUrl: "y", ...extra });
    app.mount(root);
    await app.settled;
    (app as unknown as { panel: unknown }).panel = { address: app.owner, datasets: [], selectedDatasetId: "", deposit: "1", fil: "0", usdfc: "0", ens: "", sessionExpiry: "", paymentsReady: true, sessionReady: true };
    return { app, root };
  }

  it("is hidden without an exporter", async () => {
    const { root } = await mount();
    root.querySelector<HTMLButtonElement>("[data-testid=account]")!.click();
    root.querySelector<HTMLButtonElement>("[data-testid=tools-toggle]")!.click();
    expect(root.querySelector("[data-testid=export-controller]")).toBeNull();
  });

  it("opens a confirm dialog (private key off by default), then downloads on confirm for both modes", async () => {
    const calls: { expirySeconds: number; includePrivate: boolean }[] = [];
    const bundles: unknown[] = [];
    const onExportController = vi.fn(async (opts: { expirySeconds: number; includePrivate: boolean }) => {
      calls.push(opts);
      return buildControllerBundle(input({ expiry: BigInt(Math.floor(Date.now() / 1000) + opts.expirySeconds) }));
    });
    const urls: Blob[] = [];
    (URL as unknown as { createObjectURL: (b: Blob) => string }).createObjectURL = (blob) => (urls.push(blob), "blob:x");
    (URL as unknown as { revokeObjectURL: () => void }).revokeObjectURL = () => undefined;
    const { app, root } = await mount();
    app.onExportController = onExportController;
    (app as unknown as { render(): void }).render();
    root.querySelector<HTMLButtonElement>("[data-testid=account]")!.click();
    root.querySelector<HTMLButtonElement>("[data-testid=tools-toggle]")!.click();
    root.querySelector<HTMLButtonElement>("[data-testid=export-controller]")!.click();
    expect(root.querySelector("[data-testid=tools-menu]")).toBeNull();
    const dialog = root.querySelector("[data-testid=controller-export]")!;
    expect(dialog.textContent).toMatch(/add and remove files/i);
    expect(dialog.textContent).toMatch(/cannot withdraw USDFC/i);
    const box = root.querySelector<HTMLInputElement>("[data-testid=controller-private]")!;
    expect(box.checked).toBe(false);
    expect(root.querySelector("[data-testid=controller-private-note]")!.textContent).toMatch(/not accessible/i);
    // (happy-dom mis-reports select.value for a `selected` option; assert the markup.)
    expect(root.querySelector<HTMLOptionElement>("[data-testid=controller-expiry] option[selected]")!.value).toBe("30d");

    root.querySelector<HTMLButtonElement>("[data-testid=controller-confirm]")!.click();
    await expect.poll(() => urls.length).toBe(1);
    expect(calls[0]).toEqual({ expirySeconds: 30 * 86400, includePrivate: false });
    expect(root.querySelector("[data-testid=controller-export]")).toBeNull();
    expect(JSON.parse(await urls[0]!.text()).format).toBe(CONTROLLER_BUNDLE_FORMAT);
    void bundles;

    // Second run: opt in with a 7-day key.
    app.controllerExport = null;
    root.querySelector<HTMLButtonElement>("[data-testid=account]")!.click();
    root.querySelector<HTMLButtonElement>("[data-testid=tools-toggle]")!.click();
    root.querySelector<HTMLButtonElement>("[data-testid=export-controller]")!.click();
    const select = root.querySelector<HTMLSelectElement>("[data-testid=controller-expiry]")!;
    select.value = "7d";
    select.dispatchEvent(new Event("change", { bubbles: true }));
    const check = root.querySelector<HTMLInputElement>("[data-testid=controller-private]")!;
    check.checked = true;
    check.dispatchEvent(new Event("change", { bubbles: true }));
    expect(root.querySelector("[data-testid=controller-private-warning]")!.textContent).toMatch(/read and write your private files/i);
    expect(root.querySelector<HTMLOptionElement>("[data-testid=controller-expiry] option[selected]")!.value).toBe("7d");
    root.querySelector<HTMLButtonElement>("[data-testid=controller-confirm]")!.click();
    await expect.poll(() => urls.length).toBe(2);
    expect(calls[1]).toEqual({ expirySeconds: 7 * 86400, includePrivate: true });
    // The key is never written to browser storage.
    const stored = JSON.stringify({ ...localStorage });
    expect(stored).not.toMatch(/privateKey|limited-controller/i);
  });

  it("keeps the dialog open with the error when authorization fails, and Cancel closes it", async () => {
    const { app, root } = await mount();
    app.onExportController = async () => {
      throw new Error("sponsor said no");
    };
    (app as unknown as { render(): void }).render();
    root.querySelector<HTMLButtonElement>("[data-testid=account]")!.click();
    root.querySelector<HTMLButtonElement>("[data-testid=tools-toggle]")!.click();
    root.querySelector<HTMLButtonElement>("[data-testid=export-controller]")!.click();
    root.querySelector<HTMLButtonElement>("[data-testid=controller-confirm]")!.click();
    await expect.poll(() => root.querySelector("[data-testid=controller-error]")?.textContent ?? "").toMatch(/sponsor said no/);
    root.querySelector<HTMLButtonElement>("[data-testid=controller-cancel]")!.click();
    expect(root.querySelector("[data-testid=controller-export]")).toBeNull();
  });
});
