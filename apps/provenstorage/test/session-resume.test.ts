// t204u: Stripe-return toLowerCase race (Fix 1) and fresh-browser sponsored session (Fix 2), against createLiveOnboarding.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getAddress, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

const ACCOUNT = getAddress("0x00000000000000000000000000000000000000aa");
const CAL = 314159;
const INPUT = { chain: "calibration" as const, volumeName: "My Drive", encrypt: false };

const mocks = vi.hoisted(() => ({
  waitForCredit: vi.fn(),
  claimSponsoredSessionKey: vi.fn(),
  findPasskeyAccount: vi.fn(),
  openSponsoredVolume: vi.fn(),
  relayExecute: vi.fn(),
  rememberCheckoutSession: vi.fn(),
  sessionSignerExpiry: vi.fn(),
  waitForReceipt: vi.fn(),
  getExpirations: vi.fn(),
  passkeyAssert: vi.fn(),
}));
vi.mock("@filoz/synapse-core/session-key", async (orig) => ({
  ...(await orig<typeof import("@filoz/synapse-core/session-key")>()),
  getExpirations: mocks.getExpirations,
}));

vi.mock("../src/sponsored.js", async (orig) => ({
  ...(await orig<typeof import("../src/sponsored.js")>()),
  waitForCredit: mocks.waitForCredit,
  creditLooksReady: () => true,
  claimSponsoredSessionKey: mocks.claimSponsoredSessionKey,
  findPasskeyAccount: mocks.findPasskeyAccount,
  openSponsoredVolume: mocks.openSponsoredVolume,
  relayExecute: mocks.relayExecute,
  rememberCheckoutSession: mocks.rememberCheckoutSession,
  sessionSignerExpiry: mocks.sessionSignerExpiry,
  sponsoredCreditStatus: async () => ({ status: "done", account: ACCOUNT, finality: "included" }),
  creditHandoverConfirmed: () => true,
  trackSponsoredOp: () => undefined,
}));
vi.mock("../src/passkey.js", async (orig) => ({
  ...(await orig<typeof import("../src/passkey.js")>()),
  passkeyAssert: mocks.passkeyAssert,
  encodeContractAssertion: () => "0x",
}));
vi.mock("../src/receipt.js", async (orig) => ({
  ...(await orig<typeof import("../src/receipt.js")>()),
  waitForReceipt: mocks.waitForReceipt,
}));
// No real RPC from unit tests: block-number polls fail fast and are ignored.
vi.mock("../src/session.js", async (orig) => ({
  ...(await orig<typeof import("../src/session.js")>()),
  CALIBRATION_RPC: "http://127.0.0.1:1",
}));

const { createLiveOnboarding, PASSKEY_RDNS } = await import("../src/live-onboarding.js");
const { loadSession, savePendingSession, sessionStorageKey, NO_ACCOUNT_ERROR } = await import("../src/onboarding-logic.js");
const { writeNamespacedStorage } = await import("../src/sponsored.js");

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const STOP = "stop-after-open";
let sessionAtOpen: unknown = "unset";

beforeEach(() => {
  vi.stubEnv("VITE_SPONSOR_URL", "https://sponsor.example");
  localStorage.clear();
  window.history.replaceState(null, "", "/");
  for (const fn of Object.values(mocks)) fn.mockReset();
  mocks.waitForCredit.mockResolvedValue({ status: "done", account: ACCOUNT, finality: "sent" });
  mocks.claimSponsoredSessionKey.mockResolvedValue(null);
  mocks.findPasskeyAccount.mockResolvedValue(null);
  mocks.sessionSignerExpiry.mockResolvedValue(0n);
  mocks.waitForReceipt.mockResolvedValue({ status: "success" });
  mocks.passkeyAssert.mockResolvedValue({});
  sessionAtOpen = "unset";
  mocks.openSponsoredVolume.mockImplementation(async (opts: { payer: string }) => {
    sessionAtOpen = loadSession(CAL, opts.payer);
    throw new Error(STOP);
  });
  writeNamespacedStorage("fifolders:passkey", JSON.stringify({ credentialId: "cred-1", x: "0x01", y: "0x02" }));
});
afterEach(() => vi.unstubAllEnvs());

function returnFromStripe() {
  window.history.replaceState(null, "", "/?checkout=success&session_id=cs_test_t204u");
}

describe("Stripe return: no passkey prompt to claim the pool key", () => {
  it("signs /claim-session-key with the browser key named in the checkout, not the passkey", async () => {
    returnFromStripe();
    const pendingKey = generatePrivateKey();
    savePendingSession({ v: 1, chainId: CAL, root: ACCOUNT, privateKey: pendingKey, sessionAddress: privateKeyToAccount(pendingKey).address, expiry: "9999999999" });
    const io = createLiveOnboarding();
    await io.connect({ rdns: PASSKEY_RDNS, chain: "calibration" });
    await io.enter(INPUT).catch(() => undefined);
    expect(mocks.claimSponsoredSessionKey).toHaveBeenCalledTimes(1);
    const signer = mocks.claimSponsoredSessionKey.mock.calls[0]![0] as { auth(chainId: number, action: string, body: Record<string, unknown>): Promise<Record<string, unknown>> };
    const auth = await signer.auth(CAL, "claim-session-key", { session: "cs_test_t204u" });
    expect(auth).toMatchObject({ kind: "session", account: ACCOUNT, key: privateKeyToAccount(pendingKey).address });
  });
});

describe("Fix 1: Sign in clicked while the Stripe return is still settling", () => {
  it("keeps the claimed session key on the paid account when connect() clears payer mid-claim", async () => {
    returnFromStripe();
    const claim = deferred<{ privateKey: Hex; address: string; expiry: string } | null>();
    mocks.claimSponsoredSessionKey.mockReturnValue(claim.promise);
    const io = createLiveOnboarding();
    await io.connect({ rdns: PASSKEY_RDNS, chain: "calibration" });
    const entering = io.enter(INPUT);
    await vi.waitFor(() => expect(mocks.claimSponsoredSessionKey).toHaveBeenCalled());
    // The Sign in click: connect() resets payer to null while the claim is in flight.
    await io.connect({ rdns: PASSKEY_RDNS, chain: "calibration" });
    const key = generatePrivateKey();
    claim.resolve({ privateKey: key, address: privateKeyToAccount(key).address, expiry: "9999999999" });
    await expect(entering).rejects.toThrow(STOP);
    expect(mocks.openSponsoredVolume.mock.calls[0]![0].payer).toBe(ACCOUNT);
    expect(loadSession(CAL, ACCOUNT)?.sessionAddress).toBe(privateKeyToAccount(key).address);
  });

  it("binds the pre-checkout pending key to the paid account instead of throwing toLowerCase on null", async () => {
    returnFromStripe();
    const pendingKey = generatePrivateKey();
    savePendingSession({ v: 1, chainId: CAL, root: ACCOUNT, privateKey: pendingKey, sessionAddress: privateKeyToAccount(pendingKey).address, expiry: "9999999999" });
    const claim = deferred<null>();
    mocks.claimSponsoredSessionKey.mockReturnValue(claim.promise);
    const io = createLiveOnboarding();
    await io.connect({ rdns: PASSKEY_RDNS, chain: "calibration" });
    const entering = io.enter(INPUT);
    await vi.waitFor(() => expect(mocks.claimSponsoredSessionKey).toHaveBeenCalled());
    await io.connect({ rdns: PASSKEY_RDNS, chain: "calibration" });
    claim.resolve(null);
    const error = (await entering.catch((e: unknown) => e)) as Error;
    expect(error.message).toBe(STOP);
    expect(error.message).not.toMatch(/toLowerCase/);
    expect(loadSession(CAL, ACCOUNT)?.sessionAddress).toBe(privateKeyToAccount(pendingKey).address);
  });

  it("does not memoize a failed settle: the next Sign in retries it", async () => {
    returnFromStripe();
    mocks.rememberCheckoutSession.mockImplementationOnce(() => {
      throw new Error("boom");
    });
    const io = createLiveOnboarding();
    await io.connect({ rdns: PASSKEY_RDNS, chain: "calibration" });
    await expect(io.enter(INPUT)).rejects.toThrow("boom");
    await expect(io.enter(INPUT)).rejects.toThrow(STOP);
    expect(mocks.rememberCheckoutSession).toHaveBeenCalledTimes(2);
    expect(mocks.openSponsoredVolume.mock.calls[0]![0].payer).toBe(ACCOUNT);
  });

  it("storage keys with no account are a clear error, not a TypeError", () => {
    expect(() => sessionStorageKey(CAL, null as never)).toThrow(NO_ACCOUNT_ERROR);
    expect(loadSession(CAL, null as never)).toBeNull();
  });
});

describe("Fix 2: fresh browser on an already-paid sponsored account", () => {
  beforeEach(() => mocks.findPasskeyAccount.mockResolvedValue(ACCOUNT));

  it("opening the drive waits for this browser's in-flight authorize instead of failing 'Authorize the session key first'", async () => {
    const execute = deferred<Hex>();
    mocks.relayExecute.mockReturnValue(execute.promise);
    const io = createLiveOnboarding();
    await io.connect({ rdns: PASSKEY_RDNS, chain: "calibration" });
    const authorizing = io.authorize("calibration");
    // Retry / first save join the same registration: one key, one /execute.
    expect(io.authorize("calibration")).toBe(authorizing);
    const entering = io.enter(INPUT);
    await vi.waitFor(() => expect(mocks.relayExecute).toHaveBeenCalledTimes(1));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(mocks.openSponsoredVolume).not.toHaveBeenCalled();
    execute.resolve(`0x${"ab".repeat(32)}`);
    await authorizing;
    await expect(entering).rejects.toThrow(STOP);
    expect(sessionAtOpen).toMatchObject({ root: ACCOUNT, chainId: CAL });
    expect(mocks.relayExecute).toHaveBeenCalledTimes(1);
  });

  it("a failed registration surfaces its own error on the drive, not 'Authorize the session key first'", async () => {
    mocks.relayExecute.mockRejectedValue(new Error("lifetime gas cap reached; a purchase raises it"));
    const io = createLiveOnboarding();
    await io.connect({ rdns: PASSKEY_RDNS, chain: "calibration" });
    const authorizing = io.authorize("calibration");
    authorizing.catch(() => undefined);
    await expect(io.enter(INPUT)).rejects.toThrow(/lifetime gas cap/);
    expect(mocks.openSponsoredVolume).not.toHaveBeenCalled();
  });

  it("same-browser path: a stored key opens at once and never waits on authorize", async () => {
    const key = generatePrivateKey();
    localStorage.setItem(sessionStorageKey(CAL, ACCOUNT), JSON.stringify({ v: 1, chainId: CAL, root: ACCOUNT, privateKey: key, sessionAddress: privateKeyToAccount(key).address, expiry: "9999999999" }));
    mocks.relayExecute.mockReturnValue(new Promise(() => undefined));
    const io = createLiveOnboarding();
    await io.connect({ rdns: PASSKEY_RDNS, chain: "calibration" });
    void io.authorize("calibration", true).catch(() => undefined);
    const started = Date.now();
    await expect(io.enter(INPUT)).rejects.toThrow(STOP);
    expect(Date.now() - started).toBeLessThan(1_000);
  });

  it("keeps the key when the receipt reads as failed but the chain has it registered", async () => {
    mocks.relayExecute.mockResolvedValue(`0x${"cd".repeat(32)}`);
    mocks.waitForReceipt.mockResolvedValue({ status: "reverted" });
    mocks.sessionSignerExpiry.mockResolvedValue(2n ** 40n);
    const io = createLiveOnboarding();
    await io.connect({ rdns: PASSKEY_RDNS, chain: "calibration" });
    await io.authorize("calibration");
    await vi.waitFor(() => expect(mocks.sessionSignerExpiry).toHaveBeenCalled(), { timeout: 8_000 });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(loadSession(CAL, ACCOUNT)).not.toBeNull();
  });

  it("still drops a key the chain never registered", async () => {
    mocks.relayExecute.mockResolvedValue(`0x${"cd".repeat(32)}`);
    mocks.waitForReceipt.mockResolvedValue({ status: "reverted" });
    const io = createLiveOnboarding();
    await io.connect({ rdns: PASSKEY_RDNS, chain: "calibration" });
    await io.authorize("calibration");
    await vi.waitFor(() => expect(loadSession(CAL, ACCOUNT)).toBeNull(), { timeout: 8_000 });
  });

  it("keeps the key when /execute broadcast it but the client saw an ordinary error", async () => {
    mocks.relayExecute.mockRejectedValue(new Error("Failed to fetch"));
    mocks.sessionSignerExpiry.mockResolvedValue(2n ** 40n);
    const io = createLiveOnboarding();
    await io.connect({ rdns: PASSKEY_RDNS, chain: "calibration" });
    await io.authorize("calibration");
    expect(loadSession(CAL, ACCOUNT)).not.toBeNull();
  });
});

describe("Preprocessing session key: handed to the paid-up browser and used by the first save", () => {
  it("claims the key Preprocessing registered, stores it under the same storage key, and the first save adds no session key", async () => {
    returnFromStripe();
    const poolKey = generatePrivateKey();
    const poolAddress = privateKeyToAccount(poolKey).address;
    const nowSec = Math.floor(Date.now() / 1000);
    const expiry = String(nowSec + 7 * 24 * 3600);
    mocks.claimSponsoredSessionKey.mockResolvedValue({ privateKey: poolKey, address: poolAddress, expiry });
    // Preprocessing (installPoolSession) already logged this key in on chain, before any payment.
    mocks.getExpirations.mockImplementation(async (_client: unknown, input: { permissions: string[] }) => Object.fromEntries(input.permissions.map((permission) => [permission, BigInt(expiry)])));
    let opened: { wrapStorage(storage: unknown): { put(data: Uint8Array, options?: object): Promise<unknown> } } | undefined;
    mocks.openSponsoredVolume.mockImplementation(async (opts: typeof opened & { payer: string }) => {
      opened = opts;
      throw new Error(STOP);
    });
    const io = createLiveOnboarding();
    await io.connect({ rdns: PASSKEY_RDNS, chain: "calibration" });
    await io.enter(INPUT).catch(() => undefined);

    // Handover: the claimed key is this browser's session, under the unchanged storage key; nothing else was generated.
    expect(mocks.claimSponsoredSessionKey).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(sessionStorageKey(CAL, ACCOUNT))).toBeTruthy();
    const stored = loadSession(CAL, ACCOUNT);
    expect(stored).toMatchObject({ sessionAddress: poolAddress, expiry, root: ACCOUNT });
    expect(stored?.privateKey).toBe(poolKey);

    // First save: the add-pieces gate sees the key registered and lets it through with no registration and no prompt.
    let beforeAdd: (() => Promise<void>) | undefined;
    const storage = opened!.wrapStorage({
      async put(_data: Uint8Array, options?: { beforeAdd?: () => Promise<void> }) {
        beforeAdd = options?.beforeAdd;
        return { pieceCid: "bafy", size: 1 };
      },
      async get() {
        return new Uint8Array();
      },
    });
    await storage.put(new Uint8Array([1]), {});
    expect(beforeAdd).toBeTypeOf("function");
    await beforeAdd!();
    expect(mocks.relayExecute).not.toHaveBeenCalled(); // no Execute(addSessionKey) relayed
    expect(mocks.passkeyAssert).not.toHaveBeenCalled(); // no passkey prompt to authorize a key
    expect(loadSession(CAL, ACCOUNT)?.sessionAddress).toBe(poolAddress); // still the pool key
  });
});
