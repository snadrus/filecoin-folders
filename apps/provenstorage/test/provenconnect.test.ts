import { describe, expect, it, vi } from "vitest";
import { ProvenConnector, type ConnectorBackend, type ConnectorUI } from "../src/provenconnect/connector.js";
import { grantStore } from "../src/provenconnect/grants.js";
import { CHANNEL, signingChallenge } from "../src/provenconnect/protocol.js";

const SELF = "https://cal.scionbase.ai";
const DAPP = "https://dapp.example";
const ACCOUNT = "0x00000000000000000000000000000000000000aa" as const;

function memoryKV() {
  const map = new Map<string, string>();
  return { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v) };
}

function setup(over: Partial<ConnectorBackend> = {}, uiOver: Partial<ConnectorUI> = {}) {
  const sent: { message: any; target: string }[] = [];
  const opener = { postMessage: (message: unknown, target: string) => sent.push({ message, target }) };
  const files = new Map<string, Uint8Array>([["/Apps/Demo/a.txt", new TextEncoder().encode("A")]]);
  const backend: ConnectorBackend = {
    signedIn: async () => ({ account: ACCOUNT, chainId: 314159, chain: "calibration" }),
    list: vi.fn(async () => [{ name: "a.txt", type: "file" as const, size: 1 }]),
    open: vi.fn(async (path: string) => {
      const bytes = files.get(path);
      if (!bytes) throw Object.assign(new Error(`not found: ${path}`), { name: "NotFoundError" });
      return { bytes };
    }),
    save: vi.fn(async (path: string, bytes: Uint8Array) => (files.set(path, bytes), { size: bytes.length, pieceCid: "bafk" })),
    passkeySign: vi.fn(async () => ({ passkey: { credentialId: "c", x: "0x01" as const, y: "0x02" as const }, authenticatorData: "0x00" as const, clientDataJSON: "{}", signature: "0x00" as const })),
    profile: async () => ({ address: ACCOUNT, name: "Andy", hasIdentity: true }),
    orgs: async () => [{ id: "1", name: "Acme", role: "admin" as const, memberCount: 2 }],
    members: async () => [{ address: ACCOUNT, name: "Andy", role: "admin" as const }],
    protectedContracts: () => [ACCOUNT],
    ...over,
  };
  const ui: ConnectorUI = {
    needSignIn: vi.fn(async () => undefined),
    consent: vi.fn(async ({ request }) => ({ folder: request.folder, access: request.access, profile: !!request.profile, orgs: !!request.orgs, sign: !!request.sign })),
    confirmSign: vi.fn(async () => true),
    blockedSign: vi.fn(),
    connected: vi.fn(),
    activity: vi.fn(),
    closed: vi.fn(),
    ...uiOver,
  };
  const grants = grantStore(memoryKV() as never);
  const connector = new ProvenConnector(opener, { origin: SELF }, backend, ui, grants);
  const send = (data: unknown, origin = DAPP, source: unknown = opener) => connector.onMessage({ data, origin, source } as never);
  const hello = (request: Record<string, unknown> = { folder: "/Apps/Demo", access: "readwrite", profile: true, orgs: true, sign: true }) =>
    send({ channel: CHANNEL, v: 1, kind: "hello", nonce: "n1", app: { name: "Demo" }, protocol: { min: 1, max: 1 }, request });
  let next = 0;
  const call = async (method: string, params: Record<string, unknown>, origin = DAPP, source: unknown = opener) => {
    const id = `r${++next}`;
    await send({ channel: CHANNEL, v: 1, kind: "request", id, method, params }, origin, source);
    return sent.find((item) => item.message.kind === "response" && item.message.id === id)?.message;
  };
  return { sent, opener, backend, ui, grants, connector, send, hello, call };
}

describe("libProven connector", () => {
  it("announces readiness without data and answers hello only to the DApp origin", async () => {
    const t = setup();
    t.connector.announce();
    expect(t.sent[0]).toMatchObject({ target: "*", message: { kind: "ready", protocol: { min: 1, max: 1 } } });
    expect(Object.keys(t.sent[0]!.message).sort()).toEqual(["channel", "kind", "protocol", "v"]);
    await t.hello();
    const welcome = t.sent.find((item) => item.message.kind === "welcome")!;
    expect(welcome.target).toBe(DAPP);
    expect(welcome.message).toMatchObject({ nonce: "n1", version: 1, account: ACCOUNT, grant: { origin: DAPP, folder: "/Apps/Demo", access: "readwrite" } });
  });

  it("ignores messages from windows other than its opener and from other origins", async () => {
    const t = setup();
    await t.send({ channel: CHANNEL, v: 1, kind: "hello", nonce: "x", app: { name: "Evil" }, protocol: { min: 1, max: 1 }, request: { folder: "/", access: "readwrite" } }, "https://evil.example", {});
    expect(t.sent).toHaveLength(0);
    await t.hello();
    expect(await t.call("tree.list", { path: "/" }, "https://evil.example")).toBeUndefined();
    expect(await t.call("tree.list", { path: "/" }, DAPP, {})).toBeUndefined();
    expect(t.backend.list).not.toHaveBeenCalled();
    // A second hello (even from the opener after it navigated) cannot rebind the popup.
    await t.send({ channel: CHANNEL, v: 1, kind: "hello", nonce: "n2", app: { name: "Other" }, protocol: { min: 1, max: 1 }, request: { folder: "/", access: "readwrite" } }, "https://other.example");
    expect(t.connector.peerOrigin).toBe(DAPP);
    expect(await t.call("tree.list", { path: "/" })).toMatchObject({ ok: true, result: [{ path: "/a.txt", name: "a.txt" }] });
  });

  it("refuses unsupported protocol versions", async () => {
    const t = setup();
    await t.send({ channel: CHANNEL, v: 9, kind: "hello", nonce: "n9", app: { name: "Future" }, protocol: { min: 9, max: 9 }, request: { folder: "/Apps/F", access: "read" } });
    expect(t.sent.at(-1)!.message).toMatchObject({ kind: "denied", code: "version_unsupported" });
  });

  it("keeps every path inside the granted folder and enforces read-only", async () => {
    const t = setup({}, { consent: vi.fn(async ({ request }) => ({ folder: request.folder, access: "read" as const, profile: false, orgs: false, sign: false })) });
    await t.hello();
    expect(await t.call("tree.open", { path: "/../../Private/secret.txt" })).toMatchObject({ ok: false, code: "forbidden_path" });
    expect(await t.call("tree.open", { path: "a.txt" })).toMatchObject({ ok: true, result: { path: "/a.txt", size: 1 } });
    expect(t.backend.open).toHaveBeenCalledWith("/Apps/Demo/a.txt");
    expect(await t.call("tree.save", { path: "/b.txt", bytes: new Uint8Array([1]) })).toMatchObject({ ok: false, code: "read_only" });
    expect(await t.call("profile.get", {})).toMatchObject({ ok: false, code: "scope_missing" });
    expect(await t.call("wallet.signMessage", { message: "hi" })).toMatchObject({ ok: false, code: "scope_missing" });
  });

  it("saves inside the folder", async () => {
    const t = setup();
    await t.hello();
    expect(await t.call("tree.save", { path: "/notes/b.txt", bytes: new TextEncoder().encode("B"), mime: "text/plain" })).toMatchObject({ ok: true, result: { path: "/notes/b.txt", size: 1, pieceCid: "bafk" } });
    expect(t.backend.save).toHaveBeenCalledWith("/Apps/Demo/notes/b.txt", expect.any(Uint8Array), "text/plain");
  });

  it("revocation takes effect on the next request", async () => {
    const t = setup();
    await t.hello();
    t.grants.revoke(DAPP);
    expect(await t.call("tree.list", {})).toMatchObject({ ok: false, code: "revoked" });
    expect(t.sent.at(-1)!.message).toMatchObject({ kind: "closed", code: "revoked" });
    expect(await t.call("tree.list", {})).toBeUndefined();
  });

  it("refuses permits and transfers without prompting or touching the passkey", async () => {
    const t = setup();
    await t.hello();
    const permit = {
      domain: { name: "USDFC", version: "1", chainId: 314159, verifyingContract: "0xb3042734b608a1B16e9e86B374A3f3e389B4cDf0" },
      types: { Permit: [{ name: "owner", type: "address" }, { name: "spender", type: "address" }, { name: "value", type: "uint256" }, { name: "nonce", type: "uint256" }, { name: "deadline", type: "uint256" }] },
      primaryType: "Permit",
      message: { owner: ACCOUNT, spender: ACCOUNT, value: 1n, nonce: 0n, deadline: 1n },
    };
    expect(await t.call("wallet.signTypedData", { typedData: permit })).toMatchObject({ ok: false, code: "blocked_signature" });
    expect(await t.call("wallet.signMessage", { message: { raw: "0x" + "ab".repeat(32) } })).toMatchObject({ ok: false, code: "blocked_signature" });
    expect(t.ui.confirmSign).not.toHaveBeenCalled();
    expect(t.backend.passkeySign).not.toHaveBeenCalled();
  });

  it("signs approved messages over a connector-built challenge bound to the DApp origin", async () => {
    const t = setup();
    await t.hello();
    const response = await t.call("wallet.signMessage", { message: "Sign in to Demo" });
    expect(response).toMatchObject({ ok: true, result: { scheme: "proven-passkey-v1", origin: DAPP, connectorOrigin: SELF, account: ACCOUNT } });
    const result = response.result;
    expect(t.backend.passkeySign).toHaveBeenCalledWith(signingChallenge({ origin: DAPP, chainId: 314159, account: ACCOUNT, kind: "message", digest: result.digest }));
    expect(t.ui.confirmSign).toHaveBeenCalledWith(expect.objectContaining({ text: "Sign in to Demo" }));
  });

  it("rejected signatures never reach the passkey", async () => {
    const t = setup({}, { confirmSign: vi.fn(async () => false) });
    await t.hello();
    expect(await t.call("wallet.signMessage", { message: "x" })).toMatchObject({ ok: false, code: "user_rejected" });
    expect(t.backend.passkeySign).not.toHaveBeenCalled();
  });

  it("asks the user to sign in first, and reuses an existing grant without a second consent", async () => {
    let signed = false;
    const t = setup({ signedIn: async () => (signed ? { account: ACCOUNT, chainId: 314159, chain: "calibration" as const } : null) }, { needSignIn: vi.fn(async () => void (signed = true)) });
    await t.hello();
    expect(t.ui.needSignIn).toHaveBeenCalledTimes(1);
    expect(t.ui.consent).toHaveBeenCalledTimes(1);
    const again = new ProvenConnector(t.opener, { origin: SELF }, t.backend, t.ui, t.grants);
    await again.onMessage({ data: { channel: CHANNEL, v: 1, kind: "hello", nonce: "n3", app: { name: "Demo" }, protocol: { min: 1, max: 1 }, request: { folder: "/Apps/Demo", access: "read" } }, origin: DAPP, source: t.opener } as never);
    expect(t.ui.consent).toHaveBeenCalledTimes(1);
    expect(t.sent.at(-1)!.message).toMatchObject({ kind: "welcome", nonce: "n3" });
  });

  it("bye with revoke removes the grant", async () => {
    const t = setup();
    await t.hello();
    await t.send({ channel: CHANNEL, v: 1, kind: "bye", revoke: true });
    expect(t.grants.get(DAPP)).toBeNull();
    expect(t.ui.closed).toHaveBeenCalled();
  });
});
