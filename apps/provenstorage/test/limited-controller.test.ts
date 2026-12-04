import { afterEach, describe, expect, it, vi } from "vitest";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { hashTypedData, recoverTypedDataAddress, keccak256, concat, toHex } from "viem";
import { openCredential } from "fil-folders/private";
import { DriveApp } from "../src/drive-app.js";
import { openMockSession } from "../src/session.js";
import { EXECUTE_TYPES, executeDomain } from "../src/sponsored.js";
import { ownerKeyFromPrf, PRF_SALT } from "../src/private/key-source.js";
import {
  CONTROLLER_BUNDLE_FORMAT,
  OWNER_INCLUDED_NOTE,
  OWNER_NOT_INCLUDED_NOTE,
  OWNER_PRF_LABEL,
  PRIVATE_INCLUDED_NOTE,
  PRIVATE_NOT_ACCESSIBLE_NOTE,
  buildControllerBundle,
  capControllerExpiry,
  controllerFileName,
  controllerRelay,
  derivePrivateMaterial,
  expirySecondsFor,
  hashControllerExecute,
  ownerMaterialFromPrf,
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
  it("always documents the relay and omits the owner key by default; notes when private material is missing", () => {
    const i = input({ privateUnavailableNote: "The main dataset is public and no private-folder credential was available." });
    const bundle = buildControllerBundle(i);
    expect(bundle.format).toBe(CONTROLLER_BUNDLE_FORMAT);
    expect(bundle.version).toBe(2);
    expect(bundle).toMatchObject({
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
    expect(bundle.scopes.map((row) => row.name)).toEqual(["AddPieces", "SchedulePieceRemovals", "TerminateService"]);
    expect(bundle.private).toEqual({ included: false, note: "The main dataset is public and no private-folder credential was available." });
    expect(bundle.owner).toEqual({ included: false, note: OWNER_NOT_INCLUDED_NOTE });
    expect(bundle.owner.prfOutput).toBeUndefined();
    expect(bundle.owner.ownerSigningKey).toBeUndefined();
    expect(bundle.relay.endpoint).toBe("https://fast-cal.scionbase.ai/execute");
    expect(bundle.relay.method).toBe("POST");
    expect(bundle.relay.value).toBe("0");
    expect(bundle.relay.nonceSource).toMatch(/nonce/);
    expect(bundle.relay.eip712.domain).toEqual(executeDomain(314159, account));
    expect(bundle.relay.eip712.types).toEqual(EXECUTE_TYPES);
    expect(bundle.relay.eip712.primaryType).toBe("Execute");
    expect(bundle.relay.policy).toMatch(/addSessionKey already grants/);
    expect(JSON.stringify(bundle)).not.toMatch(/"prfOutput"|"ownerSigningKey":"0x/);
  });

  it("default (no owner key) includes derived private-folder keys and the encryption recipe, not PRF or the owner signing key", async () => {
    const controllerPrivateKey = generatePrivateKey();
    const ownerKey = generatePrivateKey();
    const owner = privateKeyToAccount(ownerKey);
    const signer = { address: owner.address, signTypedData: (args: any) => owner.signTypedData(args) };
    const first = await derivePrivateMaterial({ signer, controllerPrivateKey, chainId: 314159, expires: 1_800_000_000, volumeName: "My Drive" });
    const material = await derivePrivateMaterial({ signer, controllerPrivateKey, chainId: 314159, commitment: first.commitment, expires: 1_800_000_000, volumeName: "My Drive" });
    expect(material.groupKey).toBe(first.groupKey);
    expect(material.volumeKey).toMatch(/^0x[0-9a-f]{64}$/);
    expect(material.volumeKey).not.toBe(material.groupKey);
    expect(material.volumeName).toBe("My Drive (private)");
    const opened = await openCredential(controllerPrivateKey, material.credential);
    expect("0x" + Buffer.from(opened.groupKey).toString("hex")).toBe(material.groupKey);

    const bundle = buildControllerBundle(input({ controllerPrivateKey, privateMaterial: material, dataset: { id: "42", providerId: "7", serviceUrl: "", visibility: "private" } }));
    expect(bundle.private.included).toBe(true);
    expect(bundle.private.note).toBe(PRIVATE_INCLUDED_NOTE);
    expect(bundle.private.material).toEqual(material);
    expect(bundle.private.encryption).toMatchObject({ volumeCipher: "AES-256-GCM", perFileKeys: true });
    expect(bundle.dataset.visibility).toBe("private");
    expect(bundle.owner.included).toBe(false);
    const text = JSON.stringify(bundle);
    expect(text).not.toContain(ownerKey.slice(2));
    expect(text).not.toMatch(/"prfOutput"/);
  });

  it("opt-in owner mode also includes the raw PRF output and the derived owner signing key", async () => {
    expect(new TextDecoder().decode(PRF_SALT)).toBe(OWNER_PRF_LABEL);
    const prf = new Uint8Array(32).fill(7);
    const ownerMaterial = ownerMaterialFromPrf(prf);
    expect(ownerMaterial.prfOutput).toBe(toHex(prf));
    expect(ownerMaterial.ownerSigningKey).toBe(ownerKeyFromPrf(prf));
    expect(ownerMaterial.ownerSigningKey).toBe(keccak256(concat([toHex(OWNER_PRF_LABEL), toHex(prf)])));
    expect(ownerMaterial.ownerAddress).toBe(privateKeyToAccount(ownerMaterial.ownerSigningKey).address);
    expect(ownerMaterial.derivation.prfLabel).toBe("trefolders/private-owner/v1");

    const controllerPrivateKey = generatePrivateKey();
    const signerKey = privateKeyToAccount(generatePrivateKey());
    const signer = { address: signerKey.address, signTypedData: (args: any) => signerKey.signTypedData(args) };
    const material = await derivePrivateMaterial({ signer, controllerPrivateKey, chainId: 314159, expires: 1_800_000_000, volumeName: "My Drive" });
    const bundle = buildControllerBundle(input({ controllerPrivateKey, privateMaterial: material, ownerMaterial }));
    expect(bundle.private.included).toBe(true);
    expect(bundle.owner).toMatchObject({
      included: true,
      note: OWNER_INCLUDED_NOTE,
      prfOutput: ownerMaterial.prfOutput,
      ownerSigningKey: ownerMaterial.ownerSigningKey,
      ownerAddress: ownerMaterial.ownerAddress,
    });
  });

  it("names the file by network and account", () => {
    expect(controllerFileName("calibration", account)).toBe("provenstorage-limited-controller-calibration-4b34b9.json");
  });
});

describe("controller relay Execute digest", () => {
  it("a controller-signed call payload matches the account's EIP-712 Execute digest", async () => {
    const controller = privateKeyToAccount(generatePrivateKey());
    const target = "0x0000000000000000000000000000000000000001" as const;
    const message = { target, value: 0n, data: "0x12345678" as const, nonce: 7n, deadline: 1_800_000_000n };
    const digest = hashControllerExecute({ chainId: 314159, account, ...message });
    const expected = hashTypedData({ domain: executeDomain(314159, account), types: EXECUTE_TYPES, primaryType: "Execute", message });
    expect(digest).toBe(expected);
    const signature = await controller.signTypedData({ domain: executeDomain(314159, account), types: EXECUTE_TYPES, primaryType: "Execute", message });
    expect(await recoverTypedDataAddress({ domain: executeDomain(314159, account), types: EXECUTE_TYPES, primaryType: "Execute", message, signature })).toBe(controller.address);
    const relay = controllerRelay({ sponsorUrl: "https://fast-cal.scionbase.ai/", chainId: 314159, account });
    expect(relay.endpoint).toBe("https://fast-cal.scionbase.ai/execute");
    expect(relay.value).toBe("0");
    expect(relay.example.body.value).toBe("0");
    expect(relay.policy).toMatch(/isSessionAllowed/);
    expect(PRIVATE_NOT_ACCESSIBLE_NOTE).toMatch(/not accessible/);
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

  it("opens a confirm dialog (owner key off by default), then downloads on confirm for both modes", async () => {
    const calls: { expirySeconds: number; includeOwner: boolean }[] = [];
    const onExportController = vi.fn(async (opts: { expirySeconds: number; includeOwner: boolean }) => {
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
    expect(dialog.textContent).toMatch(/read and write your private files/i);
    expect(dialog.textContent).toMatch(/cannot withdraw USDFC/i);
    expect(root.querySelector("[data-testid=controller-private]")).toBeNull();
    const box = root.querySelector<HTMLInputElement>("[data-testid=controller-owner]")!;
    expect(box.checked).toBe(false);
    expect(root.querySelector("[data-testid=controller-owner-note]")!.textContent).toMatch(/owner key is not included/i);
    expect(root.querySelector<HTMLOptionElement>("[data-testid=controller-expiry] option[selected]")!.value).toBe("30d");

    root.querySelector<HTMLButtonElement>("[data-testid=controller-confirm]")!.click();
    await expect.poll(() => urls.length).toBe(1);
    expect(calls[0]).toEqual({ expirySeconds: 30 * 86400, includeOwner: false });
    expect(root.querySelector("[data-testid=controller-export]")).toBeNull();
    expect(JSON.parse(await urls[0]!.text()).format).toBe(CONTROLLER_BUNDLE_FORMAT);

    app.controllerExport = null;
    root.querySelector<HTMLButtonElement>("[data-testid=account]")!.click();
    root.querySelector<HTMLButtonElement>("[data-testid=tools-toggle]")!.click();
    root.querySelector<HTMLButtonElement>("[data-testid=export-controller]")!.click();
    const select = root.querySelector<HTMLSelectElement>("[data-testid=controller-expiry]")!;
    select.value = "7d";
    select.dispatchEvent(new Event("change", { bubbles: true }));
    const check = root.querySelector<HTMLInputElement>("[data-testid=controller-owner]")!;
    check.checked = true;
    check.dispatchEvent(new Event("change", { bubbles: true }));
    expect(root.querySelector("[data-testid=controller-owner-warning]")!.textContent).toMatch(/full owner control/i);
    expect(root.querySelector("[data-testid=controller-owner-warning]")!.textContent).toMatch(/no expiry/i);
    expect(root.querySelector<HTMLOptionElement>("[data-testid=controller-expiry] option[selected]")!.value).toBe("7d");
    root.querySelector<HTMLButtonElement>("[data-testid=controller-confirm]")!.click();
    await expect.poll(() => urls.length).toBe(2);
    expect(calls[1]).toEqual({ expirySeconds: 7 * 86400, includeOwner: true });
    const stored = JSON.stringify({ ...localStorage });
    expect(stored).not.toMatch(/privateKey|limited-controller|prfOutput|ownerSigningKey/i);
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
