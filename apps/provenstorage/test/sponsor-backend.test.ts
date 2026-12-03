// @vitest-environment node
import { webcrypto } from "node:crypto";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { bytesToHex, decodeFunctionData, encodeFunctionData, getAddress, hashTypedData, keccak256, parseAbi, toHex, type Address, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { verifyAuth, requestDigest } from "../sponsor/auth.js";
import { RateLimiter } from "../sponsor/ratelimit.js";
import { createSponsor, type SponsorConfig } from "../sponsor/server.js";
import { type AlertThresholds } from "../sponsor/balance-alerts.js";
import { DEFAULT_PRICING, creditFor, minChargeCents, poolTopUp, pricingFromEnv, stripeFeeModelCents, usdfcForCents } from "../sponsor/pricing.js";
import { isPoolPlaceholderMetadata, parseDatasetRequestMetadata, poolPrivateMetadata } from "../sponsor/private-dataset.js";
import { folderRegistryV2Abi } from "fil-folders";
import { lockedAccountAbi, lockedFactoryAbi } from "../src/sponsored-abi.js";
import { assertLivemode, assertStripeMode, assertStripeObjectMode, assertStripeSecrets, stripeSignatureHeader, verifyStripeSignature } from "../sponsor/stripe.js";
import { POOL_SESSION_MIN_SEC, POOL_SESSION_TTL_SEC, assertBodyMatchesNetwork, validateConfig } from "../sponsor/core.js";
import { DEMO_PRIMER_CHECKOUT_PATH, DEMO_PRIMER_SLUG } from "../sponsor/demo-primer.js";
import { networkEnv, sponsorNetworkForRequest, sponsorPathForRequest } from "../sponsor/network-route.js";
import { derToRS, encodeContractAssertion } from "../src/passkey.js";
import { passkeySponsorSigner, sessionSponsorSigner, sponsorRequestTyped, walletSponsorSigner } from "../src/sponsored.js";

const CHAIN_ID = 314159;
const WHSEC = "whsec_test_local";
const FACTORY = getAddress("0x00000000000000000000000000000000000000fa");
const now = () => Math.floor(Date.now() / 1000);
const REGISTRY = getAddress("0x00000000000000000000000000000000000000e1");
const COMMIT_DATA = encodeFunctionData({ abi: folderRegistryV2Abi, functionName: "commit", args: [`0x${"11".repeat(32)}`, `0x${"22".repeat(32)}`, `0x${"33".repeat(34)}`, 0n] as never });

describe("stripe webhook signatures", () => {
  const payload = JSON.stringify({ id: "evt_1" });
  it("accepts a valid v1 signature and rejects tampering, wrong secret, staleness", () => {
    expect(() => verifyStripeSignature(payload, stripeSignatureHeader(payload, WHSEC), WHSEC)).not.toThrow();
    expect(() => verifyStripeSignature(`${payload} `, stripeSignatureHeader(payload, WHSEC), WHSEC)).toThrow(/mismatch/);
    expect(() => verifyStripeSignature(payload, stripeSignatureHeader(payload, "whsec_other"), WHSEC)).toThrow(/mismatch/);
    expect(() => verifyStripeSignature(payload, stripeSignatureHeader(payload, WHSEC, now() - 3600), WHSEC)).toThrow(/tolerance/);
    expect(() => verifyStripeSignature(payload, undefined, WHSEC)).toThrow(/missing/);
  });
  it("pins test keys to Calibration and live keys to mainnet", () => {
    expect(() => assertStripeMode("sk_test_x", "calibration")).not.toThrow();
    expect(() => assertStripeMode("sk_live_x", "calibration")).toThrow();
    expect(() => assertStripeMode("sk_test_x", "mainnet")).toThrow();
    expect(() => assertStripeMode("sk_live_x", "mainnet")).not.toThrow();
    expect(() => assertStripeSecrets("sk_test_x", "whsec_test", "calibration")).not.toThrow();
    expect(() => assertStripeSecrets("sk_live_x", "whsec_live", "mainnet")).not.toThrow();
    expect(() => assertStripeSecrets("sk_test_x", "sk_test_x", "calibration")).toThrow(/whsec_/);
    expect(() => assertStripeSecrets(undefined, undefined, "mainnet")).toThrow(/WEBHOOK_SECRET/);
    expect(() => assertLivemode(false, "calibration")).not.toThrow();
    expect(() => assertLivemode(true, "calibration")).toThrow(/livemode/);
    expect(() => assertLivemode(false, "mainnet")).toThrow(/livemode/);
    expect(() => assertLivemode(true, "mainnet")).not.toThrow();
    expect(() => assertStripeObjectMode({ id: "cs_test_abc", livemode: false }, "calibration")).not.toThrow();
    expect(() => assertStripeObjectMode({ id: "cs_test_abc", livemode: false }, "mainnet")).toThrow();
    expect(() => assertStripeObjectMode({ id: "cs_live_abc", livemode: true }, "calibration")).toThrow();
  });
  it("converts cents to USDFC", () => {
    expect(usdfcForCents(500, "1")).toBe(5n * 10n ** 18n);
    expect(usdfcForCents(250, "0.5")).toBe(125n * 10n ** 16n);
    expect(usdfcForCents(-5, "1")).toBe(0n);
  });
});

async function passkey() {
  const pair = await webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const raw = new Uint8Array(await webcrypto.subtle.exportKey("raw", pair.publicKey));
  const x = bytesToHex(raw.slice(1, 33));
  const y = bytesToHex(raw.slice(33, 65));
  const assert = async (challenge: Hex, opts: { type?: string } = {}) => {
    const clientDataJSON = JSON.stringify({ type: opts.type ?? "webauthn.get", challenge: Buffer.from(challenge.slice(2), "hex").toString("base64url"), origin: "http://localhost" });
    const authenticatorData = new Uint8Array(37);
    authenticatorData[32] = 0x05;
    const clientHash = new Uint8Array(await webcrypto.subtle.digest("SHA-256", new TextEncoder().encode(clientDataJSON)));
    const sig = new Uint8Array(await webcrypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, pair.privateKey, new Uint8Array([...authenticatorData, ...clientHash])));
    return { authenticatorData: bytesToHex(authenticatorData), clientDataJSON, signature: bytesToHex(sig) };
  };
  return { x, y, assert };
}

describe("sponsor request auth", () => {
  const user = privateKeyToAccount(generatePrivateKey());
  const wallet = walletSponsorSigner(user.address, (typed) => user.signTypedData(typed));
  const expiry = async () => BigInt(now() + 3600);

  it("owner wallet: binds action and body; refuses replay, tampering, staleness", async () => {
    const seen = new Map<string, number>();
    const body = { usd: 5, successUrl: "http://localhost/ok", cancelUrl: "http://localhost/no" };
    const auth = await wallet.auth(CHAIN_ID, "checkout", body);
    const identity = await verifyAuth({ chainId: CHAIN_ID, action: "checkout", body: { ...body, auth }, seen, sessionExpiry: expiry });
    expect(identity).toMatchObject({ kind: "eoa", address: user.address });
    await expect(verifyAuth({ chainId: CHAIN_ID, action: "checkout", body: { ...body, auth }, seen, sessionExpiry: expiry })).rejects.toThrow(/replayed/);
    await expect(verifyAuth({ chainId: CHAIN_ID, action: "checkout", body: { ...body, usd: 500, auth }, seen: new Map(), sessionExpiry: expiry })).rejects.toThrow(/bad owner/);
    await expect(verifyAuth({ chainId: CHAIN_ID, action: "dataset", body: { ...body, auth }, seen: new Map(), sessionExpiry: expiry })).rejects.toThrow(/bad owner/);
    const typed = sponsorRequestTyped(CHAIN_ID, "account", {}, BigInt(now() - 3600));
    const stale = { kind: "eoa", address: user.address, issuedAt: typed.message.issuedAt.toString(), signature: await user.signTypedData(typed) };
    await expect(verifyAuth({ chainId: CHAIN_ID, action: "account", body: { auth: stale }, seen, sessionExpiry: expiry })).rejects.toThrow(/stale/);
  });

  it("session key: only while the account lists it", async () => {
    const account = getAddress("0x00000000000000000000000000000000000000aa");
    const signer = sessionSponsorSigner(account, generatePrivateKey());
    const auth = await signer.auth(CHAIN_ID, "dataset", { metadata: {} });
    const ok = await verifyAuth({ chainId: CHAIN_ID, action: "dataset", body: { metadata: {}, auth }, seen: new Map(), sessionExpiry: expiry });
    expect(ok).toMatchObject({ kind: "session", account });
    await expect(verifyAuth({ chainId: CHAIN_ID, action: "dataset", body: { metadata: {}, auth }, seen: new Map(), sessionExpiry: async () => 0n })).rejects.toThrow(/not authorized/);
  });

  it("passkey: WebAuthn assertion over the request digest", async () => {
    const key = await passkey();
    const auth = await passkeySponsorSigner(key, (challenge) => key.assert(challenge)).auth(CHAIN_ID, "account", {});
    expect(await verifyAuth({ chainId: CHAIN_ID, action: "account", body: { auth }, seen: new Map(), sessionExpiry: expiry })).toMatchObject({ kind: "passkey", x: key.x });
    const wrongType = await passkeySponsorSigner(key, (challenge) => key.assert(challenge, { type: "webauthn.create" })).auth(CHAIN_ID, "account", {});
    await expect(verifyAuth({ chainId: CHAIN_ID, action: "account", body: { auth: wrongType }, seen: new Map(), sessionExpiry: expiry })).rejects.toThrow(/passkey/);
    const other = await passkey();
    const forged = { ...(await passkeySponsorSigner(other, (challenge) => other.assert(challenge)).auth(CHAIN_ID, "account", {})), x: key.x, y: key.y };
    await expect(verifyAuth({ chainId: CHAIN_ID, action: "account", body: { auth: forged }, seen: new Map(), sessionExpiry: expiry })).rejects.toThrow(/passkey/);
    expect(requestDigest(CHAIN_ID, "account", {}, 1n)).toBe(hashTypedData(sponsorRequestTyped(CHAIN_ID, "account", {}, 1n)));
  });
});

describe("passkey encoding", () => {
  it("normalizes DER s to low-s and finds clientDataJSON indexes", () => {
    const N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;
    const high = N - 5n;
    const int = (v: bigint) => {
      let hex = v.toString(16);
      if (hex.length % 2) hex = `0${hex}`;
      if (parseInt(hex.slice(0, 2), 16) >= 0x80) hex = `00${hex}`;
      return [0x02, hex.length / 2, ...Buffer.from(hex, "hex")];
    };
    const body = [...int(7n), ...int(high)];
    const { r, s } = derToRS(new Uint8Array([0x30, body.length, ...body]));
    expect(BigInt(r)).toBe(7n);
    expect(BigInt(s)).toBe(5n);
    const json = '{"type":"webauthn.get","challenge":"abc","origin":"x"}';
    const encoded = encodeContractAssertion({ authenticatorData: "0x00", clientDataJSON: json, signature: `0x${"11".repeat(32)}${"22".repeat(32)}` });
    expect(encoded).toContain(json.indexOf('"challenge"').toString(16).padStart(64, "0"));
  });
});

describe("rate limiter", () => {
  it("caps calls per window", () => {
    let t = 0;
    const limiter = new RateLimiter(2, 1000, () => t);
    expect([limiter.take("a"), limiter.take("a"), limiter.take("a"), limiter.take("b")]).toEqual([true, true, false, true]);
    t = 1000;
    expect(limiter.take("a")).toBe(true);
  });
});

describe("pricing", () => {
  const E = 10n ** 16n; // USDFC per cent
  it("credit = charge − Stripe fee − $1.00 reserve − $1.50 creation fee (first purchase), at least 1 USDFC", () => {
    expect(creditFor(DEFAULT_PRICING, { chargeCents: 1000, feeCents: 59, first: true })).toMatchObject({ netCents: 941, reserveCents: 100, setupCents: 150, creditCents: 691, creditUsdfc: 691n * E });
    expect(creditFor(DEFAULT_PRICING, { chargeCents: 500, feeCents: 45, first: true })).toMatchObject({ creditCents: 205 }); // $5 still ≥ 1 USDFC
    expect(creditFor(DEFAULT_PRICING, { chargeCents: 500, feeCents: 45, first: false })).toMatchObject({ reserveCents: 100, setupCents: 0, creditCents: 355 });
    expect(creditFor(DEFAULT_PRICING, { chargeCents: 391, feeCents: 41, first: true }).creditCents).toBe(100);
    expect(creditFor(DEFAULT_PRICING, { chargeCents: 237, feeCents: 37, first: false }).creditCents).toBe(100);
    // A pricier card (fee above the model) still credits 1 USDFC; the shortfall comes out of the reserve.
    expect(creditFor(DEFAULT_PRICING, { chargeCents: 391, feeCents: 50, first: true })).toMatchObject({ creditCents: 100, reserveCents: 91, setupCents: 150 });
  });
  it("minimums (exact): charge − Stripe fee (2.9% + 30¢) ≥ $2.00, + $1.50 creation fee on a first purchase", () => {
    expect(DEFAULT_PRICING).toMatchObject({ minTopUpCents: 500, minFirstCents: 500, minNetCents: 200, reserveCents: 100, minCreditCents: 100, suggestedCents: 500 });
    expect(236 - stripeFeeModelCents(236)).toBe(199);
    expect(390 - stripeFeeModelCents(390) - 150).toBe(199);
    for (let c = DEFAULT_PRICING.minTopUpCents; c <= DEFAULT_PRICING.maxCents; c += 1) expect(c - stripeFeeModelCents(c)).toBeGreaterThanOrEqual(200);
    for (let c = DEFAULT_PRICING.minFirstCents; c <= DEFAULT_PRICING.maxCents; c += 1) {
      const q = creditFor(DEFAULT_PRICING, { chargeCents: c, feeCents: stripeFeeModelCents(c), first: true });
      expect(q.creditCents).toBeGreaterThanOrEqual(100);
      expect(q.reserveCents + q.setupCents).toBe(250); // reserve + creation fee stay whole at the modelled fee
    }
    // configurable; overrides can only raise a minimum
    expect(pricingFromEnv({ SPONSOR_RESERVE_USD: "0.20" })).toMatchObject({ minNetCents: 120, minTopUpCents: 500, minFirstCents: 500 });
    expect(pricingFromEnv({ SPONSOR_MIN_FIRST_USD: "1" }).minFirstCents).toBe(391);
    expect(pricingFromEnv({ SPONSOR_MIN_FIRST_USD: "4" }).minFirstCents).toBe(400);
    expect(pricingFromEnv({ SPONSOR_SUGGESTED_USD: "20" }).suggestedCents).toBe(2000);
    expect(pricingFromEnv({})).toEqual(DEFAULT_PRICING);
  });
  it("pool handover deposits only the credit above the 1 USDFC seed", () => {
    expect(poolTopUp(285n * E, 100n * E)).toBe(185n * E);
    expect(poolTopUp(96n * E, 100n * E)).toBe(0n);
  });
});

describe("sponsor server (fake chain)", () => {
  const E = 10n ** 16n;
  let close: (() => void) | undefined;
  afterEach(() => close?.());

  async function start(opts: { sponsorKey?: Hex; pool?: number; preregSize?: number; preregLive?: boolean; secretKey?: string; webhookSecret?: string; network?: "calibration" | "mainnet"; fetch?: typeof fetch; noStripe?: boolean; poolCare?: { minRunwayDays?: number; topUpMonths?: number; maxAgeDays?: number }; alerts?: AlertThresholds; sendEmail?: false } = {}) {
    const network = opts.network ?? "calibration";
    const chainId = network === "mainnet" ? 314 : CHAIN_ID;
    const webhookSecret = opts.webhookSecret ?? (network === "mainnet" ? "whsec_live_local" : WHSEC);
    const sends: { label: string; to?: Address; data: Hex }[] = [];
    const emails: { to: string; from: string; subject: string; text: string }[] = [];
    const sponsorUsdfc = { value: 10n ** 24n };
    const sponsorFil = { value: 10n ** 20n };
    const payAccounts = new Map<string, readonly [bigint, bigint, bigint, bigint]>();
    const terminated: { account: string; dataSetId: string }[] = [];
    const clock = { value: Date.now() };
    const onChainUnassigned = new Map<string, boolean>();
    const droppedReceipts = new Set<string>();
    const revertedReceipts = new Set<string>();
    const blockTxs: string[] = [];
    const receiptsHidden = { value: false };
    const factoryAccounts = new Set<string>();
    const chainSessions = new Map<string, bigint>();
    const block = { number: 1000n, hash: (`0x${"ab".repeat(32)}`) as Hex };
    const holdInclusion = { value: false };
    const installPoolSessionSupported = { value: true }; // false = the current implementation (no installPoolSession)
    const installSelector = encodeFunctionData({ abi: lockedAccountAbi, functionName: "installPoolSession", args: [`0x${"00".repeat(20)}`, 0n] }).slice(0, 10);
    const predicted = (args: readonly unknown[]) => getAddress(keccak256(toHex(JSON.stringify(args, (_, v) => (typeof v === "bigint" ? v.toString() : v)))).slice(0, 42));
    const pub = {
      async readContract({ functionName, args, address }: { functionName: string; args?: readonly unknown[]; address?: Address }) {
        if (functionName === "predict") return predicted(args!);
        if (functionName === "isAccount") return factoryAccounts.has(String(args?.[0]).toLowerCase());
        if (functionName === "allowance") return 0n;
        if (functionName === "accounts") {
          const owner = String(args?.[1] ?? args?.[0] ?? "").toLowerCase();
          return payAccounts.get(owner) ?? [10n ** 18n, 0n, 0n, 0n];
        }
        if (functionName === "sessionSigners") return chainSessions.get(`${String(address).toLowerCase()}:${String(args?.[0]).toLowerCase()}`) ?? 0n;
        if (functionName === "passkeyX") return `0x${"00".repeat(31)}01` as Hex;
        if (functionName === "nonce") return 0n;
        if (functionName === "executeDigest") return keccak256(toHex(JSON.stringify(args, (_, v) => (typeof v === "bigint" ? v.toString() : v))));
        if (functionName === "isAllowed") return true;
        if (functionName === "balanceOf") return sponsorUsdfc.value;
        if (functionName === "FACTORY") return FACTORY;
        if (functionName === "admin" || functionName === "treasury") return getAddress("0x00000000000000000000000000000000000000bb");
        if (functionName === "unassigned") return onChainUnassigned.get(String(address).toLowerCase()) ?? true;
        if (functionName === "owner") return getAddress(`0x${"0".repeat(40)}`);
        throw new Error(functionName);
      },
      async getBalance() {
        return sponsorFil.value;
      },
      async getTransactionReceipt({ hash }: { hash: Hex }) {
        if (receiptsHidden.value || droppedReceipts.has(hash.toLowerCase())) throw new Error("not found");
        if (revertedReceipts.has(hash.toLowerCase())) return { status: "reverted", transactionHash: hash, logs: [], blockNumber: block.number, blockHash: block.hash };
        return { status: "success", transactionHash: hash, logs: [], blockNumber: block.number, blockHash: block.hash };
      },
      async getBlockNumber() {
        return block.number;
      },
      async getBlock(args?: { blockTag?: string }) {
        if (args?.blockTag === "finalized" || args?.blockTag === "safe") {
          return { number: 0n, hash: (`0x${"00".repeat(32)}`) as Hex, transactions: [] };
        }
        return { number: block.number, hash: block.hash, transactions: blockTxs.slice() };
      },
      async call(args?: { data?: Hex }) {
        if (!installPoolSessionSupported.value && args?.data?.startsWith(installSelector)) throw new Error("execution reverted");
        return { data: "0x" };
      },
      async estimateGas() {
        return 21_000n;
      },
      async estimateFeesPerGas() {
        return { maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, gasPrice: 1n };
      },
    };
    let n = 0;
    const relayer = {
      name: "fake",
      address: getAddress("0x00000000000000000000000000000000000000bb"),
      sent: [] as { label: string; hash: Hex }[],
      async send(call: { label: string; to?: Address; data: Hex }) {
        sends.push(call);
        if (call.data.startsWith("0x") && call.to === FACTORY) {
          const decoded = decodeFunctionData({ abi: lockedFactoryAbi, data: call.data });
          if (decoded.functionName === "createPooled") factoryAccounts.add(predicted([getAddress(`0x${"0".repeat(40)}`), `0x${"0".repeat(64)}`, `0x${"0".repeat(64)}`, ...(decoded.args as readonly unknown[])]).toLowerCase());
          if (decoded.functionName === "create") factoryAccounts.add(predicted(decoded.args as readonly unknown[]).toLowerCase());
        }
        const sentHash = `0x${(++n).toString(16).padStart(64, "0")}` as Hex;
        if (!holdInclusion.value) blockTxs.push(sentHash);
        return sentHash;
      },
      async replace(hash: Hex) {
        const next = `0x${(++n).toString(16).padStart(64, "0")}` as Hex;
        const idx = blockTxs.findIndex((item) => item.toLowerCase() === hash.toLowerCase());
        if (idx >= 0) blockTxs.splice(idx, 1, next);
        else if (!holdInclusion.value) blockTxs.push(next);
        return next;
      },
      async relay(call: { label: string; to?: Address; data: Hex }) {
        if (!installPoolSessionSupported.value && call.data.startsWith(installSelector)) throw new Error("execution reverted");
        const hash = await this.send(call);
        return { status: "success", transactionHash: hash } as never;
      },
    };
    let datasets = 1000;
    const opened: Address[] = [];
    const openedMetadata: Record<string, string>[] = [];
    const sponsor = createSponsor(
      {
        network,
        chainId,
        factory: FACTORY,
        providerId: 2n,
        registry: REGISTRY,
        contracts: { pay: getAddress("0x0000000000000000000000000000000000000001"), usdfc: getAddress("0x0000000000000000000000000000000000000002"), fwss: getAddress("0x0000000000000000000000000000000000000003"), pdp: getAddress("0x0000000000000000000000000000000000000004") },
        pool: { size: opts.pool ?? 0, seedUsdfc: "1", ...(opts.preregSize ? { preregSize: opts.preregSize } : {}), preregLive: opts.preregLive ?? false },
        poolCare: { minRunwayDays: 0, topUpMonths: 3, maxAgeDays: 0, ...opts.poolCare },
        alerts: opts.alerts,
        stripe: opts.noStripe
          ? { allowedOrigins: [] }
          : {
              webhookSecret,
              ...(opts.secretKey ? { secretKey: opts.secretKey } : network === "mainnet" ? { secretKey: "sk_live_test" } : { fake: true }),
              allowedOrigins: ["http://localhost"],
            },
        limits: { executePerMinute: 2, executeIpPerMinute: 1000 },
      },
      {
        pub: pub as never,
        relayer: relayer as never,
        sponsorKey: opts.sponsorKey,
        fetch: opts.fetch,
        now: () => clock.value,
        sendEmail: opts.sendEmail === false ? undefined : opts.alerts?.enabled
          ? async (msg) => {
              emails.push(msg);
              return { channel: "resend" as const };
            }
          : undefined,
        openDataset: async (account, metadata) => {
          opened.push(account);
          openedMetadata.push(metadata);
          return { dataSetId: String(++datasets), txHash: `0x${"d".repeat(64)}` as Hex };
        },
        terminatePoolDataset: async (account, dataSetId) => {
          terminated.push({ account, dataSetId });
          return { hash: `0x${"e".repeat(64)}` as Hex };
        },
      },
    );
    await new Promise<void>((resolve) => sponsor.server.listen(0, "127.0.0.1", resolve));
    close = () => sponsor.server.close();
    const base = `http://127.0.0.1:${(sponsor.server.address() as AddressInfo).port}`;
    const post = async (path: string, body: unknown, headers: Record<string, string> = {}) => {
      const response = await fetch(`${base}${path}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });
      return { status: response.status, json: (await response.json()) as Record<string, unknown> };
    };
    const as = (signer: ReturnType<typeof walletSponsorSigner>) => async (action: string, body: Record<string, unknown>) => post(`/${action}`, { ...body, auth: await signer.auth(chainId, action, body) });
    const pay = async (sessionId: string, identity: string, cents: number) => {
      const raw = JSON.stringify({ id: `evt_${sessionId}`, type: "checkout.session.completed", livemode: network === "mainnet", data: { object: { id: sessionId, payment_status: "paid", currency: "usd", amount_total: cents, payment_intent: `pi_${sessionId}`, metadata: { identity, factory: FACTORY } } } });
      return post("/stripe/webhook", raw, { "stripe-signature": stripeSignatureHeader(raw, webhookSecret) });
    };
    const get = async (path: string) => {
      const response = await fetch(`${base}${path}`);
      return { status: response.status, json: (await response.json()) as Record<string, unknown> };
    };
    return { installPoolSessionSupported, chainSessions, pub, sponsor, sends, post, get, as, pay, opened, openedMetadata, factoryAccounts, sponsorUsdfc, sponsorFil, payAccounts, terminated, clock, onChainUnassigned, droppedReceipts, revertedReceipts, receiptsHidden, blockTxs, block, holdInclusion, relayer, emails, chainId, webhookSecret, network };
  }

  const newUser = () => {
    const key = privateKeyToAccount(generatePrivateKey());
    return { key, id: `eoa:${key.address.toLowerCase()}`, signed: walletSponsorSigner(key.address, (typed) => key.signTypedData(typed)) };
  };
  const checkoutBody = (usd: number) => ({ usd, successUrl: "http://localhost/?checkout=success&session_id={CHECKOUT_SESSION_ID}", cancelUrl: "http://localhost/?checkout=cancel" });

  it("health, pool status, and a clear error while Stripe is not configured", async () => {
    const { sponsor, get, as, pay } = await start({ pool: 1, noStripe: true });
    await sponsor.refillPool();
    expect((await get("/health")).json).toMatchObject({ ok: true, network: "calibration", factory: FACTORY, stripe: { checkout: false, webhook: false }, pool: { target: 1, ready: 1 } });
    expect((await get("/pool")).json).toMatchObject({ counts: { ready: 1 }, entries: [{ status: "ready" }] });
    expect((await get("/pricing")).json).toMatchObject({ minFirstUsd: 5, minTopUpUsd: 5, minNetUsd: 2, reserveUsd: 1, setupFeeUsd: 1.5, minCreditUsd: 1, suggestedUsd: 5 });
    const user = newUser();
    const checkout = await as(user.signed)("checkout", checkoutBody(5));
    expect(checkout).toMatchObject({ status: 503, json: { error: expect.stringMatching(/^Stripe not configured/) } });
    expect((await pay("cs_x", user.id, 500)).status).toBe(503);
  });

  it("pool placeholder metadata is a valid private request and is recognized as a placeholder", async () => {
    const meta = poolPrivateMetadata();
    expect(parseDatasetRequestMetadata(meta)).toEqual({ read: "restricted", "foc/enc": "1" });
    expect(isPoolPlaceholderMetadata(meta)).toBe(false);
    expect(isPoolPlaceholderMetadata({ ...meta, "foc/gkid": "0x706f6f6c2d706c616365686f6c646572", "foc/kc": "v2.706f6f6c2d706c616365686f6c646572" })).toBe(true);
  });

  it("refuses card payments the sponsor wallet could not honor", async () => {
    const { as, sponsorUsdfc, sponsor } = await start({ pool: 0 });
    const user = newUser();
    sponsorUsdfc.value = 2n * 10n ** 18n; // 2 USDFC < $5 − $1.50 creation − $1.00 reserve
    expect(await as(user.signed)("checkout", checkoutBody(5))).toMatchObject({ status: 503, json: { error: expect.stringMatching(/temporarily unavailable.*not been charged/) } });
    expect(Object.keys(sponsor.state.checkouts)).toHaveLength(0);
    sponsorUsdfc.value = 3n * 10n ** 18n;
    expect((await as(user.signed)("checkout", checkoutBody(5.01))).status).toBe(200); // a fresh request (no replay)
  });

  it("pool claim: the browser key named in the owner-signed /checkout may claim (no second passkey prompt); others may not", async () => {
    const { sponsor, post, as, pay } = await start({ pool: 1 });
    await sponsor.refillPool();
    const user = newUser();
    const browserKey = generatePrivateKey();
    const browser = privateKeyToAccount(browserKey).address;
    const checkout = await as(user.signed)("checkout", { ...checkoutBody(5), sessionKey: browser, sessionExpiry: "9999999999" });
    const sessionId = String(checkout.json.id);
    await pay(sessionId, user.id, 500);
    await sponsor.settled();
    const credit = sponsor.state.credits[sessionId]!;
    expect(credit.checkoutKey).toBe(browser);
    const claim = async (key: Hex, account: Address = credit.account!) => {
      const body = { session: sessionId };
      return post("/claim-session-key", { ...body, auth: await sessionSponsorSigner(account, key).auth(CHAIN_ID, "claim-session-key", body) });
    };
    expect((await claim(generatePrivateKey())).status).toBe(401); // any other key
    expect((await claim(browserKey, getAddress("0x00000000000000000000000000000000000000ab"))).status).toBe(401); // wrong account
    // Past auth: this harness has no sponsor wrap key, so the claim itself answers 410/503 (never 401/404).
    expect([410, 503]).toContain((await claim(browserKey)).status);
  });

  it("Preprocessing session key: the spare is built with a wrapped, registered key; the paid-up browser claims it once; no addSessionKey at handover", async () => {
    const sponsorKey = generatePrivateKey();
    const { sponsor, sends, post, as, pay, chainSessions } = await start({ pool: 1, sponsorKey });
    await sponsor.refillPool();
    const [spare] = Object.values(sponsor.state.pool);
    // Preprocessing: the key is generated and registered (installPoolSession → SKR, or prepareSession parked) BEFORE any payment.
    expect(spare!.poolSession).toMatchObject({ installed: expect.stringMatching(/^(skr|parked)$/) });
    const poolAddress = getAddress(spare!.poolSession!.address);
    const preparing = sends.filter((send) => send.label.startsWith("installPoolSession") || send.label.startsWith("prepareSession"));
    expect(preparing.length).toBeGreaterThan(0);
    const prepared = decodeFunctionData({ abi: lockedAccountAbi, data: preparing[0]!.data });
    expect((prepared.args as readonly unknown[])[0]).toBe(poolAddress);
    expect(JSON.stringify(sponsor.state)).not.toMatch(/"privateKey"/); // only the AES-GCM wrapped blob is at rest

    const user = newUser();
    const browserKey = generatePrivateKey();
    const browser = privateKeyToAccount(browserKey).address;
    const checkout = await as(user.signed)("checkout", { ...checkoutBody(5), sessionKey: browser, sessionExpiry: "9999999999" });
    const sessionId = String(checkout.json.id);
    const before = sends.length;
    chainSessions.set(`${spare!.account.toLowerCase()}:${poolAddress.toLowerCase()}`, 9_999_999_999n); // assign's _installInitialSession (or installPoolSession) leaves the key logged in
    await pay(sessionId, user.id, 500);
    await sponsor.settled();
    const credit = sponsor.state.credits[sessionId]!;
    expect(credit.status).toBe("done");
    // The handover hands the user the spare's key (not the browser's, not a freshly minted one) …
    expect(getAddress(credit.sessionKey!)).toBe(poolAddress);
    expect(credit.poolSessionEnc).toBeTruthy();
    // … and registers nothing new: the only relayed call is the one assign tx.
    const handover = sends.slice(before);
    for (const send of handover) {
      const name = send.label.split(" ")[0];
      expect(["assign", "USDFC", "pool"]).toContain(name); // no prepareSession either: Preprocessing already parked this key
      if (send.to === FACTORY) expect(decodeFunctionData({ abi: lockedFactoryAbi, data: send.data }).functionName).not.toBe("addSessionKey");
      expect(send.label).not.toMatch(/addSessionKey|installPoolSession|prepareSession/);
    }

    const claim = async (attempt = 0) => {
      const body = { session: sessionId, attempt }; // distinct body → distinct signed digest (no replay refusal)
      return post("/claim-session-key", { ...body, auth: await sessionSponsorSigner(credit.account!, browserKey).auth(CHAIN_ID, "claim-session-key", body) });
    };
    const claimed = await claim();
    expect(claimed.status).toBe(200);
    expect(getAddress(claimed.json.address as Address)).toBe(poolAddress);
    expect(privateKeyToAccount(claimed.json.privateKey as Hex).address).toBe(poolAddress); // the browser can sign as the registered key
    expect(claimed.json.expiry).toBe(credit.sessionExpiry);
    expect(JSON.stringify(sponsor.state)).not.toContain(String(claimed.json.privateKey)); // never at rest in the clear after the claim
    expect((await claim(1)).status).toBe(410); // one-time
  });

  it("Curio contract: a spare whose key would have under 2 h of life gets no pre-built key, and bind does not hand one over", async () => {
    const sponsorKey = generatePrivateKey();
    const { sponsor, clock } = await start({ pool: 1, sponsorKey });
    await sponsor.refillPool();
    const [spare] = Object.values(sponsor.state.pool);
    const left = Number(spare!.sessionExpiry) - Math.floor(clock.value / 1000);
    expect(left).toBeGreaterThanOrEqual(POOL_SESSION_MIN_SEC); // Preprocessing registers the key with at least 2 h of headroom
    expect(Number(spare!.poolSession!.expiry || spare!.sessionExpiry) - Math.floor(clock.value / 1000)).toBeGreaterThanOrEqual(POOL_SESSION_MIN_SEC);
    expect(POOL_SESSION_MIN_SEC).toBe(7200);
    clock.value += (left - 3600) * 1000; // one hour of life left
    const second = await start({ pool: 1, sponsorKey });
    second.clock.value += (365 * 86400 - 3600) * 1000;
    await second.sponsor.refillPool();
    const [late] = Object.values(second.sponsor.state.pool);
    expect(late!.poolSession).toBeUndefined();
  });

  it("detects installPoolSession: current implementation parks the key, then the cron registers it once the beacon is upgraded", async () => {
    const sponsorKey = generatePrivateKey();
    const { sponsor, sends, installPoolSessionSupported } = await start({ pool: 1, sponsorKey });
    installPoolSessionSupported.value = false; // the live Calibration implementation today
    await sponsor.refillPool();
    const [spare] = Object.values(sponsor.state.pool);
    expect(spare!.poolSession).toMatchObject({ installed: "parked" });
    expect(sends.some((send) => send.label.startsWith("installPoolSession"))).toBe(false); // no reverting tx is sent when unsupported
    expect(sends.some((send) => send.label === `prepareSession ${spare!.account}`)).toBe(true);
    const parkedAddress = spare!.poolSession!.address;
    installPoolSessionSupported.value = true; // Ledger upgradeTo(new implementation) lands
    await sponsor.cronTick();
    const after = sponsor.state.pool[spare!.account]!;
    expect(after.poolSession).toMatchObject({ installed: "skr", address: parkedAddress }); // same key, now registered before purchase
    expect(sends.filter((send) => send.label.startsWith("installPoolSession")).length).toBe(1);
    // 30-day key life, 2 h headroom rule.
    const left = Number(after.poolSession!.expiry) - Math.floor(Date.now() / 1000);
    expect(left).toBeGreaterThanOrEqual(POOL_SESSION_MIN_SEC);
    expect(left).toBeLessThanOrEqual(POOL_SESSION_TTL_SEC);
  });

  it("embedded checkout is opt-in per request: ui_mode=embedded and a client secret; hosted stays the default", async () => {
    const bodies: string[] = [];
    const fetchStripe = (async (url: string, init?: RequestInit) => {
      if (!String(url).includes("/v1/checkout/sessions")) return new Response("{}", { status: 404 });
      const form = String(init?.body ?? "");
      bodies.push(form);
      const embedded = form.includes("ui_mode=embedded");
      return new Response(JSON.stringify({ id: `cs_test_${bodies.length}`, url: embedded ? null : "https://checkout.stripe.com/c/pay/cs_test_x", client_secret: embedded ? "cs_test_secret" : null, livemode: false }), { status: 200 });
    }) as typeof fetch;
    const { as } = await start({ pool: 0, secretKey: "sk_test_x", fetch: fetchStripe });
    const user = newUser();
    const hosted = await as(user.signed)("checkout", checkoutBody(5));
    expect(hosted.status).toBe(200);
    expect(hosted.json.clientSecret).toBeUndefined();
    expect(bodies[0]).not.toContain("ui_mode");
    const embedded = await as(user.signed)("checkout", { ...checkoutBody(6), embedded: true });
    expect(embedded.status).toBe(200);
    expect(embedded.json).toMatchObject({ clientSecret: "cs_test_secret", url: "" });
    expect(bodies[1]).toContain("ui_mode=embedded");
    expect(bodies[1]).not.toContain("success_url");
    // Stripe refusing embedded falls back to the hosted page in the same request (no second owner signature).
    const refusing = (async (url: string, init?: RequestInit) => {
      const form = String(init?.body ?? "");
      if (form.includes("ui_mode=embedded")) return new Response(JSON.stringify({ error: { message: "nope" } }), { status: 400 });
      return fetchStripe(url, init);
    }) as typeof fetch;
    const second = await start({ pool: 0, secretKey: "sk_test_x", fetch: refusing });
    const fallback = await second.as(newUser().signed)("checkout", { ...checkoutBody(5), embedded: true });
    expect(fallback.status).toBe(200);
    expect(fallback.json.clientSecret).toBeUndefined();
    expect(String(fallback.json.url)).toContain("checkout.stripe.com");
  });

  it("warm pool: first purchase hands over a ready account in one assign tx; top-up above the 1 USDFC seed", async () => {
    const { sponsor, sends, post, get, as, pay, opened } = await start({ pool: 1 });
    await sponsor.refillPool();
    const [pooled] = Object.values(sponsor.state.pool);
    expect(pooled).toMatchObject({ status: "ready", privateDataset: true });
    expect(pooled!.dataSetId).toBe("1001");
    expect(sends.map((s) => s.label.split(" ")[0])).toEqual(["pool", "USDFC", "pool"]); // createPooled, approve, seed (openDataset is mocked)

    const user = newUser();
    expect((await post("/checkout", checkoutBody(5))).status).toBe(401);
    const forged = await user.signed.auth(CHAIN_ID, "checkout", checkoutBody(5));
    expect((await post("/checkout", { ...checkoutBody(5), auth: { ...forged, signature: `0x${"11".repeat(65)}` } })).status).toBe(401); // malformed, not 500
    expect((await as(user.signed)("checkout", checkoutBody(4.9))).status).toBe(400); // first-purchase minimum $5
    const checkout = await as(user.signed)("checkout", checkoutBody(5));
    expect(checkout.json).toMatchObject({ first: true });
    const sessionId = String(checkout.json.id);

    const before = sends.length;
    expect((await pay(sessionId, user.id, 500)).json).toMatchObject({ credited: (205n * E).toString() }); // 500 − 45 fee − 100 − 150
    expect((await pay(sessionId, user.id, 500)).json).toMatchObject({ duplicate: true });
    await sponsor.settled();
    const assigns = sends.slice(before).filter((s) => s.label.startsWith("assign"));
    expect(assigns).toHaveLength(1);
    const decoded = decodeFunctionData({ abi: lockedFactoryAbi, data: assigns[0]!.data });
    expect(decoded.args).toEqual([pooled!.account, user.key.address, `0x${"0".repeat(64)}`, `0x${"0".repeat(64)}`, 105n * E]);
    expect(sponsor.state.credits[sessionId]).toMatchObject({ status: "done", path: "pool", depositUsdfc: (105n * E).toString(), feeCents: 45, setupCents: 150, reserveCents: 100 });
    expect(sponsor.state.users[user.id]).toMatchObject({ account: pooled!.account, via: "pool", dataSetId: "1001" });
    expect(sponsor.state.users[user.id]!.privateDataSets).toEqual([expect.objectContaining({ dataSetId: "1001" })]);
    expect(sponsor.state.pool[pooled!.account]!.status).toBe("assigned");

    await sponsor.refillPool(); // refilled in the background after the handover
    expect(Object.values(sponsor.state.pool).filter((e) => e.status === "ready")).toHaveLength(1);
    expect(opened).toHaveLength(2); // spare at build + the replacement spare

    // Top-up: no creation fee, minimum $5, plain deposit. $6 (not $5) so the signed body is not a replay of the first purchase.
    expect((await as(user.signed)("checkout", checkoutBody(4.8))).status).toBe(400);
    const topUp = await as(user.signed)("checkout", checkoutBody(6));
    expect(topUp.json).toMatchObject({ first: false });
    await pay(String(topUp.json.id), user.id, 600);
    await sponsor.settled();
    expect(sponsor.state.credits[String(topUp.json.id)]).toMatchObject({ status: "done", path: "topup", creditCents: 453, reserveCents: 100, setupCents: 0 });
    // Ledger: reserve + creation fee owed to the sponsor.
    expect((await get("/status")).json).toMatchObject({ ledger: { purchases: 2, firstPurchases: 1, reserveUsd: 2, creationFeesUsd: 1.5, owedToSponsorUsd: 3.5 } });
  });

  it("warm pool: a $5 first purchase always tops up (credit 2.05 USDFC, deposit 1.05; never negative)", async () => {
    const { sponsor, sends, as, pay } = await start({ pool: 1 });
    await sponsor.refillPool();
    await sponsor.refillPool(); // no-op on a full pool must not block later refills
    const user = newUser();
    const checkout = await as(user.signed)("checkout", checkoutBody(5));
    await pay(String(checkout.json.id), user.id, 500);
    await sponsor.settled();
    const assign = sends.find((s) => s.label.startsWith("assign"))!;
    expect(decodeFunctionData({ abi: lockedFactoryAbi, data: assign.data }).args[4]).toBe(105n * E);
    expect(sponsor.state.credits[String(checkout.json.id)]).toMatchObject({ path: "pool", creditCents: 205, usdfc: (205n * E).toString(), depositUsdfc: (105n * E).toString() });
    await sponsor.refillPool();
    expect(Object.values(sponsor.state.pool).filter((e) => e.status === "ready")).toHaveLength(1);
  });

  it("Stripe confirmation instantly binds a private spare, grants the session, and /credits is done before assign is sent", async () => {
    const { sponsor, sends, as, pay, get } = await start({ pool: 1 });
    await sponsor.refillPool();
    const sessionKey = generatePrivateKey();
    const session = privateKeyToAccount(sessionKey);
    const user = newUser();
    const checkout = await as(user.signed)("checkout", { ...checkoutBody(5), sessionKey: session.address, sessionExpiry: String(now() + 86_400) });
    const sessionId = String(checkout.json.id);
    // The webhook returns without waiting for chain work; bind + session grant must already be done.
    const paid = await pay(sessionId, user.id, 500);
    expect(paid.json).toMatchObject({ credited: expect.any(String) });
    expect(sponsor.state.users[user.id]).toMatchObject({ via: "pool", dataSetId: "1001" });
    expect(sponsor.state.credits[sessionId]).toMatchObject({ status: "done", path: "pool", account: sponsor.state.users[user.id]!.account });
    expect(["sent", "included", "finalized"]).toContain(sponsor.state.credits[sessionId]!.finality);
    expect((await get(`/credits?session=${sessionId}`)).json).toMatchObject({ status: "done", dataSetId: "1001", account: sponsor.state.users[user.id]!.account });
    // Session token works immediately, even though sessionSigners on the fake chain still returns 0.
    const sess = sessionSponsorSigner(sponsor.state.users[user.id]!.account, sessionKey);
    const ping = await as(sess)("dataset", { metadata: { app: "fifolders", volume: "x", created: "instant" } });
    expect(ping.status).toBe(200);
    expect(ping.json.dataSetId).toBeTruthy();
    expect(ping.json.dataSetId).not.toBe("1001"); // a new public data set, not the pre-made private one
    await sponsor.settled();
    expect(sends.some((s) => s.label.startsWith("assign"))).toBe(true);
  });

  it("a spare built before this change (public data set already on it) is never handed to a buyer", async () => {
    const { sponsor, sends, as, pay } = await start({ pool: 0 });
    const legacy = "0x00000000000000000000000000000000000000A1" as Address;
    sponsor.state.pool[legacy] = { account: legacy, salt: "1", sessionExpiry: String(Math.floor(Date.now() / 1000) + 86_400), status: "ready", hashes: [], factory: sponsor.config.factory, dataSetId: "999", providerId: "2" } as never;
    const user = newUser();
    const checkout = await as(user.signed)("checkout", checkoutBody(5));
    await pay(String(checkout.json.id), user.id, 500);
    await sponsor.settled();
    expect(sponsor.state.users[user.id]).toMatchObject({ via: "create" });
    expect(sponsor.state.users[user.id]!.account).not.toBe(legacy);
    expect(sponsor.state.pool[legacy]!.status).toBe("ready");
    expect(sends.some((s) => s.label.startsWith("assign"))).toBe(false);
  });

  it("a buyer can open private and public data sets in either order after onboarding", async () => {
    const { sponsor, as, pay, opened, openedMetadata } = await start({ pool: 1 });
    await sponsor.refillPool();
    const user = newUser();
    const checkout = await as(user.signed)("checkout", checkoutBody(5));
    await pay(String(checkout.json.id), user.id, 500);
    await sponsor.settled();
    const preMade = sponsor.state.users[user.id]!.dataSetId;
    expect(preMade).toBeTruthy();
    expect(sponsor.state.users[user.id]!.privateDataSets).toHaveLength(1);
    const privateMeta = { app: "fifolders", volume: "My Folders", created: "2026-11-28T00:00:01Z", read: "restricted", "foc/enc": "1", "foc/gkid": `0x${"ab".repeat(16)}`, "foc/kc": `v2.${"cd".repeat(16)}` };
    // A further private request opens another private data set (the pre-made one counts toward the cap).
    const second = await as(user.signed)("dataset", { metadata: privateMeta });
    expect(second.status).toBe(200);
    expect(second.json.dataSetId).not.toBe(preMade);
    expect(openedMetadata.at(-1)).toMatchObject({ read: "restricted" });
    // Settings: a public data set is still creatable afterwards, and carries no private keys.
    const pub = await as(user.signed)("dataset", { metadata: { app: "fifolders", volume: "x", created: "2026-11-28T00:00:02Z" } });
    expect(pub.status).toBe(200);
    expect(pub.json.dataSetId).not.toBe(preMade);
    expect(pub.json.dataSetId).not.toBe(second.json.dataSetId);
    expect(openedMetadata.at(-1)).not.toHaveProperty("read");
    expect(Object.keys(openedMetadata.at(-1)!).sort()).toEqual(["app", "created", "volume"]);
    expect(sponsor.state.users[user.id]).toMatchObject({ dataSetId: pub.json.dataSetId });
    expect(sponsor.state.users[user.id]!.privateDataSets).toHaveLength(2);
  });

  it("empty pool: slow path creates, funds, and opens a dataset", async () => {
    const { sponsor, sends, as, pay, opened } = await start({ pool: 0 });
    const user = newUser();
    const checkout = await as(user.signed)("checkout", checkoutBody(5));
    await pay(String(checkout.json.id), user.id, 500);
    await sponsor.settled();
    expect(sends.map((s) => s.label.split(" ")[0])).toEqual(["create", "USDFC", "credit"]);
    expect(opened).toHaveLength(0); // no data set until the buyer asks (public or private)
    expect(sponsor.state.users[user.id]).toMatchObject({ via: "create" });
    expect(sponsor.state.credits[String(checkout.json.id)]).toMatchObject({ path: "create", depositUsdfc: (205n * E).toString() });
  });

  it("private folders: /dataset opens read=restricted data sets for the caller's own account, and nothing wider", async () => {
    const { sponsor, as, pay, opened, openedMetadata, payAccounts } = await start({ pool: 0 });
    const user = newUser();
    const gkid = `0x${"ab".repeat(16)}`;
    const kc = `v2.${"cd".repeat(16)}`;
    let n = 0; // requests are signed and replay-protected: vary the (ignored) `created` so each one is new
    const fresh = () => `2026-11-28T00:00:${String(n++).padStart(2, "0")}Z`;
    const privateMeta = { app: "fifolders", volume: "My Folders", created: "2026-11-28T00:00:00Z", read: "restricted", "foc/enc": "1", "foc/gkid": gkid, "foc/kc": kc };
    const priv = () => ({ ...privateMeta, created: fresh() });
    // Before any purchase: no account, nothing opened.
    expect((await as(user.signed)("dataset", { metadata: priv() })).status).toBe(402);
    const checkout = await as(user.signed)("checkout", checkoutBody(5));
    await pay(String(checkout.json.id), user.id, 500);
    await sponsor.settled();
    const account = sponsor.state.users[user.id]!.account;
    expect(opened).toHaveLength(0);

    // Public request (the descriptive keys the app always sent): opens the one public data set (on demand).
    expect(await as(user.signed)("dataset", { metadata: { app: "fifolders", volume: "x", created: "y" } })).toMatchObject({ status: 200, json: { dataSetId: "1001" } });
    expect(opened).toHaveLength(1);

    // Private request (legacy clients may still send gkid/kc): those keys are not written.
    const made = await as(user.signed)("dataset", { metadata: priv() });
    expect(made).toMatchObject({ status: 200, json: { dataSetId: "1002" } });
    expect(opened.at(-1)).toBe(account);
    const meta = openedMetadata.at(-1)!;
    expect(meta).toMatchObject({ app: "fifolders", volume: "FiFolders", read: "restricted", "foc/enc": "1" });
    expect(meta["foc/gkid"]).toBeUndefined();
    expect(meta["foc/kc"]).toBeUndefined();
    expect(sponsor.state.users[user.id]!.privateDataSets).toEqual([expect.objectContaining({ dataSetId: "1002" })]);

    // Everything else is still refused: other keys, other values, partial private sets, non-strings, arrays.
    const refused: unknown[] = [
      { ...privateMeta, withCDN: "" },
      { ...privateMeta, "foc/own": user.key.address.toLowerCase() },
      { ...privateMeta, read: "public" },
      { ...privateMeta, read: "Restricted" },
      { ...privateMeta, "foc/enc": "2" },
      { ...privateMeta, "foc/gkid": gkid.toUpperCase().replace("0X", "0x") },
      { ...privateMeta, "foc/gkid": `${gkid}00` },
      { ...privateMeta, "foc/kc": `v1.${"cd".repeat(16)}` },
      { read: "restricted" },
      { app: "fifolders", source: "evil" },
      { withIPFSIndexing: "" },
      { ...privateMeta, volume: "x".repeat(129) },
      { ...privateMeta, created: 5 },
      [privateMeta],
      "read=restricted",
    ];
    for (const metadata of refused) {
      const response = await as(user.signed)("dataset", { metadata });
      expect(response.status, JSON.stringify(metadata)).toBe(400);
    }
    expect(opened).toHaveLength(2);

    // A session key of the same account may ask (same identity rules as before); a stranger has no account.
    const stranger = newUser();
    expect((await as(stranger.signed)("dataset", { metadata: priv() })).status).toBe(402);

    // Capped per account, and still needs funds.
    expect((await as(user.signed)("dataset", { metadata: priv() })).status).toBe(200);
    expect((await as(user.signed)("dataset", { metadata: priv() })).status).toBe(200);
    expect((await as(user.signed)("dataset", { metadata: priv() })).status).toBe(429);
    const broke = newUser();
    const c2 = await as(broke.signed)("checkout", checkoutBody(5));
    await pay(String(c2.json.id), broke.id, 500);
    await sponsor.settled();
    payAccounts.set(sponsor.state.users[broke.id]!.account.toLowerCase(), [0n, 0n, 0n, 0n]);
    expect((await as(broke.signed)("dataset", { metadata: priv() })).status).toBe(402);
  });

  it("a first purchase from a ready pool account needs only the USDFC above its seed", async () => {
    const { as, sponsor, sponsorUsdfc } = await start({ pool: 1 });
    await sponsor.refillPool();
    sponsorUsdfc.value = 16n * 10n ** 17n; // 1.6 USDFC: enough for $5 − $2.50 − 1 USDFC seed, not for $2.50 outright
    expect((await as(newUser().signed)("checkout", checkoutBody(5))).status).toBe(200);
    sponsorUsdfc.value = 14n * 10n ** 17n;
    expect((await as(newUser().signed)("checkout", checkoutBody(5))).status).toBe(503);
  });

  it("trims ready accounts above the pool target back to the sponsor, never one being handed over", async () => {
    const { sponsor, sends, as, pay } = await start({ pool: 2 });
    await sponsor.refillPool();
    // Three extra ready accounts, as after lowering SPONSOR_POOL_SIZE from 5 to 2.
    const template = Object.values(sponsor.state.pool)[0]!;
    for (const i of [1, 2, 3]) {
      const account = getAddress(`0x${String(i).repeat(40)}`);
      sponsor.state.pool[account] = { ...template, account, hashes: [] };
    }
    expect(sponsor.poolStatus().counts).toMatchObject({ target: 2, ready: 5 });
    // A purchase races the trim: it must get a ready account that is not being swept.
    const user = newUser();
    const trimming = sponsor.trimPool();
    await as(user.signed)("checkout", checkoutBody(5));
    await pay("cs_trim_race", user.id, 500);
    const trimmed = await trimming;
    await sponsor.settled();
    const assigned = sponsor.state.credits.cs_trim_race!.account!;
    const swept = trimmed.filter((t) => t.outcome === "swept").map((t) => t.account);
    expect(swept).not.toContain(assigned);
    expect(sends.filter((s) => s.label.startsWith("sweep ")).map((s) => s.label.slice(6))).toEqual(swept);
    for (const account of swept) expect(sponsor.state.pool[account]).toMatchObject({ status: "retired", error: "trimmed: pool above target" });
    await sponsor.trimPool(); // idempotent once at target
    expect(Object.values(sponsor.state.pool).filter((e) => e.status === "ready").length).toBeLessThanOrEqual(2);
    expect(Object.values(sponsor.state.pool).some((e) => e.status === "trimming")).toBe(false);
  });

  it("trims ready accounts from a previous factory so the pool can refill on the current one", async () => {
    const { sponsor } = await start({ pool: 2 });
    await sponsor.refillPool();
    const ready = Object.values(sponsor.state.pool).filter((e) => e.status === "ready");
    expect(ready.length).toBe(2);
    const old = getAddress(`0x${"11".repeat(20)}`);
    for (const entry of ready) entry.factory = old;
    sponsor.config.legacyFactory = old;
    const trimmed = await sponsor.trimPool();
    expect(trimmed).toHaveLength(2);
    for (const entry of ready) {
      expect(sponsor.state.pool[entry.account]).toMatchObject({ status: "retired", error: "trimmed: not on current factory" });
    }
  });

  it("reconciles a pool account stuck in 'assigning' from the chain", async () => {
    const { sponsor, onChainUnassigned } = await start({ pool: 2 });
    await sponsor.refillPool();
    const [landed, lost] = Object.values(sponsor.state.pool);
    const user = newUser();
    Object.assign(landed!, { status: "assigning", assignedTo: user.id });
    Object.assign(lost!, { status: "assigning", assignedTo: newUser().id });
    sponsor.state.credits.cs_stuck = { identity: user.id, chargeCents: 500, feeCents: 45, netCents: 455, reserveCents: 20, setupCents: 150, creditCents: 285, usdfc: "2850000000000000000", depositUsdfc: "0", path: "pool", status: "failed", hashes: [], error: "null round" };
    onChainUnassigned.set(landed!.account.toLowerCase(), false);
    onChainUnassigned.set(lost!.account.toLowerCase(), true);
    const out = await sponsor.reconcileAssigning();
    expect(out).toHaveLength(2);
    expect(sponsor.state.pool[landed!.account]!.status).toBe("assigned");
    expect(sponsor.state.credits.cs_stuck).toMatchObject({ status: "done", account: landed!.account });
    expect(sponsor.state.users[user.id]).toMatchObject({ account: landed!.account, via: "pool" });
    expect(sponsor.state.pool[lost!.account]).toMatchObject({ status: "ready" });
    expect(sponsor.state.pool[lost!.account]!.assignedTo).toBeUndefined();
  });

  it("paid while the sponsor ran dry: parked without sending, shown on /status, delivered by cron once funded", async () => {
    const { sponsor, sends, as, pay, get, sponsorUsdfc } = await start({ pool: 0 });
    const user = newUser();
    expect((await as(user.signed)("checkout", checkoutBody(5))).status).toBe(200);
    sponsorUsdfc.value = 10n ** 17n; // drained between checkout and payment (race)
    await pay("cs_race", user.id, 500);
    await sponsor.settled();
    expect(sponsor.state.credits.cs_race).toMatchObject({ status: "awaiting-funds", paymentIntent: "pi_cs_race", hashes: [] });
    expect(sends).toHaveLength(0);
    const status = (await get("/status")).json as { funds: { level: string }; checkoutOpen: boolean; credits: Record<string, number>; pool: { target: number } };
    expect(status).toMatchObject({ funds: { level: "empty" }, checkoutOpen: false, credits: { "awaiting-funds": 1 }, pool: { target: 0 } });
    expect((await get("/health")).json).toMatchObject({ ok: true, funds: "empty", warnings: expect.arrayContaining([expect.stringMatching(/awaiting sponsor funds/)]) });
    expect((await sponsor.retryAwaiting()).retried).toEqual([]); // still short: stays parked
    expect(sponsor.state.credits.cs_race!.status).toBe("awaiting-funds");
    sponsorUsdfc.value = 10n ** 21n;
    expect((await sponsor.cronTick()).credits.retried).toEqual(["cs_race"]);
    expect(sponsor.state.credits.cs_race).toMatchObject({ status: "done", path: "create" });
    expect((await get("/status")).json).toMatchObject({ funds: { level: "ok" }, checkoutOpen: true, credits: { done: 1 } });
  });

  it("refunds a parked credit through Stripe after refundAfterHours (default 24h)", async () => {
    const calls: { url: string; body?: string; key?: string | null }[] = [];
    const fetchMock = (async (url: string, init?: RequestInit) => {
      calls.push({ url, body: init?.body ? String(init.body) : undefined, key: new Headers(init?.headers).get("idempotency-key") });
      if (url.endsWith("/v1/refunds")) return new Response(JSON.stringify({ id: "re_1", status: "succeeded" }));
      if (init?.method === "POST") return new Response(JSON.stringify({ id: "cs_test_late", url: "https://checkout.stripe.com/c/pay/cs_test_late" }));
      return new Response(JSON.stringify({ id: "cs_test_late", payment_intent: { latest_charge: { balance_transaction: { fee: 45, currency: "usd" } } } }));
    }) as typeof fetch;
    const { sponsor, as, pay, sponsorUsdfc, clock } = await start({ pool: 0, secretKey: "sk_test_x", fetch: fetchMock });
    const user = newUser();
    expect((await as(user.signed)("checkout", checkoutBody(5))).status).toBe(200);
    sponsorUsdfc.value = 0n;
    await pay("cs_test_late", user.id, 500);
    await sponsor.settled();
    expect(sponsor.state.credits.cs_test_late!.status).toBe("awaiting-funds");
    clock.value += 23 * 3600_000;
    expect(await sponsor.retryAwaiting()).toMatchObject({ refunded: [] });
    clock.value += 2 * 3600_000;
    expect(await sponsor.retryAwaiting()).toMatchObject({ refunded: ["cs_test_late"] });
    expect(sponsor.state.credits.cs_test_late).toMatchObject({ status: "refunded", refundId: "re_1" });
    const refund = calls.find((c) => c.url.endsWith("/v1/refunds"))!;
    expect(refund.body).toContain("payment_intent=pi_cs_test_late");
    expect(refund.key).toBe("refund-cs_test_late");
    expect(await sponsor.retryAwaiting()).toMatchObject({ refunded: [], retried: [] }); // once
  });

  describe("pre-registered pool gate (target 5 only once spares can carry a pre-registered key)", () => {
    const readyCount = (h: { sponsor: { state: { pool: Record<string, { status: string }> } } }) => Object.values(h.sponsor.state.pool).filter((e) => e.status === "ready").length;
    it("stays at the base target until preregLive is set", async () => {
      const h = await start({ pool: 2, preregSize: 5, preregLive: false, sponsorKey: generatePrivateKey() });
      expect(h.sponsor.poolTarget()).toBe(2);
      await h.sponsor.refillPool();
      expect(readyCount(h)).toBe(2);
      expect((await h.get("/pool")).json).toMatchObject({ counts: { target: 2 } });
    });
    it("live + upgrade works: retires spares without a pre-registered key first, then fills to 5", async () => {
      const h = await start({ pool: 2, preregSize: 5, preregLive: false, sponsorKey: generatePrivateKey() });
      await h.sponsor.refillPool();
      const old = Object.values(h.sponsor.state.pool).filter((e) => e.status === "ready");
      expect(old).toHaveLength(2);
      for (const e of old) (e as { poolSession?: { installed?: string } }).poolSession = { ...(e as never as { poolSession: object }).poolSession, installed: "parked" } as never;
      h.sponsor.config.pool!.preregLive = true; // operator flips the gate once the upgrade is live
      expect(h.sponsor.poolTarget()).toBe(5);
      await h.sponsor.refillPool();
      const ready = Object.values(h.sponsor.state.pool).filter((e) => e.status === "ready");
      expect(ready).toHaveLength(5);
      expect(ready.every((e) => e.poolSession?.installed === "skr")).toBe(true);
      for (const e of old) expect(h.sponsor.state.pool[e.account]!.status).toMatch(/retired|trimming/);
    });
    it("gate + detection: before the Ledger upgrade the probe is parked (fallback); after it, the cron registers parked spares and the gate sees them as pre-registered", async () => {
      const h = await start({ pool: 2, preregSize: 5, preregLive: false, sponsorKey: generatePrivateKey() });
      h.installPoolSessionSupported.value = false; // live Cal implementation today
      await h.sponsor.refillPool();
      const old = Object.values(h.sponsor.state.pool).filter((e) => e.status === "ready").map((e) => e.account);
      expect(old.every((a) => h.sponsor.state.pool[a]!.poolSession?.installed === "parked")).toBe(true);
      h.sponsor.config.pool!.preregLive = true;
      await h.sponsor.refillPool();
      expect(h.sponsor.poolTarget()).toBe(2); // probe was parked, not pre-registered: stay at the base target, nothing retired
      expect(old.every((a) => h.sponsor.state.pool[a]!.status === "ready")).toBe(true);
      h.installPoolSessionSupported.value = true; // Ledger upgradeTo lands
      await h.sponsor.cronTick(); // parked spares are registered with the same key
      const keyed = Object.values(h.sponsor.state.pool).filter((e) => e.status === "ready" && e.poolSession?.installed === "skr");
      expect(keyed.length).toBeGreaterThanOrEqual(2);
    });
    it("live but the upgrade is not really there: one probe build, nothing retired, stays at the base target", async () => {
      const h = await start({ pool: 2, preregSize: 5, preregLive: false, sponsorKey: generatePrivateKey() });
      await h.sponsor.refillPool();
      const old = Object.values(h.sponsor.state.pool).filter((e) => e.status === "ready").map((e) => e.account);
      const relay = h.relayer.relay.bind(h.relayer);
      h.relayer.relay = (async (call: { label: string }) => {
        if (call.label.startsWith("installPoolSession")) throw new Error("function not found");
        return relay(call as never);
      }) as never;
      for (const a of old) h.sponsor.state.pool[a]!.poolSession = { ...h.sponsor.state.pool[a]!.poolSession!, installed: "parked" };
      h.sponsor.config.pool!.preregLive = true;
      await h.sponsor.refillPool();
      await h.sponsor.refillPool();
      expect(old.every((a) => h.sponsor.state.pool[a]!.status === "ready")).toBe(true);
      expect(h.sponsor.poolTarget()).toBe(2);
      expect(Object.keys(h.sponsor.state.pool)).toHaveLength(3); // exactly one probe, not a loop
    });
  });

  describe("automatic retry of paid credits that ended failed", () => {
    async function paidThenFailed(opts: { fetch?: typeof fetch; secretKey?: string } = {}) {
      const h = await start({ pool: 0, ...opts });
      const user = newUser();
      expect((await h.as(user.signed)("checkout", checkoutBody(5))).status).toBe(200);
      const send = h.relayer.send.bind(h.relayer);
      let failing = true;
      h.relayer.send = (async (call: never) => {
        if (failing) throw new Error("rpc: temporarily unavailable");
        return send(call);
      }) as never;
      await h.pay("cs_test_fail", user.id, 500);
      await h.sponsor.settled();
      expect(h.sponsor.state.credits.cs_test_fail).toMatchObject({ status: "failed", paymentIntent: "pi_cs_test_fail" });
      return { ...h, user, heal: () => { failing = false; } };
    }

    it("retries with backoff, credits exactly once, and stops once done", async () => {
      const h = await paidThenFailed();
      const sentBefore = h.sends.length;
      expect(await h.sponsor.retryFailedCredits()).toMatchObject({ retried: ["cs_test_fail"] }); // still broken: fails again
      expect(h.sponsor.state.credits.cs_test_fail).toMatchObject({ status: "failed", retries: 1 });
      expect(await h.sponsor.retryFailedCredits()).toMatchObject({ retried: [] }); // backing off
      h.heal();
      expect((await h.sponsor.retryFailedCredits()).retried).toEqual([]); // still inside the backoff window
      h.clock.value += 31 * 60_000;
      expect((await h.sponsor.retryFailedCredits()).retried).toEqual(["cs_test_fail"]);
      expect(h.sponsor.state.credits.cs_test_fail).toMatchObject({ status: "done", path: "create" });
      expect(h.sends.length).toBeGreaterThan(sentBefore);
      const after = h.sends.length;
      h.clock.value += 31 * 60_000;
      expect(await h.sponsor.retryFailedCredits()).toMatchObject({ retried: [], delivered: [] });
      expect(h.sends).toHaveLength(after); // done credits are never touched again
      expect(h.sends.filter((s) => s.label.startsWith("create")).length).toBe(1);
    });

    it("gives up after the retry cap and leaves it failed", async () => {
      const h = await paidThenFailed();
      for (let i = 0; i < 12; i++) {
        h.clock.value += 31 * 60_000;
        await h.sponsor.retryFailedCredits();
      }
      expect(h.sponsor.state.credits.cs_test_fail).toMatchObject({ status: "failed", retries: 8 });
      h.clock.value += 31 * 60_000;
      expect((await h.sponsor.retryFailedCredits()).exhausted).toEqual(["cs_test_fail"]);
      expect(h.sponsor.hasRetryableFailedCredits()).toBe(false);
    });

    it("never retries a payment Stripe shows as refunded: marks it refunded, nothing sent", async () => {
      const fetchMock = (async (url: string, init?: RequestInit) => {
        if (url.includes("/v1/payment_intents/")) return new Response(JSON.stringify({ id: "pi_cs_test_fail", latest_charge: { amount_refunded: 500 } }));
        if (init?.method === "POST") return new Response(JSON.stringify({ id: "cs_test_fail", url: "https://checkout.stripe.com/c/pay/cs_test_fail" }));
        return new Response(JSON.stringify({ id: "cs_test_fail", payment_intent: { latest_charge: { balance_transaction: { fee: 45, currency: "usd" } } } }));
      }) as typeof fetch;
      const h = await paidThenFailed({ secretKey: "sk_test_x", fetch: fetchMock });
      h.heal();
      const sent = h.sends.length;
      expect(await h.sponsor.retryFailedCredits()).toMatchObject({ refunded: ["cs_test_fail"], retried: [] });
      expect(h.sponsor.state.credits.cs_test_fail).toMatchObject({ status: "refunded" });
      expect(h.sends).toHaveLength(sent);
      expect(await h.sponsor.retryFailedCredits()).toMatchObject({ refunded: [], retried: [] });
    });

    it("does not retry an unpaid/disputed credit or one that already has a refund", async () => {
      const h = await start({ pool: 0 });
      const base = { identity: newUser().id, chargeCents: 500, feeCents: 45, netCents: 455, reserveCents: 20, setupCents: 150, creditCents: 285, usdfc: "2850000000000000000", depositUsdfc: "0", status: "failed" as const, hashes: [] as never[], error: "x" };
      h.sponsor.state.credits.cs_nopay = { ...base } as never;
      h.sponsor.state.credits.cs_disputed = { ...base, paymentIntent: "pi_d", disputed: { type: "dispute", at: "now" } } as never;
      h.sponsor.state.credits.cs_refunded = { ...base, paymentIntent: "pi_r", refundId: "re_1" } as never;
      expect(await h.sponsor.retryFailedCredits()).toMatchObject({ retried: [], delivered: [], refunded: [], exhausted: [] });
      expect(h.sends).toHaveLength(0);
    });

    it("runs from the cron tick", async () => {
      const h = await paidThenFailed();
      h.heal();
      h.clock.value += 31 * 60_000;
      expect((await h.sponsor.cronTick()).failedCredits.retried).toEqual(["cs_test_fail"]);
      expect(h.sponsor.state.credits.cs_test_fail!.status).toBe("done");
    });
  });

  it("pool refill pauses rather than spending owed USDFC", async () => {
    const { sponsor, sends, sponsorUsdfc } = await start({ pool: 3 });
    sponsorUsdfc.value = 5n * 10n ** 17n; // 0.5 USDFC < 1 USDFC seed
    await sponsor.refillPool();
    expect(sends).toHaveLength(0);
    sponsorUsdfc.value = 10n ** 21n;
    await sponsor.refillPool();
    expect(sponsor.poolStatus().counts).toMatchObject({ target: 3, ready: 3 });
  });

  it("real Stripe keys: fee comes from the charge's balance transaction", async () => {
    const calls: string[] = [];
    const fetchMock = (async (url: string, init?: RequestInit) => {
      calls.push(`${init?.method ?? "GET"} ${url}`);
      if (init?.method === "POST") return new Response(JSON.stringify({ id: "cs_test_real", url: "https://checkout.stripe.com/c/pay/cs_test_real" }));
      return new Response(JSON.stringify({ id: "cs_test_real", payment_intent: { latest_charge: { balance_transaction: { fee: 175, currency: "usd" } } } }));
    }) as typeof fetch;
    const { sponsor, as, pay } = await start({ pool: 0, secretKey: "sk_test_x", fetch: fetchMock });
    const user = newUser();
    const checkout = await as(user.signed)("checkout", checkoutBody(10));
    expect(checkout.json).toMatchObject({ id: "cs_test_real", first: true });
    expect(calls[0]).toBe("POST https://api.stripe.com/v1/checkout/sessions");
    await pay("cs_test_real", user.id, 1000);
    await sponsor.settled();
    expect(calls[1]).toContain("expand[]=payment_intent.latest_charge.balance_transaction");
    expect(sponsor.state.credits.cs_test_real).toMatchObject({ feeCents: 175, netCents: 825, creditCents: 575 });
  });

  it("relays only to paid factory accounts, rate limited per account", async () => {
    const { sponsor, post, as, pay } = await start({ pool: 2 });
    await sponsor.refillPool();
    const [spare] = Object.values(sponsor.state.pool).map((entry) => entry.account);
    const exec = (to: Address, target: Address = to) => ({ account: to, target, value: "0", data: COMMIT_DATA, nonce: "0", deadline: String(now() + 60), signature: `0x${"11".repeat(65)}` });
    expect((await post("/execute", exec(getAddress("0x00000000000000000000000000000000000000cc")))).status).toBe(404);
    // C2: a factory account nobody paid for gets no sponsored gas.
    expect((await post("/execute", exec(spare!))).status).toBe(403);
    const user = newUser();
    const checkout = await as(user.signed)("checkout", checkoutBody(5));
    await pay(String(checkout.json.id), user.id, 500);
    await sponsor.settled();
    const account = sponsor.state.credits[String(checkout.json.id)]!.account!;
    expect((await post("/execute", exec(account, REGISTRY))).status).toBe(200);
    expect((await post("/execute", exec(account, REGISTRY))).status).toBe(200);
    expect((await post("/execute", exec(account, REGISTRY))).status).toBe(429);
  });


  describe("GEL-11: session key grants (R-SESSION-01)", () => {
    const sessionExec = async (account: Address, signer: ReturnType<typeof privateKeyToAccount>, nonce = 1) => {
      const target = REGISTRY;
      const args = [target, 0n, COMMIT_DATA, BigInt(nonce), BigInt(now() + 600)] as const;
      const digest = keccak256(toHex(JSON.stringify(args, (_, v) => (typeof v === "bigint" ? v.toString() : v))));
      const signature = await signer.sign({ hash: digest });
      return { account, target, value: "0", data: COMMIT_DATA, nonce: String(nonce), deadline: String(args[4]), signature };
    };
    const addKeyData = (key: Address, expiry: number) => encodeFunctionData({ abi: lockedAccountAbi, functionName: "addSessionKey", args: [key, BigInt(expiry)] });
    async function paidAccount(h: Awaited<ReturnType<typeof start>>) {
      await h.sponsor.refillPool();
      const user = newUser();
      const checkout = await h.as(user.signed)("checkout", checkoutBody(10));
      await h.pay(String(checkout.json.id), user.id, 1000);
      await h.sponsor.settled();
      return { user, account: h.sponsor.state.credits[String(checkout.json.id)]!.account! };
    }

    it("passkey-signed addSessionKey returns the hash at once, grants the key off-chain and lands it in the background", async () => {
      const h = await start({ pool: 1 });
      const { user, account } = await paidAccount(h);
      const key = privateKeyToAccount(generatePrivateKey());
      const expiry = now() + 3600;
      h.receiptsHidden.value = true; // the chain is slow: the call must not wait for it
      (h.pub as { estimateGas: () => Promise<bigint> }).estimateGas = async () => { throw new Error("eth_estimateGas takes ~50s on Glif for a passkey addSessionKey: must not run"); };
      const started = Date.now();
      const res = await h.post("/execute", { account, target: account, value: "0", data: addKeyData(key.address, expiry), nonce: "1", deadline: String(now() + 600), signature: "0x1234" });
      expect(res.status).toBe(200);
      expect(Date.now() - started).toBeLessThan(2_000);
      expect(res.json.hash).toMatch(/^0x[0-9a-f]{64}$/);
      expect(h.sponsor.state.users[user.id]!.grantedSessions![key.address.toLowerCase()]).toMatchObject({ status: "pending", expiry: String(expiry), hash: res.json.hash, account });
    });

    it("an off-chain granted key is refused session /execute until it lands (429 session_registering), then relays", async () => {
      const h = await start({ pool: 1 });
      const { user, account } = await paidAccount(h);
      const key = privateKeyToAccount(generatePrivateKey());
      const grants = (h.sponsor.state.users[user.id]!.grantedSessions = {});
      (grants as Record<string, unknown>)[key.address.toLowerCase()] = { expiry: String(now() + 3600), at: h.clock.value, status: "pending", account };
      const blocked = await h.post("/execute", await sessionExec(account, key));
      expect(blocked.status).toBe(429);
      expect(blocked.json).toMatchObject({ code: "session_registering" });
      h.clock.value += 61_000;
      h.chainSessions.set(`${account.toLowerCase()}:${key.address.toLowerCase()}`, BigInt(now() + 3600));
      const second = await h.post("/execute", await sessionExec(account, key, 2));
      expect(second).toMatchObject({ status: 200 });
    });

    it("R-PERF-05: a session-signed registry commit is sized without eth_estimateGas and answers at broadcast", async () => {
      const h = await start({ pool: 1 });
      const { account } = await paidAccount(h);
      const key = privateKeyToAccount(generatePrivateKey());
      let estimates = 0;
      const estimate = h.pub.estimateGas.bind(h.pub);
      h.pub.estimateGas = async () => ((estimates += 1), estimate());
      const commit = COMMIT_DATA;
      const target = REGISTRY;
      const args = [target, 0n, commit, 1n, BigInt(now() + 600)] as const;
      const digest = keccak256(toHex(JSON.stringify(args, (_, v) => (typeof v === "bigint" ? v.toString() : v))));
      const signature = await key.sign({ hash: digest });
      const before = h.sends.length;
      const res = await h.post("/execute", { account, target, value: "0", data: commit, nonce: "1", deadline: String(args[4]), signature });
      expect(res.status).toBe(200);
      expect(res.json).toMatchObject({ status: "sent", txHash: res.json.hash });
      expect(estimates).toBe(0);
      expect(h.sends.slice(before).some((send) => (send as { gas?: bigint }).gas === 78_000_000n)).toBe(true);
    });

    describe("session /execute policy (no lifetime gas cap)", () => {
      const FWSS_TEST = getAddress("0x0000000000000000000000000000000000000003");
      const USDFC_TEST = getAddress("0x0000000000000000000000000000000000000002");
      const PAY_TEST = getAddress("0x0000000000000000000000000000000000000001");
      const RANDOM = getAddress("0x00000000000000000000000000000000000000ee");
      const TERMINATE = encodeFunctionData({ abi: parseAbi(["function terminateService(uint256)"]), functionName: "terminateService", args: [7n] });
      const TRANSFER = encodeFunctionData({ abi: parseAbi(["function transfer(address,uint256)"]), functionName: "transfer", args: [`0x${"bb".repeat(20)}`, 1n] });
      const APPROVE = encodeFunctionData({ abi: parseAbi(["function approve(address,uint256)"]), functionName: "approve", args: [`0x${"bb".repeat(20)}`, 1n] });
      const ADD_KEY = encodeFunctionData({ abi: lockedAccountAbi, functionName: "addSessionKey", args: [`0x${"cc".repeat(20)}`, BigInt(now() + 3600)] as never });
      let nonceSeed = 100;
      const call = async (h: Awaited<ReturnType<typeof start>>, account: Address, key: ReturnType<typeof privateKeyToAccount>, target: Address, data: Hex, value = 0n) => {
        const nonce = (nonceSeed += 1);
        const args = [target, value, data, BigInt(nonce), BigInt(now() + 600)] as const;
        const digest = keccak256(toHex(JSON.stringify(args, (_, v) => (typeof v === "bigint" ? v.toString() : v))));
        const signature = await key.sign({ hash: digest });
        h.clock.value += 61_000; // past the per-minute limiter
        return h.post("/execute", { account, target, value: value.toString(), data, nonce: String(nonce), deadline: String(args[4]), signature });
      };
      async function ready() {
        const h = await start({ pool: 1 });
        const { account } = await paidAccount(h);
        const key = privateKeyToAccount(generatePrivateKey());
        h.chainSessions.set(`${account.toLowerCase()}:${key.address.toLowerCase()}`, BigInt(now() + 3600));
        return { h, account, key };
      }

      it("relays any contract, including a random one, plus registry commit and FWSS terminateService", async () => {
        const { h, account, key } = await ready();
        expect((await call(h, account, key, REGISTRY, COMMIT_DATA)).status).toBe(200);
        expect((await call(h, account, key, FWSS_TEST, TERMINATE)).status).toBe(200);
        expect((await call(h, account, key, RANDOM, "0x12345678")).status).toBe(200);
        expect((await call(h, account, key, RANDOM, COMMIT_DATA)).status).toBe(200);
      });

      it("refuses session-signed addSessionKey (owner-only) without sending", async () => {
        const { h, account, key } = await ready();
        const before = h.sends.length;
        const res = await call(h, account, key, account, ADD_KEY);
        expect(res.status).toBe(403);
        expect(res.json).toMatchObject({ code: "session_add_key_not_allowed" });
        expect(h.sends.length).toBe(before);
      });

      it("keeps the fund protections: value, USDFC/Pay targets and FUND_SELECTORS stay refused", async () => {
        const { h, account, key } = await ready();
        const before = h.sends.length;
        expect((await call(h, account, key, REGISTRY, COMMIT_DATA, 1n)).status).toBe(400);
        for (const target of [USDFC_TEST, PAY_TEST]) {
          const res = await call(h, account, key, target, TRANSFER);
          expect(res.status).toBe(403);
          expect(String(res.json.error)).toMatch(/call not allowed/);
        }
        // Fund selectors are refused on any target, including a random contract or the registry.
        for (const data of [TRANSFER, APPROVE]) {
          expect((await call(h, account, key, REGISTRY, data)).status).toBe(403);
          expect((await call(h, account, key, RANDOM, data)).status).toBe(403);
          expect((await call(h, account, key, FWSS_TEST, data)).status).toBe(403);
        }
        expect(h.sends.length).toBe(before);
      });

      it("session calls ignore the lifetime cap; owner-signed calls keep it", async () => {
        const { h, account, key } = await ready();
        const row = () => h.sponsor.state.gas!.budget.accounts[account.toLowerCase()] as { life?: string };
        await call(h, account, key, REGISTRY, COMMIT_DATA); // creates the account row
        row().life = (10n ** 20n).toString(); // far past any lifetime cap
        expect((await call(h, account, key, REGISTRY, COMMIT_DATA)).status).toBe(200);
        expect((await call(h, account, key, RANDOM, "0x12345678")).status).toBe(200);
        const owner = await h.post("/execute", { account, target: RANDOM, value: "0", data: "0x12345678", nonce: "1", deadline: String(now() + 600), signature: "0x1234" });
        expect(owner.status).toBe(429);
        expect(String(owner.json.error)).toMatch(/lifetime gas cap/);
      });

      it("the 0.1 FIL per-day backstop for session calls still applies", async () => {
        const { h, account, key } = await ready();
        await call(h, account, key, RANDOM, "0x12345678");
        (h.sponsor.state.gas!.budget.accounts[account.toLowerCase()] as { allowDayUsed?: string }).allowDayUsed = (2n * 10n ** 17n).toString(); // 0.2 FIL > 0.1 default
        const res = await call(h, account, key, RANDOM, "0x12345678");
        expect(res.status).toBe(429);
        expect(String(res.json.error)).toMatch(/gas budget exceeded: daily/);
      });
    });

    it("the grant never lets a session key (or a stranger) add keys, and caps the horizon", async () => {
      const h = await start({ pool: 1 });
      const { user, account } = await paidAccount(h);
      const key = privateKeyToAccount(generatePrivateKey());
      const far = now() + 365 * 24 * 3600;
      // A session-signed call (even with addSessionKey calldata) is never recorded as an owner grant.
      const session = privateKeyToAccount(generatePrivateKey());
      const req = { ...(await sessionExec(account, session)), data: addKeyData(key.address, far) };
      await h.post("/execute", req);
      expect(h.sponsor.state.users[user.id]!.grantedSessions?.[key.address.toLowerCase()]).toBeUndefined();
      // Owner-signed but beyond the 8-day horizon: relayed, not granted off-chain.
      h.clock.value += 61_000;
      const res = await h.post("/execute", { account, target: account, value: "0", data: addKeyData(key.address, far), nonce: "1", deadline: String(now() + 600), signature: "0x1234" });
      expect(res.status).toBe(200);
      expect(h.sponsor.state.users[user.id]!.grantedSessions?.[key.address.toLowerCase()]).toBeUndefined();
    });

    it("retries the sponsor wallet's own nonce collisions instead of answering 500", async () => {
      const h = await start({ pool: 1 });
      const { account } = await paidAccount(h);
      const send = h.relayer.send.bind(h.relayer);
      let failures = 2;
      h.relayer.send = (async (call: never) => {
        if ((call as { label: string }).label.startsWith("execute") && failures-- > 0) throw new Error("nonce too low: next nonce 7, tx nonce 6");
        return send(call);
      }) as never;
      const res = await h.post("/execute", { account, target: getAddress("0x00000000000000000000000000000000000000ee"), value: "0", data: "0x12345678", nonce: "1", deadline: String(now() + 600), signature: "0x1234" });
      expect(res.status).toBe(200);
      expect(failures).toBe(-1);
    });

    it("cron: a pending grant that landed is marked landed; a dropped one is rebroadcast; a dead one is removed", async () => {
      const h = await start({ pool: 1 });
      const { user, account } = await paidAccount(h);
      const landedKey = privateKeyToAccount(generatePrivateKey()).address;
      const droppedKey = privateKeyToAccount(generatePrivateKey()).address;
      const deadKey = privateKeyToAccount(generatePrivateKey()).address;
      const exp = String(now() + 3600);
      const call = "0xdeadbeef" as Hex;
      h.sponsor.state.users[user.id]!.grantedSessions = {
        [landedKey.toLowerCase()]: { expiry: exp, at: h.clock.value, status: "pending", account, call, nonce: "0", deadline: String(now() + 600) },
        [droppedKey.toLowerCase()]: { expiry: exp, at: h.clock.value - 120_000, status: "pending", account, call, nonce: "0", deadline: String(now() + 600) },
        [deadKey.toLowerCase()]: { expiry: exp, at: h.clock.value - 120_000, status: "pending", account, call, nonce: "0", deadline: String(now() - 5) },
      };
      h.chainSessions.set(`${account.toLowerCase()}:${landedKey.toLowerCase()}`, BigInt(exp));
      const before = h.sends.length;
      await h.sponsor.cronTick();
      const grants = h.sponsor.state.users[user.id]!.grantedSessions!;
      expect(grants[landedKey.toLowerCase()]!.status).toBe("landed");
      expect(grants[droppedKey.toLowerCase()]!.status).toBe("pending");
      expect(grants[deadKey.toLowerCase()]).toBeUndefined();
      expect(h.sends.slice(before).filter((send) => send.label.startsWith("session grant resend") && send.data === call)).toHaveLength(1);
    });
  });

  it("refuses SessionKeyRegistry targets and blocks accounts after repeated mined reverts", async () => {
    const { sponsor, post, as, pay, revertedReceipts, relayer, clock } = await start({ pool: 1 });
    await sponsor.refillPool();
    const user = newUser();
    const checkout = await as(user.signed)("checkout", checkoutBody(5));
    await pay(String(checkout.json.id), user.id, 500);
    await sponsor.settled();
    const account = sponsor.state.credits[String(checkout.json.id)]!.account!;
    sponsor.config.contracts.skr = getAddress("0x00000000000000000000000000000000000000dd");
    const body = (target: Address, n: number, data: Hex = COMMIT_DATA) => ({ account, target, value: "0", data, nonce: String(n), deadline: String(now() + 60), signature: `0x${"11".repeat(65)}` });
    expect((await post("/execute", body(sponsor.config.contracts.skr, 0))).status).toBe(403);
    // Every relay now reverts on chain: charged, counted, then the account is refused.
    const send = relayer.send.bind(relayer);
    relayer.send = async (call: never) => {
      const hash = await send(call);
      revertedReceipts.add(hash.toLowerCase());
      return hash;
    };
    const target = REGISTRY;
    const statuses: number[] = [];
    for (let i = 0; i < 4; i += 1) {
      clock.value += 61_000; // past the per-minute limiter
      const res = await post("/execute", body(target, i));
      statuses.push(res.status);
      // A2026-11-28: /execute answers at broadcast; a mined revert is accounted in the background (the client sees the
      // reverted receipt and the save retry / rollback takes over).
      if (res.status === 200) expect(res.json).toMatchObject({ status: "sent", txHash: res.json.hash });
      await sponsor.settled();
    }
    expect(statuses).toEqual([200, 200, 200, 429]);
    // Session calls are metered per day (allowLife), never against the lifetime cap.
    const row = sponsor.state.gas!.budget.accounts[account.toLowerCase()] as { life?: string; allowLife?: string };
    expect(BigInt(row.allowLife ?? "0")).toBeGreaterThan(0n);
    expect(BigInt(row.life ?? "0")).toBe(0n);
  });

  it("M3/L6/L7: disputes stop gas, unpaid sessions never credit, redirects match by host", async () => {
    const { sponsor, post, as, pay } = await start({ pool: 1 });
    await sponsor.refillPool();
    const user = newUser();
    const bad = await as(user.signed)("checkout", { usd: 5, successUrl: "http://localhost.evil.example/x", cancelUrl: "http://localhost/" });
    expect(bad.status).toBe(400);
    const checkout = await as(user.signed)("checkout", checkoutBody(5));
    const id = String(checkout.json.id);
    const unpaid = JSON.stringify({ id: "evt_u", type: "checkout.session.completed", livemode: false, data: { object: { id, status: "complete", payment_status: "unpaid", currency: "usd", amount_total: 500, metadata: { identity: user.id, factory: FACTORY } } } });
    expect((await post("/stripe/webhook", unpaid, { "stripe-signature": stripeSignatureHeader(unpaid, WHSEC) })).json).toMatchObject({ ignored: expect.stringContaining("unpaid") });
    expect(sponsor.state.credits[id]).toBeUndefined();
    await pay(id, user.id, 500);
    await sponsor.settled();
    const account = sponsor.state.credits[id]!.account!;
    const dispute = JSON.stringify({ id: "evt_d", type: "charge.dispute.created", livemode: false, data: { object: { id: "dp_1", payment_intent: `pi_${id}` } } });
    expect((await post("/stripe/webhook", dispute, { "stripe-signature": stripeSignatureHeader(dispute, WHSEC) })).status).toBe(200);
    expect(sponsor.state.credits[id]!.disputed).toMatchObject({ type: "charge.dispute.created" });
    const exec = { account, target: account, value: "0", data: "0x12345678", nonce: "0", deadline: String(now() + 60), signature: `0x${"11".repeat(65)}` };
    expect((await post("/execute", exec)).status).toBe(429); // blocked
  });

  it("refuses fake Stripe and test keys on mainnet", () => {
    const base = { network: "mainnet", chainId: 314, factory: FACTORY, providerId: 1n, contracts: { pay: FACTORY, usdfc: FACTORY, fwss: FACTORY, pdp: FACTORY } } as const;
    expect(() => createSponsor({ ...base, stripe: { fake: true, allowedOrigins: [] } }, { pub: {} as never, relayer: {} as never })).toThrow();
    expect(() => createSponsor({ ...base, stripe: { secretKey: "sk_test_x", webhookSecret: WHSEC, allowedOrigins: ["https://x"] } }, { pub: {} as never, relayer: {} as never })).toThrow(/live key/);
    expect(() => createSponsor({ ...base, stripe: { secretKey: "sk_live_x", webhookSecret: "sk_live_x", allowedOrigins: ["https://x"] } }, { pub: {} as never, relayer: {} as never })).toThrow(/whsec_/);
    expect(() => validateConfig({ ...base, stripe: { secretKey: "sk_live_x", allowedOrigins: ["https://x"] } } as never)).toThrow(/WEBHOOK_SECRET/);
    expect(() => validateConfig({ network: "calibration", chainId: 314159, factory: FACTORY, providerId: 1n, contracts: base.contracts, stripe: { secretKey: "sk_live_x", webhookSecret: WHSEC, allowedOrigins: [] } } as never)).toThrow(/test key/);
  });

  it("payment_intent.succeeded starts the handover (same credit as the checkout session)", async () => {
    const { sponsor, post, as, get } = await start({ pool: 1 });
    await sponsor.refillPool();
    const user = newUser();
    const checkout = await as(user.signed)("checkout", { ...checkoutBody(5), sessionKey: user.key.address, sessionExpiry: String(now() + 86400) });
    expect(checkout.status).toBe(200);
    const sessionId = String(checkout.json.id);
    const raw = JSON.stringify({
      id: "evt_pi_1",
      type: "payment_intent.succeeded",
      livemode: false,
      data: { object: { id: "pi_pi_1", amount: 500, currency: "usd", status: "succeeded", metadata: { identity: user.id, factory: FACTORY, session: sessionId, sessionKey: user.key.address, sessionExpiry: String(now() + 86400) } } },
    });
    const hook = await post("/stripe/webhook", raw, { "stripe-signature": stripeSignatureHeader(raw, WHSEC) });
    expect(hook.status).toBe(200);
    expect(hook.json).toMatchObject({ received: true });
    await sponsor.settled();
    await sponsor.checkHandoverFinality();
    expect(sponsor.state.credits[sessionId]).toMatchObject({ status: "done", path: "pool", sessionKey: user.key.address });
    expect(["included", "finalized"]).toContain(sponsor.state.credits[sessionId]!.finality);
    expect((await get(`/credits?session=${sessionId}`)).json).toMatchObject({ status: "done", account: expect.any(String) });
    const again = await post("/stripe/webhook", raw, { "stripe-signature": stripeSignatureHeader(raw, WHSEC) });
    expect(again.json).toMatchObject({ received: true, duplicate: true });
  });

  it("flips a credit back to pending when its handover receipt was dropped", async () => {
    const { sponsor, as, pay, get, droppedReceipts, onChainUnassigned, blockTxs, block } = await start({ pool: 1 });
    await sponsor.refillPool();
    const user = newUser();
    expect((await as(user.signed)("checkout", checkoutBody(5))).status).toBe(200);
    await pay("cs_drop", user.id, 500);
    await sponsor.settled();
    await sponsor.checkHandoverFinality();
    const credit = sponsor.state.credits.cs_drop!;
    expect(credit.status).toBe("done");
    expect(credit.finality).toBe("included");
    expect(credit.inclusion?.length).toBeGreaterThan(0);
    const account = credit.account!;
    const hash = credit.inclusion![0]!.hash;
    droppedReceipts.add(hash.toLowerCase());
    const idx = blockTxs.indexOf(hash);
    if (idx >= 0) blockTxs.splice(idx, 1);
    block.hash = `0x${"cd".repeat(32)}` as typeof block.hash;
    onChainUnassigned.set(account.toLowerCase(), true);
    const tick = await sponsor.cronTick();
    expect(tick.finality.dropped).toContain("cs_drop");
    const after = sponsor.state.credits.cs_drop!;
    if (tick.finality.resubmitted.includes("cs_drop") || tick.finality.rebroadcast.includes("cs_drop") || (after.status === "done" && after.hash !== hash)) {
      expect(after.status).toBe("done");
      expect(after.hash).not.toBe(hash);
    } else {
      expect(after.status).toBe("pending");
      expect(after.account).toBeUndefined();
      expect((await get("/credits?session=cs_drop")).json).toMatchObject({ status: "pending" });
    }
  });

  it("M1: a dropped top-up deposit is re-sent with the same nonce, never a second fresh deposit", async () => {
    const { pub, sponsor, as, pay, sends, droppedReceipts, blockTxs, block, relayer } = await start({ pool: 1 });
    await sponsor.refillPool();
    const nonces = new Map<string, number>();
    let nextNonce = 0;
    let latest = 0;
    const resent: number[] = [];
    const send = relayer.send.bind(relayer);
    Object.assign(relayer, {
      async send(call: never) {
        const hash = await send(call);
        nonces.set(hash.toLowerCase(), nextNonce++);
        return hash;
      },
      sentTx(hash: Hex) {
        const nonce = nonces.get(hash.toLowerCase());
        return nonce === undefined ? undefined : { label: "credit x", hash, nonce, gas: 1n, data: "0x" as Hex, value: 0n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n };
      },
      async resend(prev: { nonce: number }) {
        resent.push(prev.nonce);
        return `0x${"ab".repeat(32)}` as Hex;
      },
    });
    Object.assign(pub, { async getTransactionCount() { return BigInt(latest); } });
    const user = newUser();
    await as(user.signed)("checkout", checkoutBody(5));
    await pay("cs_first", user.id, 500);
    await sponsor.settled();
    await as(user.signed)("checkout", checkoutBody(5));
    await pay("cs_top", user.id, 500);
    await sponsor.settled();
    const credit = sponsor.state.credits.cs_top!;
    expect(credit.path).toBe("topup");
    const depositHash = credit.hash!;
    const depositNonce = nonces.get(depositHash.toLowerCase())!;
    expect(credit.sentTxs?.[depositHash.toLowerCase()]?.nonce).toBe(depositNonce);
    // The deposit vanishes from the chain view while its nonce is still open; fee bumps are exhausted.
    latest = depositNonce;
    credit.rebroadcasts = 99;
    droppedReceipts.add(depositHash.toLowerCase());
    const idx = blockTxs.indexOf(depositHash);
    if (idx >= 0) blockTxs.splice(idx, 1);
    block.hash = `0x${"ce".repeat(32)}` as typeof block.hash;
    const depositsBefore = sends.filter((call) => call.label.startsWith("credit ")).length;
    await sponsor.checkHandoverFinality();
    await sponsor.settled();
    expect(resent).toContain(depositNonce);
    expect(sends.filter((call) => call.label.startsWith("credit ")).length).toBe(depositsBefore);
  });

  it("marks a credit ready when the assign tx is in a new head before a receipt exists", async () => {
    const { sponsor, as, pay, get, receiptsHidden, blockTxs } = await start({ pool: 1 });
    await sponsor.refillPool();
    const user = newUser();
    expect((await as(user.signed)("checkout", checkoutBody(5))).status).toBe(200);
    receiptsHidden.value = true;
    await pay("cs_head", user.id, 500);
    await sponsor.settled();
    await sponsor.checkHandoverFinality();
    const credit = sponsor.state.credits.cs_head!;
    expect(credit.status).toBe("done");
    expect(credit.finality).toBe("included");
    expect(credit.inclusion?.length).toBeGreaterThan(0);
    expect(blockTxs.length).toBeGreaterThan(0);
    expect((await get("/credits?session=cs_head")).json).toMatchObject({ status: "done", account: expect.any(String), finality: "included" });
    receiptsHidden.value = false;
  });

  it("flips a credit back to pending when the assign receipt reverts after optimistic ready", async () => {
    const { sponsor, as, pay, get, receiptsHidden, revertedReceipts, onChainUnassigned } = await start({ pool: 1 });
    await sponsor.refillPool();
    const user = newUser();
    expect((await as(user.signed)("checkout", checkoutBody(5))).status).toBe(200);
    receiptsHidden.value = true;
    await pay("cs_revert", user.id, 500);
    await sponsor.settled();
    await sponsor.checkHandoverFinality();
    const credit = sponsor.state.credits.cs_revert!;
    expect(credit.status).toBe("done");
    const account = credit.account!;
    const hash = credit.inclusion![0]!.hash;
    receiptsHidden.value = false;
    revertedReceipts.add(hash.toLowerCase());
    onChainUnassigned.set(account.toLowerCase(), true);
    // Background confirmer may unwind first; cron still catches it if not.
    await new Promise((r) => setTimeout(r, 20));
    let tick = { finality: { reverted: [] as string[], dropped: [] as string[], resubmitted: [] as string[] } };
    const mid = sponsor.state.credits.cs_revert!;
    if (mid.status === "done") tick = await sponsor.cronTick();
    const after = sponsor.state.credits.cs_revert!;
    const caught = tick.finality.reverted.includes("cs_revert") || /reverted/i.test(after.error ?? "");
    expect(caught).toBe(true);
    if (tick.finality.resubmitted.includes("cs_revert") || (after.status === "done" && after.hash !== hash)) {
      expect(after.status).toBe("done");
      expect(after.hash).not.toBe(hash);
    } else {
      expect(after.status).toBe("pending");
      expect(after.account).toBeUndefined();
      expect((await get("/credits?session=cs_revert")).json).toMatchObject({ status: "pending" });
    }
  });

  it("marks a credit usable as soon as prepareSession + assign are broadcast", async () => {
    const { sponsor, as, pay, get, receiptsHidden, holdInclusion } = await start({ pool: 1 });
    await sponsor.refillPool();
    const user = newUser();
    expect((await as(user.signed)("checkout", checkoutBody(5))).status).toBe(200);
    receiptsHidden.value = true;
    holdInclusion.value = true;
    await pay("cs_sent", user.id, 500);
    await sponsor.settled();
    const credit = sponsor.state.credits.cs_sent!;
    expect(credit.status).toBe("done");
    expect(credit.finality).toBe("sent");
    expect(credit.account).toBeTruthy();
    expect((await get("/credits?session=cs_sent")).json).toMatchObject({ status: "done", account: expect.any(String), finality: "sent" });
  });

  it("rebroadcasts a handover that is not included within N epochs", async () => {
    const { sponsor, as, pay, receiptsHidden, holdInclusion, block } = await start({ pool: 1 });
    await sponsor.refillPool();
    const user = newUser();
    expect((await as(user.signed)("checkout", checkoutBody(5))).status).toBe(200);
    receiptsHidden.value = true;
    holdInclusion.value = true;
    await pay("cs_rebroadcast", user.id, 500);
    await sponsor.settled();
    const credit = sponsor.state.credits.cs_rebroadcast!;
    expect(credit.finality).toBe("sent");
    const hash = credit.hash;
    block.number += 2n;
    holdInclusion.value = false;
    const tick = await sponsor.cronTick();
    expect(tick.finality.rebroadcast).toContain("cs_rebroadcast");
    const after = sponsor.state.credits.cs_rebroadcast!;
    expect(after.hash).toBeTruthy();
    expect(after.hash).not.toBe(hash);
  });

  it("R-POOL-01: a handover whose fee-bump replacement lost to the original still reaches included (no endless rebroadcast)", async () => {
    const { sponsor, as, pay, receiptsHidden, holdInclusion, block, blockTxs, droppedReceipts } = await start({ pool: 1 });
    await sponsor.refillPool();
    const user = newUser();
    expect((await as(user.signed)("checkout", checkoutBody(5))).status).toBe(200);
    receiptsHidden.value = true;
    holdInclusion.value = true;
    await pay("cs_lost_bump", user.id, 500);
    await sponsor.settled();
    const original = sponsor.state.credits.cs_lost_bump!.hash!;
    block.number += 2n;
    await sponsor.cronTick(); // not included within N epochs -> same-nonce fee bump
    const replacement = sponsor.state.credits.cs_lost_bump!.hash!;
    expect(replacement).not.toBe(original);
    // The original wins the nonce; the replacement is never mined.
    droppedReceipts.add(replacement.toLowerCase());
    for (let i = blockTxs.length - 1; i >= 0; i--) if (blockTxs[i]!.toLowerCase() === replacement.toLowerCase()) blockTxs.splice(i, 1);
    receiptsHidden.value = false;
    const tick = await sponsor.cronTick();
    expect(tick.finality.rebroadcast).not.toContain("cs_lost_bump");
    const credit = sponsor.state.credits.cs_lost_bump!;
    expect(credit.finality).not.toBe("sent");
    expect(credit.hash).toBe(original);
  });

  it("reports runway for ready pool spares on /status", async () => {
    const { sponsor, get, payAccounts } = await start({ pool: 1, poolCare: { minRunwayDays: 45, topUpMonths: 3, maxAgeDays: 90 } });
    await sponsor.refillPool();
    const account = Object.values(sponsor.state.pool).find((e) => e.status === "ready")!.account;
    const rate = 10n ** 18n / 86_400n; // 1 USDFC / 30-day month
    payAccounts.set(account.toLowerCase(), [10n ** 18n, 0n, rate, 1000n]);
    const body = (await get("/status")).json as { pool: { ready: number; spares?: { account: string; runwayDays: number; availableUsdfc: string }[] } };
    expect(body.pool.ready).toBe(1);
    expect(body.pool.spares).toEqual(expect.arrayContaining([expect.objectContaining({ account, runwayDays: 30, availableUsdfc: "1" })]));
  });

  it("tops up a ready spare when Filecoin Pay runway is below the threshold", async () => {
    const { sponsor, sends, payAccounts } = await start({ pool: 1, poolCare: { minRunwayDays: 45, topUpMonths: 3, maxAgeDays: 90 } });
    await sponsor.refillPool();
    const account = Object.values(sponsor.state.pool).find((e) => e.status === "ready")!.account;
    const rate = 10n ** 18n / 86_400n;
    payAccounts.set(account.toLowerCase(), [10n ** 18n, 0n, rate, 1000n]);
    const tick = await sponsor.cronTick();
    expect(tick.care.toppedUp).toContain(account);
    expect(sends.some((s) => s.label === `pool top-up ${account}`)).toBe(true);
    expect(sponsor.state.pool[account]!.care).toMatchObject({ action: "topup" });
  });

  it("does not top up a spare with enough runway", async () => {
    const { sponsor, sends, payAccounts } = await start({ pool: 1, poolCare: { minRunwayDays: 45, topUpMonths: 3, maxAgeDays: 90 } });
    await sponsor.refillPool();
    const account = Object.values(sponsor.state.pool).find((e) => e.status === "ready")!.account;
    const rate = 10n ** 18n / 86_400n;
    payAccounts.set(account.toLowerCase(), [4n * 10n ** 18n, 0n, rate, 1000n]); // ~120 days
    const before = sends.filter((s) => s.label.startsWith("pool top-up")).length;
    const tick = await sponsor.cronTick();
    expect(tick.care.toppedUp).toEqual([]);
    expect(sends.filter((s) => s.label.startsWith("pool top-up")).length).toBe(before);
    expect((await sponsor.status()).pool.spares[0]).toMatchObject({ account, runwayDays: 120 });
  });

  it("retires a ready spare older than max age (terminate + sweep) instead of topping up", async () => {
    const { sponsor, terminated, clock, payAccounts } = await start({ pool: 1, poolCare: { minRunwayDays: 45, topUpMonths: 3, maxAgeDays: 90 } });
    await sponsor.refillPool();
    const account = Object.values(sponsor.state.pool).find((e) => e.status === "ready")!.account;
    const rate = 10n ** 18n / 86_400n;
    payAccounts.set(account.toLowerCase(), [10n ** 18n, 0n, rate, 1000n]);
    sponsor.state.pool[account]!.createdAt = new Date(clock.value - 91 * 86_400_000).toISOString();
    const tick = await sponsor.cronTick();
    expect(tick.care.retired).toContain(account);
    expect(terminated.some((row) => row.account === account)).toBe(true);
    expect(sponsor.state.pool[account]).toMatchObject({ status: "retired", error: "retired: older than max pool age" });
  });

  it("retires a spare that carries a public data set even when the sponsor USDFC is below owed credits (retiring brings USDFC back)", async () => {
    const { sponsor, terminated, sponsorUsdfc, payAccounts } = await start({ pool: 0, poolCare: { minRunwayDays: 45, topUpMonths: 3, maxAgeDays: 90 } });
    const legacy = "0x00000000000000000000000000000000000000B2" as Address;
    sponsor.state.pool[legacy] = { account: legacy, salt: "2", sessionExpiry: String(Math.floor(Date.now() / 1000) + 86_400), status: "ready", hashes: [], factory: sponsor.config.factory, dataSetId: "998", providerId: "2" } as never;
    payAccounts.set(legacy.toLowerCase(), [3n * 10n ** 18n, 5n * 10n ** 17n, 10n ** 18n / 86_400n, 1000n]);
    // A paid credit is waiting for USDFC the sponsor does not hold: the old gate refused the very action that refills it.
    sponsor.state.credits.cs_waiting = { status: "awaiting-funds", usdfc: (10n ** 18n).toString(), hashes: [] } as never;
    sponsorUsdfc.value = 5n * 10n ** 17n;
    const tick = await sponsor.cronTick();
    expect(tick.care.retired).toContain(legacy);
    expect(terminated.some((row) => row.account === legacy)).toBe(true);
    expect(sponsor.state.pool[legacy]!.status).toBe("retired");
  });

  it("skips pool care when the sponsor is under the 0.05 FIL floor", async () => {
    const { sponsor, sponsorFil, payAccounts, terminated } = await start({ pool: 1, poolCare: { minRunwayDays: 45, topUpMonths: 3, maxAgeDays: 90 } });
    await sponsor.refillPool();
    const account = Object.values(sponsor.state.pool).find((e) => e.status === "ready")!.account;
    const rate = 10n ** 18n / 86_400n;
    payAccounts.set(account.toLowerCase(), [10n ** 18n, 0n, rate, 1000n]);
    sponsorFil.value = 4n * 10n ** 16n; // 0.04 FIL
    const tick = await sponsor.cronTick();
    expect(tick.care.toppedUp).toEqual([]);
    expect(tick.care.retired).toEqual([]);
    expect(tick.care.skipped.some((row: { account: string }) => row.account === account)).toBe(true);
    expect(terminated).toEqual([]);
    expect(sponsor.state.pool[account]!.status).toBe("ready");
  });

  const testAlerts = (over: Partial<AlertThresholds> = {}): AlertThresholds => ({
    enabled: true,
    filWarnWei: 10n ** 17n, // 0.1 FIL
    filCriticalWei: 6n * 10n ** 16n, // 0.06
    usdfcWarnWei: 9n * 10n ** 18n,
    usdfcCriticalWei: 4n * 10n ** 18n,
    minRunwayDays: 45,
    criticalRunwayDays: 7,
    reminderMs: 24 * 3_600_000,
    to: "snadrus@gmail.com",
    from: "sponsor@scionbase.ai",
    ...over,
  });

  it("emails once when sponsor FIL goes low, stays quiet, then emails recovery", async () => {
    const { sponsor, sponsorFil, clock, emails, get } = await start({ alerts: testAlerts() });
    sponsorFil.value = 8n * 10n ** 16n; // 0.08 FIL
    const first = await sponsor.cronTick();
    expect(first.alerts).toMatchObject({ action: "low", level: "warn", sent: true });
    expect(emails).toHaveLength(1);
    expect(emails[0]!.to).toBe("snadrus@gmail.com");
    expect(emails[0]!.subject).toMatch(/FIL low/i);
    expect(emails[0]!.text).toContain("Suggested top-up");
    const again = await sponsor.cronTick();
    expect(again.alerts.action).toBe(null);
    expect(emails).toHaveLength(1);
    sponsorFil.value = 10n ** 20n; // 100 FIL
    const recovered = await sponsor.cronTick();
    expect(recovered.alerts).toMatchObject({ action: "recovery", level: "ok", sent: true });
    expect(emails).toHaveLength(2);
    expect(emails[1]!.subject).toMatch(/recovered/i);
    const status = await get("/status");
    expect(status.json.alerts).toMatchObject({ enabled: true, level: "ok", lastAction: "recovery", lastChannel: "resend" });
  });

  it("sends a daily reminder while the wallet stays low", async () => {
    const { sponsor, sponsorFil, clock, emails } = await start({ alerts: testAlerts() });
    sponsorFil.value = 8n * 10n ** 16n;
    await sponsor.cronTick();
    expect(emails).toHaveLength(1);
    clock.value += 24 * 3_600_000;
    const reminder = await sponsor.cronTick();
    expect(reminder.alerts.action).toBe("reminder");
    expect(emails).toHaveLength(2);
    expect(emails[1]!.subject).toMatch(/still warn/i);
  });

  it("records a missing mailer on /status without throwing", async () => {
    const { sponsor, sponsorFil, emails, get } = await start({ alerts: testAlerts(), sendEmail: false });
    sponsorFil.value = 8n * 10n ** 16n;
    const tick = await sponsor.cronTick();
    expect(tick.alerts).toMatchObject({ action: "low", level: "warn", sent: false });
    expect(tick.alerts.error).toMatch(/no mailer/);
    expect(emails).toHaveLength(0);
    const status = await get("/status");
    expect(status.json.alerts).toMatchObject({ enabled: true, level: "warn", lastAction: "low" });
    expect(String((status.json.alerts as { lastError: string }).lastError)).toMatch(/no mailer/);
  });

  describe("stripe mode is bound to the sponsor network", () => {
  it("rejects a live event on Calibration and a test event on mainnet", async () => {
    const cal = await start({ pool: 1 });
    await cal.sponsor.refillPool();
    const liveOnCal = JSON.stringify({ id: "evt_live_on_cal", type: "checkout.session.completed", livemode: true, data: { object: { id: "cs_live_on_cal", payment_status: "paid", currency: "usd", amount_total: 500, metadata: { identity: "0x0000000000000000000000000000000000000001", factory: FACTORY } } } });
    const liveRes = await cal.post("/stripe/webhook", liveOnCal, { "stripe-signature": stripeSignatureHeader(liveOnCal, WHSEC) });
    expect(liveRes.status).toBe(400);
    expect(String(liveRes.json.error)).toMatch(/livemode/);

    const main = await start({ network: "mainnet", pool: 1 });
    await main.sponsor.refillPool();
    const testOnMain = JSON.stringify({ id: "evt_test_on_main", type: "checkout.session.completed", livemode: false, data: { object: { id: "cs_test_on_main", payment_status: "paid", currency: "usd", amount_total: 500, metadata: { identity: "0x0000000000000000000000000000000000000001", factory: FACTORY } } } });
    // Signed with the live (route) secret so signature verification passes; livemode must still be rejected.
    const testRes = await main.post("/stripe/webhook", testOnMain, { "stripe-signature": stripeSignatureHeader(testOnMain, main.webhookSecret) });
    expect(testRes.status).toBe(400);
    expect(String(testRes.json.error)).toMatch(/livemode|test id/);

    // A test-mode secret must not verify on the mainnet route.
    const wrongSecret = await main.post("/stripe/webhook", testOnMain, { "stripe-signature": stripeSignatureHeader(testOnMain, WHSEC) });
    expect(wrongSecret.status).toBe(400);
    expect(String(wrongSecret.json.error)).toMatch(/mismatch/);

    // A live-mode secret must not verify on the Calibration route.
    const liveSecretOnCal = await cal.post("/stripe/webhook", liveOnCal, { "stripe-signature": stripeSignatureHeader(liveOnCal, main.webhookSecret) });
    expect(liveSecretOnCal.status).toBe(400);
    expect(String(liveSecretOnCal.json.error)).toMatch(/mismatch/);
  });

  it("rejects a checkout whose body forges chainId or network, and a checkout session in the wrong Stripe mode", async () => {
    const { as, post, sponsor } = await start({ pool: 1, secretKey: "sk_test_x", fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (typeof input === "string" && input.includes("/checkout/sessions") && init?.method === "POST") {
        return new Response(JSON.stringify({ id: "cs_live_forged", url: "https://checkout.stripe.com/c/pay/cs_live_forged", livemode: true }));
      }
      return new Response("{}", { status: 404 });
    }) as typeof fetch });
    const user = newUser();
    const forgedChain = await as(user.signed)("checkout", { ...checkoutBody(5), chainId: 314 });
    expect(forgedChain.status).toBe(400);
    expect(String(forgedChain.json.error)).toMatch(/chainId/);
    const forgedNet = await as(user.signed)("checkout", { ...checkoutBody(5), network: "mainnet" });
    expect(forgedNet.status).toBe(400);
    expect(String(forgedNet.json.error)).toMatch(/network/);
    const wrongMode = await as(user.signed)("checkout", checkoutBody(5));
    expect(wrongMode.status).toBe(400);
    expect(String(wrongMode.json.error)).toMatch(/live|livemode|checkout session/);
    expect(Object.keys(sponsor.state.checkouts)).toHaveLength(0);
    void post;
  });

  it("rejects a paid session whose metadata names the other network", async () => {
    const { post, sponsor } = await start({ pool: 1 });
    const user = newUser();
    const raw = JSON.stringify({ id: "evt_meta", type: "checkout.session.completed", livemode: false, data: { object: { id: "cs_meta_net", payment_status: "paid", currency: "usd", amount_total: 500, metadata: { identity: user.id, factory: FACTORY, network: "mainnet" } } } });
    const res = await post("/stripe/webhook", raw, { "stripe-signature": stripeSignatureHeader(raw, WHSEC) });
    expect(res.status).toBe(400);
    expect(sponsor.state.credits.cs_meta_net).toBeUndefined();
  });

  it("refuses to credit or assign an account that is not in this network's registry", async () => {
    const { sponsor, as, pay, factoryAccounts } = await start({ pool: 1 });
    await sponsor.refillPool();
    const user = newUser();
    const first = await as(user.signed)("checkout", checkoutBody(5));
    expect(first.status).toBe(200);
    const paid = await pay(String(first.json.id), user.id, 500);
    expect(paid.status).toBe(200);
    await sponsor.settled();
    const account = sponsor.state.credits[String(first.json.id)]!.account!;
    factoryAccounts.delete(account.toLowerCase());
    const topPay = await pay("cs_top_no_registry", user.id, 500);
    expect(topPay.status).toBe(200);
    await sponsor.settled();
    expect(sponsor.state.credits.cs_top_no_registry).toMatchObject({ status: "failed", identity: user.id });
    expect(String(sponsor.state.credits.cs_top_no_registry!.error)).toMatch(/registry/);
  });
  });

  it("Cal Stripe Link primer uses product Checkout settings and the webhook credits nothing", async () => {
    let stripeBody = "";
    let stripeCalls = 0;
    const fetchMock = (async (url: string, init?: RequestInit) => {
      if (String(url).includes("/v1/checkout/sessions") && init?.method === "POST") {
        stripeCalls += 1;
        stripeBody = String(init.body ?? "");
        return new Response(JSON.stringify({ id: "cs_test_primer", url: "https://checkout.stripe.com/c/pay/cs_test_primer", livemode: false }), { status: 200 });
      }
      return new Response("{}", { status: 200 });
    }) as typeof fetch;
    const { post, get, sponsor } = await start({ secretKey: "sk_test_x", fetch: fetchMock, pool: 1 });
    await sponsor.refillPool();
    const usersBefore = Object.keys(sponsor.state.users).length;
    const creditsBefore = Object.keys(sponsor.state.credits).length;
    const checkoutsBefore = Object.keys(sponsor.state.checkouts).length;
    const poolBefore = JSON.stringify(sponsor.state.pool);
    const urls = {
      successUrl: `http://localhost/demo_primer/${DEMO_PRIMER_SLUG}/?primed=1`,
      cancelUrl: `http://localhost/demo_primer/${DEMO_PRIMER_SLUG}/?canceled=1`,
    };

    expect((await post("/demo_primer/not-the-real-slug-xx/checkout", { slug: "not-the-real-slug-xx", ...urls })).status).toBe(404);
    expect((await post(DEMO_PRIMER_CHECKOUT_PATH, { slug: "wrong", ...urls })).status).toBe(404);
    expect((await post(DEMO_PRIMER_CHECKOUT_PATH, { successUrl: "http://localhost/?primed=1", cancelUrl: urls.cancelUrl })).status).toBe(400);

    const created = await post(DEMO_PRIMER_CHECKOUT_PATH, { slug: DEMO_PRIMER_SLUG, ...urls });
    expect(created).toMatchObject({ status: 200, json: { id: "cs_test_primer", url: "https://checkout.stripe.com/c/pay/cs_test_primer" } });
    expect(stripeBody).toContain("mode=payment");
    expect(stripeBody).toContain("phone_number_collection%5Benabled%5D=true");
    expect(stripeBody).toContain("metadata%5Bprimer%5D=1");
    expect(stripeBody).toContain("payment_intent_data%5Bmetadata%5D%5Bprimer%5D=1");
    expect(stripeBody).toContain("line_items%5B0%5D%5Bprice_data%5D%5Bunit_amount%5D=100");
    expect(stripeBody).not.toContain("payment_method_types");
    expect(Object.keys(sponsor.state.checkouts)).toHaveLength(checkoutsBefore);

    const raw = JSON.stringify({ id: "evt_primer", type: "checkout.session.completed", livemode: false, data: { object: { id: "cs_test_primer", payment_status: "paid", currency: "usd", amount_total: 100, payment_intent: "pi_primer", metadata: { primer: "1", network: "calibration" } } } });
    const hook = await post("/stripe/webhook", raw, { "stripe-signature": stripeSignatureHeader(raw, WHSEC) });
    expect(hook).toMatchObject({ status: 200, json: { received: true, ignored: "demo primer" } });
    expect(hook.json).not.toHaveProperty("credited");
    expect(Object.keys(sponsor.state.credits)).toHaveLength(creditsBefore);
    expect(Object.keys(sponsor.state.users)).toHaveLength(usersBefore);
    expect(JSON.stringify(sponsor.state.pool)).toBe(poolBefore);
    expect((await get("/credits?session=cs_test_primer")).json).toMatchObject({ status: "unknown" });

    const piRaw = JSON.stringify({ id: "evt_primer_pi", type: "payment_intent.succeeded", livemode: false, data: { object: { id: "pi_primer_2", currency: "usd", amount: 100, metadata: { primer: "1", network: "calibration" } } } });
    const piHook = await post("/stripe/webhook", piRaw, { "stripe-signature": stripeSignatureHeader(piRaw, WHSEC) });
    expect(piHook).toMatchObject({ status: 200, json: { received: true, ignored: "demo primer" } });
    expect(Object.keys(sponsor.state.credits)).toHaveLength(creditsBefore);
    expect(stripeCalls).toBe(1);
  });

  it("mainnet refuses the Stripe Link primer endpoint and does not call Stripe", async () => {
    let stripeCalls = 0;
    const fetchMock = (async (url: string, init?: RequestInit) => {
      if (String(url).includes("stripe.com")) stripeCalls += 1;
      return new Response(JSON.stringify({ id: "cs_live_nope", url: "https://checkout.stripe.com/c/pay/cs_live_nope", livemode: true }), { status: 200 });
    }) as typeof fetch;
    const { post } = await start({ network: "mainnet", fetch: fetchMock });
    const res = await post(DEMO_PRIMER_CHECKOUT_PATH, {
      slug: DEMO_PRIMER_SLUG,
      successUrl: `https://provenstorage.scionbase.ai/demo_primer/${DEMO_PRIMER_SLUG}/?primed=1`,
      cancelUrl: `https://provenstorage.scionbase.ai/demo_primer/${DEMO_PRIMER_SLUG}/?canceled=1`,
    });
    expect(res).toMatchObject({ status: 404, json: { error: "not found" } });
    expect(stripeCalls).toBe(0);
  });

  it("rate-limits the Stripe Link primer per IP", async () => {
    const fetchMock = (async () => new Response(JSON.stringify({ id: "cs_test_primer_rl", url: "https://checkout.stripe.com/c/pay/cs_test_primer_rl", livemode: false }), { status: 200 })) as typeof fetch;
    const { post } = await start({ secretKey: "sk_test_x", fetch: fetchMock });
    const body = {
      slug: DEMO_PRIMER_SLUG,
      successUrl: `http://localhost/demo_primer/${DEMO_PRIMER_SLUG}/?primed=1`,
      cancelUrl: `http://localhost/demo_primer/${DEMO_PRIMER_SLUG}/?canceled=1`,
    };
    const headers = { "x-forwarded-for": "203.0.113.9" };
    const results: number[] = [];
    for (let i = 0; i < 11; i += 1) results.push((await post(DEMO_PRIMER_CHECKOUT_PATH, body, headers)).status);
    expect(results.slice(0, 10).every((status) => status === 200)).toBe(true);
    expect(results[10]).toBe(429);
  });

});

describe("request body never chooses the sponsor network", () => {
  it("Host/path decide calibration vs mainnet, including the /mainnet webhook alias", () => {
    expect(assertBodyMatchesNetwork({ usd: 5 }, "calibration", 314159)).toBeUndefined();
    expect(() => assertBodyMatchesNetwork({ chainId: 314 }, "calibration", 314159)).toThrow(/chainId/);
    expect(() => assertBodyMatchesNetwork({ network: "mainnet" }, "calibration", 314159)).toThrow(/network/);
    expect(() => assertBodyMatchesNetwork({ chainId: 314159 }, "mainnet", 314)).toThrow(/chainId/);

    const env = {
      STRIPE_SECRET_KEY: "sk_test_cal",
      STRIPE_WEBHOOK_SECRET: "whsec_cal",
      STRIPE_LIVE_SECRET_KEY: "sk_live_main",
      STRIPE_LIVE_WEBHOOK_SECRET: "whsec_live",
      SPONSOR_KEY: "0xcal",
      SPONSOR_KEY_MAINNET: "0xmain",
      SPONSOR_FACTORY: "0xfac",
      SPONSOR_FACTORY_MAINNET: "0xfacmain",
      SPONSOR_STRIPE_FAKE: "1",
    };
    const cal = networkEnv(env, "calibration");
    expect(cal.SPONSOR_NETWORK).toBe("calibration");
    expect(cal.STRIPE_SECRET_KEY).toBe("sk_test_cal");
    expect(cal.STRIPE_WEBHOOK_SECRET).toBe("whsec_cal");
    expect(cal.STRIPE_LIVE_SECRET_KEY).toBeUndefined();
    expect(cal.STRIPE_LIVE_WEBHOOK_SECRET).toBeUndefined();
    const main = networkEnv(env, "mainnet");
    expect(main.SPONSOR_NETWORK).toBe("mainnet");
    expect(main.STRIPE_SECRET_KEY).toBe("sk_live_main");
    expect(main.STRIPE_WEBHOOK_SECRET).toBe("whsec_live");
    expect(main.SPONSOR_KEY).toBe("0xmain");
    expect(main.SPONSOR_STRIPE_FAKE).toBeUndefined();
    expect(Object.values(main).some((value) => value === "sk_test_cal" || value === "whsec_cal")).toBe(false);

    expect(sponsorNetworkForRequest(new URL("https://fast.scionbase.ai/mainnet/stripe/webhook"))).toBe("mainnet");
    expect(sponsorPathForRequest(new URL("https://fast.scionbase.ai/mainnet/stripe/webhook"))).toBe("/stripe/webhook");
    expect(sponsorNetworkForRequest(new URL("https://fast.scionbase.ai/stripe/webhook"))).toBe("calibration");
    expect(sponsorNetworkForRequest(new URL("https://fast-cal.scionbase.ai/mainnet/stripe/webhook"))).toBe("calibration");
  });
});
