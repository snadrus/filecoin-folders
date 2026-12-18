/**
 * "Export LimitedController": a JSON bundle that lets desktop software (libProven, scripts) act as a fresh
 * session key on this account: add and remove files in the main dataset until the key expires. The key is made in
 * memory, authorized on the LockedSignerAccount, handed to the user as one downloaded file and then dropped.
 * It can never move USDFC (the account itself refuses). Nothing here persists or logs the key.
 */
import { getAddress, hashTypedData, keccak256, toHex, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { AddPiecesPermission, SchedulePieceRemovalsPermission } from "@filoz/synapse-core/session-key";
import { createCredential, defaultGroupKeyId, volumeGroup, volumeKeyFromGroupKey } from "fil-folders/private";
import { privateVolumeName, type WalletSigner } from "./private/private-volume.js";
import { ownerKeyFromPrf } from "./private/key-source.js";
import { EXECUTE_TYPES, executeDomain } from "./sponsored.js";
import type { ChainChoice } from "./session.js";

export const CONTROLLER_BUNDLE_FORMAT = "provenstorage-limited-controller";
export const CONTROLLER_BUNDLE_VERSION = 2;
/** Manifest `v` of the folder tree in fil-folders (root manifests also carry `prev` and `t`). */
export const FOLDER_TREE_FORMAT_VERSION = 1;
const DAY = 24 * 60 * 60;

export const CONTROLLER_EXPIRY_CHOICES = [
  { id: "1d", label: "1 day", seconds: DAY },
  { id: "7d", label: "7 days", seconds: 7 * DAY },
  { id: "30d", label: "30 days (default)", seconds: 30 * DAY },
  { id: "90d", label: "90 days", seconds: 90 * DAY },
] as const;
export const DEFAULT_CONTROLLER_EXPIRY_ID = "30d";
/** Margin below which a capped expiry is useless (the sponsor/provider verify against chain time). */
export const MIN_CONTROLLER_LIFETIME_SEC = 15 * 60;

export function expirySecondsFor(id: string): number {
  return (CONTROLLER_EXPIRY_CHOICES.find((choice) => choice.id === id) ?? CONTROLLER_EXPIRY_CHOICES[2]).seconds;
}

/**
 * Expiry (unix seconds) for a request of `lifetimeSec`, capped by the account's own `sessionExpiry`
 * (the contract clamps `addSessionKey` to it). Throws when the account cannot support a usable key.
 */
export function capControllerExpiry(nowSec: number, lifetimeSec: number, accountSessionExpiry: bigint | number | null | undefined): bigint {
  const wanted = BigInt(nowSec + lifetimeSec);
  const cap = accountSessionExpiry == null ? 0n : BigInt(accountSessionExpiry);
  const expiry = cap > 0n && cap < wanted ? cap : wanted;
  if (expiry < BigInt(nowSec + MIN_CONTROLLER_LIFETIME_SEC)) {
    throw new Error("This account's session window ends too soon to export a controller key.");
  }
  return expiry;
}

/** Scope names and the on-chain permission hashes the LockedSignerAccount grants every session key. */
export function controllerScopes(): { name: string; hash: Hex }[] {
  return [
    { name: "AddPieces", hash: AddPiecesPermission },
    { name: "SchedulePieceRemovals", hash: SchedulePieceRemovalsPermission },
    { name: "TerminateService", hash: keccak256(toHex("TerminateService(uint256 dataSetId)")) },
  ];
}

/** Derived private-folder key material (never the passkey PRF output or the owner's signing key). */
export interface ControllerPrivateMaterial {
  /** Keysmith owner (the passkey-derived or wallet address that owns the group key). */
  owner: Address;
  groupKeyId: Hex;
  commitment: string;
  /** Keysmith group key (32 bytes, hex). Opens every private piece of this owner's group. */
  groupKey: Hex;
  /** HKDF-SHA256(groupKey, salt "fil-folders-file-key/v1", info "fil-folders/private-volume-key/v1"), hex. */
  volumeKey: Hex;
  /** Keysmith group name of the volume. */
  volumeGroup: string;
  /** Registry volume name of the private volume. */
  volumeName: string;
  /** Keysmith Delivery (base64url) wrapped to the controller key: claim chain for gated reads. Expires with the key. */
  credential: { v: 1; chainId: number; owner: Address; groupKeyId: Hex; commitment: string; bearer: Address; delivery: string; expires: number };
}

export const PRIVATE_NOT_ACCESSIBLE_NOTE =
  "Private folder is not accessible with this bundle: it holds no private-folder encryption material. Only non-private (public) files can be read and written.";
export const PRIVATE_INCLUDED_NOTE =
  "This bundle includes the private-folder keys. Anyone with this file can read and write your private files. The group key does not expire when the controller key does, so treat the file like a password.";
export const OWNER_PRF_LABEL = "trefolders/private-owner/v1";
export const OWNER_INCLUDED_NOTE =
  "This bundle includes the raw passkey PRF output and the owner signing key. The holder has full owner control of these folders with no expiry. USDFC still cannot be withdrawn (the contract refuses).";
export const OWNER_NOT_INCLUDED_NOTE =
  "The owner key (raw passkey PRF output and owner signing key) is not in this bundle. The controller key can add and remove files until it expires and can read and write private files, but it cannot act as the passkey owner.";

/** Raw passkey PRF and the secp256k1 owner key derived from it. Only present when the user opted in. Never persisted. */
export interface ControllerOwnerMaterial {
  prfOutput: Hex;
  ownerSigningKey: Hex;
  ownerAddress: Address;
  derivation: { prfLabel: typeof OWNER_PRF_LABEL; prfSalt: string; ownerSigningKey: string };
}

export interface ControllerBundleInput {
  network: ChainChoice;
  chainId: number;
  rpcUrl: string;
  sponsorUrl: string;
  account: Address;
  dataset: { id: string; providerId: string; serviceUrl: string; visibility?: string };
  volumeName: string;
  contracts: { folderRegistry: Address; warmStorage: Address; sessionKeyRegistry: Address | ""; usdfc: Address; payments?: Address };
  controllerPrivateKey: Hex;
  expiry: bigint;
  createdAt?: Date;
  /** Private-folder keys, always included when they can be derived. */
  privateMaterial?: ControllerPrivateMaterial | null;
  /** Reason when private material could not be derived (public dataset only). */
  privateUnavailableNote?: string;
  /** Set only when the user opted in to include the owner key. */
  ownerMaterial?: ControllerOwnerMaterial | null;
}

export interface LimitedControllerBundle {
  format: typeof CONTROLLER_BUNDLE_FORMAT;
  version: number;
  network: ChainChoice;
  chainId: number;
  rpcUrl: string;
  sponsorApi: string;
  account: Address;
  dataset: { id: string; providerId: string; serviceUrl: string; visibility: string; volumeName: string };
  contracts: { folderRegistry: Address; warmStorage: Address; sessionKeyRegistry: Address | ""; usdfc: Address; payments?: Address };
  controller: { publicKey: Hex; address: Address; privateKey: Hex };
  expiry: { unix: number; iso: string };
  scopes: { name: string; hash: Hex }[];
  folderTree: { manifestVersion: number; registry: string; volumeName: string };
  private: { included: boolean; note: string; material?: ControllerPrivateMaterial; encryption?: Record<string, unknown> };
  owner: { included: boolean; note: string; prfOutput?: Hex; ownerSigningKey?: Hex; ownerAddress?: Address; derivation?: ControllerOwnerMaterial["derivation"] };
  relay: ReturnType<typeof controllerRelay>;
  notes: string[];
  createdAt: string;
}

export function buildControllerBundle(input: ControllerBundleInput): LimitedControllerBundle {
  const controller = privateKeyToAccount(input.controllerPrivateKey);
  const created = input.createdAt ?? new Date();
  const expiryUnix = Number(input.expiry);
  const material = input.privateMaterial ?? null;
  return {
    format: CONTROLLER_BUNDLE_FORMAT,
    version: CONTROLLER_BUNDLE_VERSION,
    network: input.network,
    chainId: input.chainId,
    rpcUrl: input.rpcUrl,
    sponsorApi: input.sponsorUrl,
    account: getAddress(input.account),
    dataset: {
      id: input.dataset.id,
      providerId: input.dataset.providerId,
      serviceUrl: input.dataset.serviceUrl,
      visibility: input.dataset.visibility ?? "public",
      volumeName: input.volumeName,
    },
    contracts: input.contracts,
    controller: { publicKey: controller.publicKey, address: controller.address, privateKey: input.controllerPrivateKey },
    expiry: { unix: expiryUnix, iso: new Date(expiryUnix * 1000).toISOString() },
    scopes: controllerScopes(),
    folderTree: { manifestVersion: FOLDER_TREE_FORMAT_VERSION, registry: "FolderRegistryV2", volumeName: input.volumeName },
    private: material
      ? {
          included: true,
          note: PRIVATE_INCLUDED_NOTE,
          material,
          encryption: {
            envelope: "FEE (Keysmith) CAR `encrypted.fee`; read through the provider's gated /download/ with a FOC-Grant signed by the controller key",
            volumeCipher: "AES-256-GCM",
            perFileKeys: true,
            fileKey: "HKDF-SHA256(volumeKey, salt = utf8('fil-folders-file-key/v1'), info = base64-decoded file IV)",
            volumeKey: "HKDF-SHA256(groupKey, salt = utf8('fil-folders-file-key/v1'), info = utf8('fil-folders/private-volume-key/v1'))",
            dataSetMetadata: { read: "restricted", "foc/enc": "1" },
          },
        }
      : { included: false, note: input.privateUnavailableNote ?? PRIVATE_NOT_ACCESSIBLE_NOTE },
    owner: input.ownerMaterial
      ? { included: true, note: OWNER_INCLUDED_NOTE, ...input.ownerMaterial }
      : { included: false, note: OWNER_NOT_INCLUDED_NOTE },
    relay: controllerRelay({ sponsorUrl: input.sponsorUrl, chainId: input.chainId, account: input.account }),
    notes: [
      "Anyone holding this file can add and remove files in these folders until the controller key expires. It can never withdraw USDFC.",
      "Registry commits go through Execute(FolderRegistry.commit) signed by the controller key and relayed by the sponsor API (/execute); piece adds and removals are signed by the controller key for the storage provider.",
      "Session/controller keys may also Execute arbitrary value=0 contract calls through /execute (any target except USDFC, Filecoin Pay, SessionKeyRegistry, and fund-moving selectors). See `relay`.",
      ...(input.ownerMaterial ? [OWNER_INCLUDED_NOTE] : []),
    ],
    createdAt: created.toISOString(),
  };
}

export function controllerFileName(network: string, account: string): string {
  const tail = account.replace(/^0x/i, "").slice(0, 6).toLowerCase();
  return `provenstorage-limited-controller-${network}-${tail}.json`;
}

/** Save the bundle as a JSON download. The caller drops its reference to the bundle afterwards. */
export function downloadControllerBundle(bundle: LimitedControllerBundle): void {
  const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = controllerFileName(bundle.network, bundle.account);
  link.rel = "noopener";
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

const bytesHex = (bytes: Uint8Array): Hex => `0x${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`;

/**
 * Derive (in memory) what desktop software needs to open the private folder: the Keysmith group key, the volume key
 * after HKDF, and a Keysmith Delivery wrapped to the controller key. The passkey PRF output and the owner's signing
 * key never leave `signer`. Nothing is stored.
 */
export async function derivePrivateMaterial(input: {
  signer: WalletSigner;
  controllerPrivateKey: Hex;
  chainId: number;
  commitment?: string;
  expires: number;
  volumeName: string;
}): Promise<ControllerPrivateMaterial> {
  const made = await createCredential({
    wallet: input.signer,
    sessionPrivateKey: input.controllerPrivateKey,
    chainId: input.chainId,
    groupKeyId: defaultGroupKeyId(input.signer.address),
    ...(input.commitment ? { commitment: input.commitment } : {}),
    expires: input.expires,
  });
  return {
    owner: input.signer.address,
    groupKeyId: made.credential.groupKeyId,
    commitment: made.credential.commitment,
    groupKey: bytesHex(made.groupKey),
    volumeKey: bytesHex(await volumeKeyFromGroupKey(made.groupKey)),
    volumeGroup: volumeGroup(input.volumeName),
    volumeName: privateVolumeName(input.volumeName),
    credential: made.credential,
  };
}

/**
 * EIP-712 digest of an Execute the controller key signs, identical to LockedSignerAccount.executeDigest.
 * The sponsor relays POST /execute {account, target, value, data, nonce, deadline, signature}.
 */
export function hashControllerExecute(input: {
  chainId: number;
  account: Address;
  target: Address;
  value?: bigint;
  data: Hex;
  nonce: bigint;
  deadline: bigint;
}): Hex {
  return hashTypedData({
    domain: executeDomain(input.chainId, getAddress(input.account)),
    types: EXECUTE_TYPES,
    primaryType: "Execute",
    message: {
      target: getAddress(input.target),
      value: input.value ?? 0n,
      data: input.data,
      nonce: input.nonce,
      deadline: input.deadline,
    },
  });
}

/** How desktop software asks the sponsor to relay a controller-signed Execute (value must be 0). */
export function controllerRelay(input: { sponsorUrl: string; chainId: number; account: Address }) {
  const account = getAddress(input.account);
  const endpoint = `${input.sponsorUrl.replace(/\/+$/, "")}/execute`;
  return {
    endpoint,
    method: "POST" as const,
    auth: "none — the LockedSignerAccount checks the EIP-712 Execute signature; the sponsor pays gas",
    request: {
      account: "address — this bundle's `account` (the limited wallet)",
      target: "address — any contract except USDFC, Filecoin Pay, and the SessionKeyRegistry",
      value: "0 — session/controller keys cannot send value",
      data: "hex calldata (at least a 4-byte selector). Fund-moving selectors (transfer, approve, withdraw, deposit, permit, …) are refused.",
      nonce: "uint — current LockedSignerAccount.nonce() on `account`; increments after each successful execute",
      deadline: "unix seconds — typically now + 3600",
      signature: "hex — EIP-712 signature of Execute by controller.privateKey",
    },
    eip712: { domain: executeDomain(input.chainId, account), types: EXECUTE_TYPES, primaryType: "Execute" as const },
    nonceSource: "eth_call account.nonce() (LockedSignerAccount)",
    value: "0",
    policy:
      "addSessionKey already grants this: the controller may Execute any value=0 call the account allows. The contract (isSessionAllowed) and the sponsor /execute pre-check both refuse USDFC, Filecoin Pay, the SessionKeyRegistry, fund-moving selectors, and addSessionKey. A session key cannot withdraw USDFC. No extra permission is required.",
    example: {
      comment: "Sign Execute with controller.privateKey, then POST JSON to `endpoint`. The limited wallet, not the controller key, is msg.sender on `target`.",
      body: {
        account,
        target: "0x0000000000000000000000000000000000000001",
        value: "0",
        data: "0x12345678",
        nonce: "<account.nonce()>",
        deadline: "<unix now+3600>",
        signature: "0x<signTypedData(eip712.domain, eip712.types, Execute, {target, value: 0, data, nonce, deadline})>",
      },
    },
  };
}

/** Build owner-key material from a raw WebAuthn PRF output (label trefolders/private-owner/v1). In-memory only. */
export function ownerMaterialFromPrf(prf: Uint8Array): ControllerOwnerMaterial {
  if (prf.length < 32) throw new Error("PRF output is too short.");
  const ownerSigningKey = ownerKeyFromPrf(prf);
  return {
    prfOutput: bytesHex(prf),
    ownerSigningKey,
    ownerAddress: privateKeyToAccount(ownerSigningKey).address,
    derivation: {
      prfLabel: OWNER_PRF_LABEL,
      prfSalt: "WebAuthn PRF eval.first salt = utf8('trefolders/private-owner/v1')",
      ownerSigningKey: "keccak256(utf8('trefolders/private-owner/v1') || prfOutput)",
    },
  };
}
