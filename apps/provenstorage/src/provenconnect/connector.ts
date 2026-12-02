/**
 * libProven connector core: runs in the /provenconnect/ popup on the Proven origin. Accepts messages only from the
 * window that opened it, locks to the first DApp origin that says hello, keeps keys here, enforces the per-origin
 * folder grant on every request and shows every signature request verbatim before the passkey signs it.
 * UI and chain access are injected so this file is unit-testable.
 */
import {
  CHANNEL,
  OUR_RANGE,
  SIGNATURE_SCHEME,
  classifyMessage,
  classifyTypedData,
  displayJson,
  isDappMessage,
  messageDigest,
  negotiate,
  normalizeFolder,
  relativeToFolder,
  resolveInFolder,
  signingChallenge,
  typedDataDigest,
  type ConnectorMessage,
  type ErrorCode,
  type Grant,
  type HelloMessage,
  type Org,
  type OrgMember,
  type Profile,
  type ProvenSignature,
  type RequestMessage,
  type ScopeRequest,
  type SignVerdict,
  type TreeEntry,
} from "./protocol.js";
import { grantCovers, type GrantStore } from "./grants.js";
import type { Hex, TypedDataDefinition } from "viem";

export interface SignedIn {
  account: Hex;
  chainId: number;
  chain: "mainnet" | "calibration";
}

export interface ConnectorBackend {
  /** Current sign-in on this browser, without prompting. Null when the user must sign in on ProvenStorage first. */
  signedIn(): Promise<SignedIn | null>;
  list(absolute: string): Promise<Omit<TreeEntry, "path">[]>;
  open(absolute: string): Promise<{ bytes: Uint8Array; mime?: string }>;
  save(absolute: string, bytes: Uint8Array, mime?: string): Promise<{ pieceCid?: string; size: number }>;
  /** Passkey assertion over a 32-byte challenge chosen by the connector (never by the DApp). */
  passkeySign(challenge: Hex): Promise<{ passkey: ProvenSignature["passkey"]; authenticatorData: Hex; clientDataJSON: string; signature: Hex }>;
  profile(account: Hex): Promise<Profile>;
  orgs(account: Hex): Promise<Org[]>;
  members(account: Hex, orgId: string): Promise<OrgMember[]>;
  /** Optional: called once the user approved, to start opening the folders. */
  warm?(): void;
  /** The user's storage account, USDFC and ProvenStorage contracts: typed data bound to these is refused. */
  protectedContracts(): string[];
}

export interface ConnectorUI {
  /** Ask the user to approve (possibly reduced) access. Null = denied. */
  consent(input: { origin: string; appName: string; request: ScopeRequest; account: Hex }): Promise<Omit<Grant, "origin" | "appName" | "grantedAt"> | null>;
  /** Resolves once the user says they finished signing in on ProvenStorage (or rejects if they give up). */
  needSignIn(input: { origin: string; appName: string }): Promise<void>;
  confirmSign(input: { origin: string; kind: "message" | "typedData"; text: string; verdict: SignVerdict }): Promise<boolean>;
  blockedSign(input: { origin: string; kind: "message" | "typedData"; text: string; reasons: string[] }): void;
  connected(grant: Grant, account: Hex): void;
  activity(text: string): void;
  closed(reason: string): void;
}

export interface MessageSource {
  postMessage(message: unknown, targetOrigin: string): void;
}

export class ProvenConnector {
  #origin: string | null = null;
  #version = 0;
  #account: SignedIn | null = null;
  #helloSeen = false;
  #closed = false;

  constructor(
    private readonly opener: MessageSource,
    private readonly self: { origin: string },
    private readonly backend: ConnectorBackend,
    private readonly ui: ConnectorUI,
    private readonly grants: GrantStore,
  ) {}

  /** The DApp origin this connector is bound to (after hello). */
  get peerOrigin(): string | null {
    return this.#origin;
  }

  /** Announce readiness. Carries no data, so "*" is safe; everything after hello goes to the exact origin. */
  announce(): void {
    if (this.#helloSeen || this.#closed) return;
    this.opener.postMessage({ channel: CHANNEL, v: OUR_RANGE.max, kind: "ready", protocol: OUR_RANGE }, "*");
  }

  /** Feed every window "message" event here. */
  async onMessage(event: Pick<MessageEvent, "data" | "origin" | "source">): Promise<void> {
    if (this.#closed) return;
    if (event.source !== (this.opener as unknown)) return;
    if (!isDappMessage(event.data)) return;
    const message = event.data;
    if (message.kind === "hello") {
      if (this.#helloSeen) return; // one DApp per popup; a second hello (e.g. after navigation) is ignored
      this.#helloSeen = true;
      this.#origin = event.origin;
      await this.hello(message);
      return;
    }
    if (event.origin !== this.#origin || !this.#version) return;
    if (message.kind === "bye") {
      if (message.revoke) this.grants.revoke(event.origin);
      this.close(message.revoke ? "This site disconnected and removed its access." : "This site disconnected.");
      return;
    }
    await this.request(message);
  }

  private post(message: Omit<ConnectorMessage, "channel" | "v"> & { v?: number }): void {
    if (!this.#origin) return;
    this.opener.postMessage({ channel: CHANNEL, v: this.#version || OUR_RANGE.max, ...message }, this.#origin);
  }

  private deny(nonce: string, code: ErrorCode, error: string): void {
    this.post({ kind: "denied", nonce, code, error } as never);
  }

  close(reason: string, code: ErrorCode = "closed"): void {
    if (this.#closed) return;
    if (this.#version) this.post({ kind: "closed", code } as never);
    this.#closed = true;
    this.ui.closed(reason);
  }

  private async hello(message: HelloMessage): Promise<void> {
    const origin = this.#origin!;
    const version = negotiate(OUR_RANGE, message.protocol);
    if (version === null) return this.deny(message.nonce, "version_unsupported", `This ProvenStorage connector speaks protocol ${OUR_RANGE.min}–${OUR_RANGE.max}.`);
    if (origin === this.self.origin || origin === "null" || !/^https?:\/\//.test(origin)) return this.deny(message.nonce, "denied", "This origin cannot connect.");
    let request: ScopeRequest;
    try {
      request = {
        folder: normalizeFolder(message.request.folder),
        access: message.request.access === "readwrite" ? "readwrite" : "read",
        profile: Boolean(message.request.profile),
        orgs: Boolean(message.request.orgs),
        sign: Boolean(message.request.sign),
      };
    } catch (error) {
      return this.deny(message.nonce, "bad_request", error instanceof Error ? error.message : "Bad request.");
    }
    const appName = String(message.app?.name ?? "").slice(0, 80) || origin;
    let signedIn = await this.backend.signedIn().catch(() => null);
    while (!signedIn) {
      try {
        await this.ui.needSignIn({ origin, appName });
      } catch {
        return this.deny(message.nonce, "not_signed_in", "The user is not signed in to ProvenStorage.");
      }
      signedIn = await this.backend.signedIn().catch(() => null);
    }
    this.#account = signedIn;
    let grant = this.grants.get(origin);
    if (!grantCovers(grant, request)) {
      const approved = await this.ui.consent({ origin, appName, request, account: signedIn.account });
      if (!approved) return this.deny(message.nonce, "denied", "The user declined.");
      grant = {
        origin,
        appName,
        folder: normalizeFolder(approved.folder),
        access: approved.access === "readwrite" && request.access === "readwrite" ? "readwrite" : "read",
        profile: approved.profile && Boolean(request.profile),
        orgs: approved.orgs && Boolean(request.orgs),
        sign: approved.sign && Boolean(request.sign),
        grantedAt: Date.now(),
      };
      this.grants.put(grant);
    }
    this.#version = version;
    this.post({ kind: "welcome", nonce: message.nonce, version, account: signedIn.account, chainId: signedIn.chainId, chain: signedIn.chain, grant: grant!, connector: { origin: this.self.origin } } as never);
    this.ui.connected(grant!, signedIn.account);
    this.backend.warm?.();
  }

  private async request(message: RequestMessage): Promise<void> {
    const origin = this.#origin!;
    const reply = (result: unknown) => this.post({ kind: "response", id: message.id, ok: true, result } as never);
    const fail = (code: ErrorCode, error: string) => this.post({ kind: "response", id: message.id, ok: false, code, error } as never);
    // Re-read every time: a revoke in another ProvenStorage tab takes effect immediately.
    const grant = this.grants.get(origin);
    if (!grant) {
      fail("revoked", "Access was revoked.");
      this.close("Access was revoked.", "revoked");
      return;
    }
    const account = this.#account!;
    const params = (message.params ?? {}) as Record<string, unknown>;
    try {
      switch (message.method) {
        case "tree.list": {
          const absolute = resolveInFolder(grant.folder, String(params.path ?? "/"));
          const entries = await this.backend.list(absolute).catch((error) => (isNotFound(error) && absolute === grant.folder ? [] : Promise.reject(error)));
          this.ui.activity(`Listed ${absolute}`);
          return reply(entries.map((entry) => ({ ...entry, path: relativeToFolder(grant.folder, joinPath(absolute, entry.name)) })));
        }
        case "tree.open": {
          const absolute = resolveInFolder(grant.folder, String(params.path ?? ""));
          if (absolute === grant.folder) return fail("bad_request", "Open a file, not the folder.");
          const opened = await this.backend.open(absolute);
          this.ui.activity(`Opened ${absolute}`);
          return reply({ path: relativeToFolder(grant.folder, absolute), bytes: opened.bytes, size: opened.bytes.length, ...(opened.mime ? { mime: opened.mime } : {}) });
        }
        case "tree.save": {
          if (grant.access !== "readwrite") return fail("read_only", "This site has read-only access.");
          const absolute = resolveInFolder(grant.folder, String(params.path ?? ""));
          if (absolute === grant.folder) return fail("bad_request", "Save to a file path inside the folder.");
          const bytes = params.bytes;
          if (!(bytes instanceof Uint8Array)) return fail("bad_request", "bytes must be a Uint8Array.");
          if (bytes.length > 64 * 1024 * 1024) return fail("bad_request", "Files over 64 MiB are not supported yet.");
          const mime = typeof params.mime === "string" ? params.mime.slice(0, 120) : undefined;
          this.ui.activity(`Saving ${absolute}…`);
          const saved = await this.backend.save(absolute, bytes, mime);
          this.ui.activity(`Saved ${absolute}`);
          return reply({ path: relativeToFolder(grant.folder, absolute), size: saved.size, ...(saved.pieceCid ? { pieceCid: saved.pieceCid } : {}) });
        }
        case "wallet.signMessage":
        case "wallet.signTypedData": {
          if (!grant.sign) return fail("scope_missing", "This site may not ask for signatures.");
          const kind = message.method === "wallet.signMessage" ? "message" : "typedData";
          let digest: Hex;
          let text: string;
          let verdict: SignVerdict;
          try {
            if (kind === "message") {
              const msg = params.message as string | { raw: Hex };
              verdict = classifyMessage(msg);
              text = typeof msg === "string" ? msg : String(msg?.raw ?? "");
              digest = verdict.level === "block" ? ("0x" as Hex) : messageDigest(msg);
            } else {
              const typedData = params.typedData as TypedDataDefinition;
              verdict = classifyTypedData(typedData, this.backend.protectedContracts());
              text = displayJson(typedData);
              digest = verdict.level === "block" ? ("0x" as Hex) : typedDataDigest(typedData);
            }
          } catch (error) {
            return fail("bad_request", error instanceof Error ? error.message : "Malformed signature request.");
          }
          if (verdict.level === "block") {
            this.ui.blockedSign({ origin, kind, text, reasons: verdict.reasons });
            return fail("blocked_signature", `Refused: ${verdict.reasons.join("; ")}.`);
          }
          const approved = await this.ui.confirmSign({ origin, kind, text, verdict });
          if (!approved) return fail("user_rejected", "The user rejected the signature request.");
          const challenge = signingChallenge({ origin, chainId: account.chainId, account: account.account, kind, digest });
          const signed = await this.backend.passkeySign(challenge);
          const signature: ProvenSignature = {
            scheme: SIGNATURE_SCHEME,
            kind,
            digest,
            origin,
            connectorOrigin: this.self.origin,
            chainId: account.chainId,
            account: account.account,
            challenge,
            ...signed,
          };
          this.ui.activity(`Signed a ${kind === "message" ? "message" : "typed-data request"}`);
          return reply(signature);
        }
        case "profile.get":
          if (!grant.profile) return fail("scope_missing", "This site may not read your profile.");
          return reply(await this.backend.profile(account.account));
        case "orgs.list":
          if (!grant.orgs) return fail("scope_missing", "This site may not read your organizations.");
          return reply(await this.backend.orgs(account.account));
        case "orgs.members":
          if (!grant.orgs) return fail("scope_missing", "This site may not read your organizations.");
          return reply(await this.backend.members(account.account, String(params.orgId ?? "")));
        default:
          return fail("unsupported", "Unknown method.");
      }
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error);
      if (/may not contain|forbidden character|outside the granted folder|absolute path/.test(text)) return fail("forbidden_path", text);
      if (isNotFound(error)) return fail("not_found", "Not found.");
      if (/cancel|NotAllowedError|rejected/i.test(text)) return fail("user_rejected", text);
      return fail("internal", text.slice(0, 300));
    }
  }
}

function isNotFound(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && ((error as { name?: string }).name === "NotFoundError" || /not found|ENOENT|no such/i.test(String((error as { message?: string }).message ?? ""))));
}

function joinPath(dir: string, name: string): string {
  return dir === "/" ? `/${name}` : `${dir}/${name}`;
}
