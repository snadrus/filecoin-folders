// VENDORED from snadrus/libproven packages/libproven/src/protocol.ts. Do not edit here; change libproven and re-vendor.
/**
 * libProven wire protocol: the messages a DApp (untrusted SDK) and the ProvenStorage connector page (trusted, served
 * from the Proven origin) exchange over window.postMessage.
 *
 * This file is shared verbatim with the connector in snadrus/filecoin-folders
 * (apps/provenstorage/src/provenconnect/protocol.ts). Change it here first, bump PROTOCOL_VERSION for any
 * incompatible change, then re-vendor it (scripts/vendor-protocol.sh).
 *
 * Only dependency: viem (hashing).
 */
import { hashMessage, hashTypedData, sha256, stringToBytes, toHex, type Hex, type TypedDataDefinition } from "viem";

export const CHANNEL = "libproven" as const;
/** Highest protocol version this build speaks. */
export const PROTOCOL_VERSION = 1 as const;
/** Lowest protocol version this build still speaks. */
export const PROTOCOL_MIN_VERSION = 1 as const;
/** Default connector origin. The domain may move; always let integrators override it. */
export const DEFAULT_PROVEN_ORIGIN = "https://provenstorage.scionbase.ai";
/** Calibration (testnet) connector origin. */
export const CALIBRATION_PROVEN_ORIGIN = "https://cal.scionbase.ai";
/** Path of the connector page on the Proven origin. */
export const CONNECTOR_PATH = "/provenconnect/";
/** Passkey relying party. Unchanged when the app domain moves (must stay a registrable parent of the origin). */
export const PASSKEY_RP_ID = "scionbase.ai";
/** Signature scheme returned by wallet.signMessage / wallet.signTypedData. */
export const SIGNATURE_SCHEME = "proven-passkey-v1" as const;

export type Access = "read" | "readwrite";

/** What a DApp asks for at connect time. The user may grant less (e.g. read instead of readwrite). */
export interface ScopeRequest {
  /** Absolute folder in the user's drive, e.g. "/Apps/MyDApp". Every tree path is relative to it. */
  folder: string;
  access: Access;
  /** Read the user's ProvenPerson display name / avatar. */
  profile?: boolean;
  /** Read the user's organizations (ProvenClub) and their members' display names. */
  orgs?: boolean;
  /** Ask the user to sign messages / typed data (each request is still confirmed one by one). */
  sign?: boolean;
}

export interface Grant {
  origin: string;
  appName: string;
  folder: string;
  access: Access;
  profile: boolean;
  orgs: boolean;
  sign: boolean;
  grantedAt: number;
}

export interface ProtocolRange {
  min: number;
  max: number;
}

export type ErrorCode =
  | "bad_request"
  | "version_unsupported"
  | "denied"
  | "revoked"
  | "not_signed_in"
  | "forbidden_path"
  | "read_only"
  | "scope_missing"
  | "not_found"
  | "blocked_signature"
  | "user_rejected"
  | "unsupported"
  | "timeout"
  | "closed"
  | "internal";

export interface TreeEntry {
  /** Path relative to the granted folder, always starting with "/". */
  path: string;
  name: string;
  type: "file" | "dir";
  size?: number;
  mime?: string;
  /** Unix ms of the last change when known. */
  modified?: number;
}

export interface OpenResult {
  path: string;
  bytes: Uint8Array;
  mime?: string;
  size: number;
}

export interface SaveResult {
  path: string;
  size: number;
  pieceCid?: string;
}

export interface Profile {
  /** The ProvenStorage account (sponsored storage account address in gasless mode). */
  address: Hex;
  name: string;
  bio?: string;
  /** data: URL or https URL. */
  avatarUrl?: string;
  hasIdentity: boolean;
}

export interface Org {
  id: string;
  name: string;
  role: "admin" | "member";
  memberCount: number;
}

export interface OrgMember {
  address: Hex;
  name: string;
  role: "admin" | "member";
}

/** A passkey signature over the libProven envelope (see {@link signingChallenge}). Not an on-chain (ERC-1271) signature. */
export interface ProvenSignature {
  scheme: typeof SIGNATURE_SCHEME;
  kind: "message" | "typedData";
  /** EIP-191 hash of the message or EIP-712 digest of the typed data. */
  digest: Hex;
  /** DApp origin the user approved the signature for. */
  origin: string;
  /** Connector origin that ran the WebAuthn ceremony (appears in clientDataJSON). */
  connectorOrigin: string;
  chainId: number;
  account: Hex;
  passkey: { credentialId: string; x: Hex; y: Hex };
  /** sha256 envelope hash used as the WebAuthn challenge. */
  challenge: Hex;
  authenticatorData: Hex;
  clientDataJSON: string;
  /** r || s (64 bytes, low-s). */
  signature: Hex;
}

export interface MethodMap {
  "tree.list": { params: { path?: string }; result: TreeEntry[] };
  "tree.open": { params: { path: string }; result: OpenResult };
  "tree.save": { params: { path: string; bytes: Uint8Array; mime?: string }; result: SaveResult };
  "wallet.signMessage": { params: { message: string | { raw: Hex } }; result: ProvenSignature };
  "wallet.signTypedData": { params: { typedData: TypedDataDefinition }; result: ProvenSignature };
  "profile.get": { params: Record<string, never>; result: Profile };
  "orgs.list": { params: Record<string, never>; result: Org[] };
  "orgs.members": { params: { orgId: string }; result: OrgMember[] };
}
export type Method = keyof MethodMap;
export const METHODS: readonly Method[] = ["tree.list", "tree.open", "tree.save", "wallet.signMessage", "wallet.signTypedData", "profile.get", "orgs.list", "orgs.members"];

interface Base {
  channel: typeof CHANNEL;
  v: number;
}
export interface HelloMessage extends Base {
  kind: "hello";
  nonce: string;
  app: { name: string };
  protocol: ProtocolRange;
  request: ScopeRequest;
}
export interface RequestMessage<M extends Method = Method> extends Base {
  kind: "request";
  id: string;
  method: M;
  params: MethodMap[M]["params"];
}
export interface ByeMessage extends Base {
  kind: "bye";
  revoke?: boolean;
}
export type DappMessage = HelloMessage | RequestMessage | ByeMessage;

export interface ReadyMessage extends Base {
  kind: "ready";
  protocol: ProtocolRange;
}
export interface WelcomeMessage extends Base {
  kind: "welcome";
  nonce: string;
  /** Negotiated protocol version; every later message carries it as `v`. */
  version: number;
  account: Hex;
  chainId: number;
  chain: "mainnet" | "calibration";
  grant: Grant;
  connector: { origin: string; build?: string };
}
export interface DeniedMessage extends Base {
  kind: "denied";
  nonce: string;
  code: ErrorCode;
  error: string;
}
export type ResponseMessage =
  | (Base & { kind: "response"; id: string; ok: true; result: unknown })
  | (Base & { kind: "response"; id: string; ok: false; code: ErrorCode; error: string });
export interface ClosedMessage extends Base {
  kind: "closed";
  code: ErrorCode;
}
export type ConnectorMessage = ReadyMessage | WelcomeMessage | DeniedMessage | ResponseMessage | ClosedMessage;

const DAPP_KINDS = new Set(["hello", "request", "bye"]);
const CONNECTOR_KINDS = new Set(["ready", "welcome", "denied", "response", "closed"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isDappMessage(data: unknown): data is DappMessage {
  if (!isRecord(data) || data.channel !== CHANNEL || typeof data.v !== "number" || !DAPP_KINDS.has(String(data.kind))) return false;
  if (data.kind === "hello") return typeof data.nonce === "string" && isRecord(data.app) && isRecord(data.protocol) && isRecord(data.request);
  if (data.kind === "request") return typeof data.id === "string" && METHODS.includes(data.method as Method) && isRecord(data.params);
  return true;
}

export function isConnectorMessage(data: unknown): data is ConnectorMessage {
  return isRecord(data) && data.channel === CHANNEL && typeof data.v === "number" && CONNECTOR_KINDS.has(String(data.kind));
}

/** Highest version both sides speak, or null. */
export function negotiate(ours: ProtocolRange, theirs: ProtocolRange): number | null {
  const lo = Math.max(ours.min, Math.floor(Number(theirs.min)));
  const hi = Math.min(ours.max, Math.floor(Number(theirs.max)));
  return Number.isFinite(lo) && Number.isFinite(hi) && hi >= lo ? hi : null;
}

export const OUR_RANGE: ProtocolRange = { min: PROTOCOL_MIN_VERSION, max: PROTOCOL_VERSION };

/** A connector origin must be https (or http://localhost / 127.0.0.1 for development). Returns the normalized origin. */
export function normalizeOrigin(input: string): string {
  const url = new URL(input);
  const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if (url.protocol !== "https:" && !(local && url.protocol === "http:")) throw new Error(`libProven origin must be https: ${input}`);
  return url.origin;
}

/** Normalize an absolute drive folder ("/Apps/My DApp"). Throws on "..", NUL, backslashes or a relative path. */
export function normalizeFolder(folder: string): string {
  if (typeof folder !== "string" || !folder.startsWith("/")) throw new Error("folder must be an absolute path such as /Apps/MyDApp");
  if (/[\u0000\\]/.test(folder)) throw new Error("folder contains a forbidden character");
  const parts = folder.split("/").filter((part) => part && part !== ".");
  if (parts.some((part) => part === "..")) throw new Error("folder may not contain ..");
  return "/" + parts.join("/");
}

/**
 * Resolve a DApp-supplied path (relative to the granted folder) to an absolute drive path, or throw.
 * ".." segments, NUL and backslashes are rejected outright rather than resolved, so nothing can escape the folder.
 */
export function resolveInFolder(folder: string, relative = "/"): string {
  const root = normalizeFolder(folder);
  if (typeof relative !== "string") throw new Error("path must be a string");
  if (/[\u0000\\]/.test(relative)) throw new Error("path contains a forbidden character");
  const parts = relative.split("/").filter((part) => part && part !== ".");
  if (parts.some((part) => part === "..")) throw new Error("path may not contain ..");
  const joined = (root === "/" ? "" : root) + "/" + parts.join("/");
  return joined.length > 1 && joined.endsWith("/") ? joined.slice(0, -1) : joined;
}

/** Inverse of {@link resolveInFolder}: absolute drive path → path relative to the granted folder. */
export function relativeToFolder(folder: string, absolute: string): string {
  const root = normalizeFolder(folder);
  if (root === "/") return absolute;
  if (absolute === root) return "/";
  if (!absolute.startsWith(root + "/")) throw new Error("path is outside the granted folder");
  return absolute.slice(root.length);
}

/* ---------------------------------------------------------------- signing guard */

export type SignVerdict = { level: "ok" } | { level: "warn"; reasons: string[] } | { level: "block"; reasons: string[] };

/** Type names that authorize moving value. Matching typed data is refused outright. */
const VALUE_WORD = /^(permit\w*|transfer\w*|approv\w*|allowance|payment\w*|pay|payout|withdraw\w*|deposit\w*|execut\w*|call|calls|order|orders|swap\w*|delegat\w*|sweep\w*|extract\w*|rail\w*|settle\w*|spend\w*|bid|offer|loan|borrow\w*|redeem\w*|claim\w*|mint\w*|burn\w*|vote|ballot|session|operator)$/i;
function nameWords(name: string): string[] {
  return name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").split(/[^A-Za-z0-9]+/).filter(Boolean);
}
function valueTypeName(name: string): boolean {
  return nameWords(name).some((word) => VALUE_WORD.test(word));
}
/** Field names that usually carry value or a value recipient. */
const VALUE_FIELD = /^(spender|amount|value|allowance|wad|nonce|deadline|expiry|recipient|payee|beneficiary|operator|to|from|token|tokens|calldata|data|target|sig|signature|fee|price)$/i;
const VALUE_TEXT = /\b(transfer|approve|approval|permit|withdraw|send|pay|payment|allowance|spend|USDFC|FIL)\b/i;

function typedDataFields(typedData: TypedDataDefinition): { name: string; type: string; owner: string }[] {
  const types = (typedData as unknown as { types?: Record<string, readonly { name: string; type: string }[]> }).types ?? {};
  return Object.entries(types)
    .filter(([owner]) => owner !== "EIP712Domain")
    .flatMap(([owner, fields]) => (Array.isArray(fields) ? fields.map((field) => ({ ...field, owner })) : []));
}

/**
 * Classify typed data before it is shown to the user. Anything that looks like a payment, transfer, approval,
 * permit or contract call is blocked, and so is typed data bound to one of `protectedContracts` (the user's own
 * storage account, USDFC, ProvenStorage contracts). The connector's signatures are not ERC-1271-valid either, so
 * this is defence in depth: no signature from libProven may move USDFC.
 */
export function classifyTypedData(typedData: TypedDataDefinition, protectedContracts: readonly string[] = []): SignVerdict {
  const reasons: string[] = [];
  const primaryType = String((typedData as { primaryType?: string }).primaryType ?? "");
  const fields = typedDataFields(typedData);
  const typeNames = [primaryType, ...new Set(fields.map((field) => field.owner))];
  for (const name of typeNames) if (valueTypeName(name)) reasons.push(`type “${name}” looks like a payment, approval or contract call`);
  const domain = ((typedData as { domain?: Record<string, unknown> }).domain ?? {}) as Record<string, unknown>;
  const verifying = typeof domain.verifyingContract === "string" ? domain.verifyingContract.toLowerCase() : "";
  if (verifying && protectedContracts.some((address) => address.toLowerCase() === verifying)) reasons.push("it targets your storage account or a ProvenStorage/USDFC contract");
  const valueFields = fields.filter((field) => VALUE_FIELD.test(field.name) && /^(uint|int|address|bytes)/.test(field.type));
  const hasAmount = valueFields.some((field) => /^(uint|int)/.test(field.type) && /amount|value|allowance|wad|fee|price/i.test(field.name));
  const hasCounterparty = valueFields.some((field) => field.type === "address" && /spender|recipient|payee|beneficiary|operator|to$/i.test(field.name));
  if (hasAmount && hasCounterparty) reasons.push("it carries an amount and a recipient/spender");
  if (fields.some((field) => /calldata|^data$/i.test(field.name) && field.type.startsWith("bytes"))) reasons.push("it carries raw call data");
  if (reasons.length) return { level: "block", reasons };
  return { level: "ok" };
}

/** Classify a personal message. Raw 32-byte hashes are blocked (cannot be shown verbatim); value words warn. */
export function classifyMessage(message: string | { raw: Hex }): SignVerdict {
  if (typeof message !== "string") {
    const raw = message?.raw;
    if (typeof raw !== "string" || !/^0x[0-9a-fA-F]*$/.test(raw)) return { level: "block", reasons: ["malformed raw message"] };
    if (raw.length === 66) return { level: "block", reasons: ["a raw 32-byte hash cannot be shown to you verbatim"] };
    return { level: "warn", reasons: ["the message is binary data shown as hex"] };
  }
  if (message.length > 20_000) return { level: "block", reasons: ["the message is too long to review"] };
  if (VALUE_TEXT.test(message)) return { level: "warn", reasons: ["the text mentions payments or approvals; this signature cannot move funds, but read it carefully"] };
  return { level: "ok" };
}

export function messageDigest(message: string | { raw: Hex }): Hex {
  return typeof message === "string" ? hashMessage(message) : hashMessage({ raw: message.raw });
}

export function typedDataDigest(typedData: TypedDataDefinition): Hex {
  return hashTypedData(typedData as never);
}

/**
 * The 32-byte WebAuthn challenge for a libProven signature. It is a sha256 over a fixed text prefix, the DApp origin,
 * chain, account, kind and the EIP-191/712 digest, so it can never equal an EIP-712 digest the storage account
 * would accept (keccak256), and a DApp cannot choose it directly.
 */
export function signingChallenge(input: { origin: string; chainId: number; account: string; kind: "message" | "typedData"; digest: Hex }): Hex {
  const text = ["libproven-sign-v1", input.origin, String(input.chainId), input.account.toLowerCase(), input.kind, input.digest.toLowerCase()].join("\n");
  return sha256(stringToBytes(text));
}

/** JSON for showing typed data verbatim (bigints as decimal strings). */
export function displayJson(value: unknown): string {
  return JSON.stringify(value, (_key, inner) => (typeof inner === "bigint" ? inner.toString() : inner instanceof Uint8Array ? toHex(inner) : inner), 2);
}
