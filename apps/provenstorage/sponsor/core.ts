// Sponsor backend ("money processor") for gasless ProvenStorage. Holds the gas wallet, which is also the factory admin and
// treasury. Users never hold FIL or USDFC: they pay by card (Stripe) and the sponsor deposits USDFC into their
// LockedSignerAccount, where the fixed call policy only lets it pay FWSS storage.
//
//   GET  /pricing                             → minimums, setup fee, reserve, default purchase
//   GET  /account?user=0x… | ?x=0x…&y=0x… | ?credential=… → { account, x?, y? } (null before the first purchase)
//   POST /checkout  {auth, usd, successUrl, cancelUrl} → Stripe Checkout Session → { id, url, first }
//   POST /demo_primer/<slug>/checkout         → Calibration-only Stripe Link primer (no passkey, no credit)
//   POST /stripe/webhook                      → Stripe-signed checkout.session.completed / payment_intent.succeeded → credit (once per session)
//   GET  /credits?session=cs_…                → { status, account, usdfc, path, hashes }
//   POST /dataset   {auth, metadata}          → dataset for an account that has none (normally pre-made)
//   POST /execute   {account, target, value, data, nonce, deadline, signature} → relay an owner/session-signed Execute
//
// First purchase (no account yet): a warm-pool account (pre-deployed, 1 USDFC deposited, dataset open, ownerless) is
// handed to the buyer in ONE transaction (factory.assign: one-shot owner + top-up of credit above 1 USDFC). Empty
// pool: create account, deposit, open dataset (slow path). The pool refills in the background.
//
// `auth` is an EIP-712 SponsorRequest signed by the owner wallet, a live session key of the account, or the owner's
// passkey (see auth.ts). /execute needs no extra auth: the account checks the Execute signature itself (simulated
// here first), the account must be one this factory deployed, and calls are rate limited per account.
//
//   GET  /health                              → liveness + sponsor address, factory, Stripe/pool status
//   GET  /pool                                → warm-pool entries (status, account, dataset)
//
// Runtime-neutral core: `handle()` takes a plain request and returns a plain response. server.ts wraps it in node:http
// with a JSON state file; worker.ts runs it inside a Durable Object (Cloudflare) with DO storage.
import { decodeFunctionData, encodeAbiParameters, encodeFunctionData, encodePacked, erc20Abi, formatUnits, getAddress, isAddress, isHex, parseAbi, parseUnits, recoverAddress, toFunctionSelector, type Address, type Hex, type PublicClient } from "viem";
import { createDataSetApiRequest } from "@filoz/synapse-core/sp";
import { getPDPProvider } from "@filoz/synapse-core/sp-registry";
import { folderRegistryAbi, folderRegistryV2Abi } from "fil-folders";
import { lockedAccountAbi, lockedFactoryAbi, type SponsorOwner } from "../src/sponsored-abi.js";
import { generateWrappedPoolSession, unwrapPoolSessionKey, type WrappedPoolSession } from "./pool-session.js";
import { AuthError, parseIdentityId, passkeyId, verifyAuth, type Identity } from "./auth.js";
import { DEFAULT_PRICING, creditFor, poolTopUp, pricingFromEnv, type Pricing } from "./pricing.js";
import { RateLimiter } from "./ratelimit.js";
import { DatasetMetadataError, MAX_PRIVATE_DATASETS, parseDatasetRequestMetadata, poolPrivateMetadata, privateDatasetOnChainMetadata, type PrivateDatasetMetadata } from "./private-dataset.js";
import { SponsorWalletRelayer, chainFor, publicClient, relayRpcUrls, type Relayer } from "./relayer.js";
import { sweepAccount, type SweepResult } from "./sweeplib.js";
import { assertLivemode, assertStripeObjectMode, assertStripeSecrets, checkoutSessionIdForPaymentIntent, createCheckoutSession, estimateStripeFeeCents, fakeCheckoutSession, paymentRefundedCents, refundPayment, retrieveCheckoutSession, stripeFeeCents, verifyStripeSignature, type CheckoutSession, type Network } from "./stripe.js";
import { DEMO_PRIMER_CENTS, DEMO_PRIMER_CHECKOUT_PATH, DEMO_PRIMER_LINE_NAME, DEMO_PRIMER_SLUG, isDemoPrimerMetadata, isDemoPrimerPath } from "./demo-primer.js";
import { FINALITY_EPOCHS, receiptFate, waitForReceipt, waitForTxInHead, type RecordedInclusion } from "../src/receipt.js";
import { assertRelayAllowed, blockAccount, emptyGasState, gasStatus, lifetimeCapWei, limitsFromEnv, recordRelayFailure, releaseGas, reserveGas, reservedCostWei, resetLifetimeCounters, settleGas, GasBudgetError, type GasBudgetLimits, type GasBudgetState } from "./gas-budget.js";
import { EXECUTE_TYPES, executeDomain } from "../src/sponsored-abi.js";
import { privateKeyToAccount } from "viem/accounts";
import {
  DEFAULT_POOL_CARE,
  ageDays,
  createdAtFromSessionExpiry,
  decideSpareCare,
  effectiveRate,
  poolCareFromEnv,
  runwayDays,
  settledPayAccount,
  topUpToMonths,
  type PoolCareConfig,
  countRefillBlockingFailures,
} from "./pool-care.js";
import {
  alertStatusView,
  alertThresholdsFromEnv,
  classifyBalances,
  composeAlertEmail,
  decideBalanceAlert,
  fmtToken,
  usdfcReserveNeed,
  type AlertAction,
  type AlertLevel,
  type AlertThresholds,
  type BalanceAlertRecord,
} from "./balance-alerts.js";
import { ASSIGN_GAS, assignGasLimit, isOutOfGasRevert, shouldEstimateAssignGas } from "./assign-gas.js";

const ZERO32 = `0x${"0".repeat(64)}` as Hex;
const ZERO_ADDRESS = getAddress(`0x${"0".repeat(40)}`);
const ACCOUNT_TTL_SEC = 365n * 86400n;
/** Curio contract (Andy, t252u): a session key handed to a buyer must have at least this much validity left; the client refreshes below it too. */
export const POOL_SESSION_MIN_SEC = 2 * 60 * 60;
/** Life of a pre-built pool key (capped at the account's own expiry). Spares carry ~15 days, so a buyer gets at least ~15 days; the client renews at < 24 h. */
export const POOL_SESSION_TTL_SEC = 30 * 24 * 60 * 60;
// Padded FEVM gas for prepareSession; assign uses assignGasLimit() (estimate or 500M floor).
// A 250M cap still OOGed on Calibration 2026-11-29 (248.2M used; estimate 338.7M). Cron retried
// the same cap, so the spare stayed unassigned and addPieces returned InvalidSignature.
const PREPARE_SESSION_GAS = 40_000_000n;

function markTiming(credit: CreditRecord, stage: string, extra: Record<string, string | number | undefined> = {}): void {
  const at = new Date().toISOString();
  const session = extra.session;
  const rest = { ...extra };
  delete rest.session;
  credit.timing = { ...(credit.timing ?? {}), [`${stage}At`]: at, ...rest };
  console.log(`[handover-timing] ${JSON.stringify({ stage, at, ...rest, session: typeof session === "string" ? `…${session.slice(-8)}` : undefined })}`);
}
const poolAccountAbi = parseAbi(["function unassigned() view returns (bool)"]);
const payAbi = parseAbi([
  "function deposit(address token, address to, uint256 amount) payable",
  "function accounts(address token, address owner) view returns (uint256 funds, uint256 lockupCurrent, uint256 lockupRate, uint256 lockupLastSettledAt)",
]);

/** One-line error text for logs: Workers' log pipe drops a second console argument, so everything goes in one string. */
export function describeError(error: unknown): string {
  if (!(error instanceof Error)) return String(typeof error === "object" ? JSON.stringify(error) : error).slice(0, 600);
  const extra = error as Error & { shortMessage?: string; details?: string; cause?: unknown };
  const parts = [`${error.name}: ${error.message}`.slice(0, 400)];
  if (extra.shortMessage && !error.message.startsWith(extra.shortMessage)) parts.push(`short=${extra.shortMessage.slice(0, 200)}`);
  if (extra.details) parts.push(`details=${String(extra.details).slice(0, 200)}`);
  if (extra.cause instanceof Error) parts.push(`cause=${extra.cause.name}: ${extra.cause.message.slice(0, 200)}`);
  const frame = error.stack?.split("\n").slice(1, 4).map((line) => line.trim()).join(" < ");
  if (frame) parts.push(`at ${frame.slice(0, 300)}`);
  return parts.join(" | ");
}

export interface SponsorConfig {
  network: Network;
  chainId: number;
  factory: Address;
  /** Previous (v1 clone) factory; /execute still accepts those accounts. */
  legacyFactory?: Address;
  beacon?: Address;
  registry?: Address;
  providerId: bigint;
  statePath?: string;
  contracts: { pay: Address; usdfc: Address; fwss: Address; pdp: Address; skr?: Address };
  pricing?: Pricing;
  /** Warm pool: ready accounts to keep (0 disables) and the USDFC each holds. */
  /**
   * size: warm-pool target. preregSize/preregLive: the larger target that applies only once spares can carry a session key
   * pre-registered on chain (installPoolSession, the V3 upgrade) AND the operator sets preregLive; until then `size` rules.
   */
  pool?: { size: number; seedUsdfc: string; preregSize?: number; preregLive?: boolean };
  /** Top up or retire stale unassigned spares (cron, both networks). */
  poolCare?: PoolCareConfig;
  /** Low-balance emails from the cron (both networks). Absent or enabled=false disables sending. */
  alerts?: AlertThresholds;
  /** Checkout is refused (503) unless the sponsor holds at least this much FIL, plus USDFC for the charge. */
  minSponsorFil?: string;
  /** /status and /health report "low" below these (warn before checkout pauses). */
  lowFil?: string;
  lowUsdfc?: string;
  /** Paid credits that wait this long for sponsor funds are refunded through Stripe. */
  refundAfterHours?: number;
  stripe: {
    secretKey?: string;
    webhookSecret?: string;
    /** Calibration only, and only without a secret key: checkout returns a local session and the webhook is simulated. */
    fake?: boolean;
    /** success/cancel URLs must start with one of these (empty = any, Calibration only). */
    allowedOrigins: string[];
  };
  limits?: { executePerMinute?: number; executeIpPerMinute?: number; setupPerHour?: number; checkoutPerHour?: number; checkoutIpPerHour?: number; primerIpPerHour?: number };
  /** Accounts to retry `sweep` on (cron), until something is swept. */
  sweepAccounts?: Address[];
  /** Calibration-only throwaway TEST accounts to admin-sweep (assigned or not) each cron tick; funds go to the fixed treasury. */
  sweepTestAccounts?: Address[];
  gasLimits?: GasBudgetLimits;
}

export interface UserRecord {
  owner: SponsorOwner;
  account: Address;
  sessionExpiry: string;
  credentialId?: string;
  dataSetId?: string;
  providerId?: string;
  dataSetTx?: Hex;
  /** "pool" (warm handover) or "create" (slow path). */
  via?: "pool" | "create";
  /** read=restricted data sets opened for this account (see private-dataset.ts). */
  privateDataSets?: { dataSetId: string; txHash: Hex; providerId: string; createdAt: string }[];
  /** Off-chain session grant issued at Stripe confirmation, valid until the on-chain key lands (or expiry). */
  grantedSession?: { key: Address; expiry: string };
  /**
   * Session keys the sponsor accepted off-chain for sponsor requests (/dataset) at once, while the owner-signed
   * addSessionKey Execute lands on chain in the background. Never extends what the key may do on chain.
   */
  grantedSessions?: Record<string, GrantedSession>;
}

export interface GrantedSession {
  expiry: string;
  at: number;
  status: "pending" | "landed";
  hash?: Hex;
  /** Owner-signed execute calldata (addSessionKey), kept so the server can rebroadcast it if the tx is dropped. */
  call?: Hex;
  account?: Address;
  nonce?: string;
  deadline?: string;
}

export interface PoolEntry {
  account: Address;
  salt: string;
  sessionExpiry: string;
  /** "retired": swept back (failed build, or trimmed above the pool target). "trimming": sweep in flight. */
  status: "seeding" | "ready" | "assigning" | "assigned" | "failed" | "retired" | "trimming";
  dataSetId?: string;
  dataSetTx?: Hex;
  providerId?: string;
  /** True when dataSetId is a pre-made private (placeholder) data set. Absent/false + dataSetId = legacy public spare. */
  privateDataset?: boolean;
  hashes: Hex[];
  assignedTo?: string;
  /** Factory that deployed this account (tagged on new builds; inferred from the chain when missing). */
  factory?: Address;
  /** ISO time the account entered the pool (build). Used for max-age retirement. */
  createdAt?: string;
  /** Pre-built session key (private key encrypted at rest). Deleted after the buyer claims it. */
  poolSession?: WrappedPoolSession;
  /** Last Filecoin Pay snapshot from cron or /status. */
  pay?: { available: string; lockup: string; ratePerMonth: string; runwayDays: number; checkedAt: string };
  /** Last care action (top-up, retire, skip). */
  care?: { at: string; action: string; amount?: string; hash?: Hex; error?: string };
  error?: string;
}

export interface CreditRecord {
  identity: string;
  /** Network this purchase was credited on. Must equal config.network at assign. */
  network?: Network;
  account?: Address;
  chargeCents: number;
  feeCents: number;
  netCents: number;
  reserveCents: number;
  setupCents: number;
  creditCents: number;
  /** USDFC the user ends up with from this purchase (incl. a pooled account's seed). */
  usdfc: string;
  /** USDFC actually sent by the sponsor in this step (top-up above the pool seed, or the full credit). */
  depositUsdfc: string;
  path?: "pool" | "create" | "topup";
  /** awaiting-funds: paid, nothing sent yet, sponsor short of USDFC/FIL; retried by cron, refunded after refundAfterHours. */
  status: "pending" | "done" | "failed" | "awaiting-funds" | "refunded";
  hashes: Hex[];
  paidAt?: string;
  paymentIntent?: string;
  credential?: string;
  refundId?: string;
  /** Automatic retries of a paid credit that ended `failed` (see retryFailedCredits). */
  retries?: number;
  nextRetryAt?: string;
  hash?: Hex;
  error?: string;
  sessionKey?: Address;
  sessionExpiry?: string;
  /**
   * The browser session key the owner named in its signed POST /checkout. A pool bind replaces `sessionKey` with the
   * spare's key; this one may still sign the one-time /claim-session-key for this credit (no second passkey prompt).
   */
  checkoutKey?: Address;
  /** Wrapped pool session key moved off the spare at bind; deleted after one claim. */
  poolSessionEnc?: Hex;
  poolSessionClaimed?: boolean;
  /** Included handover txs, recorded at inclusion (not finality). */
  inclusion?: { kind: string; hash: Hex; blockNumber: string; blockHash: Hex }[];
  finality?: "sent" | "included" | "finalized" | "dropped";
  /** Head block when the current handover tx was broadcast or last rebroadcast. */
  sentAtBlock?: string;
  rebroadcasts?: number;
  /** Handover hashes superseded by same-nonce fee bumps; any of them may be the one that is mined. */
  replacedHashes?: string[];
  /** Stripe dispute or refund on this payment: the account loses sponsored gas. */
  disputed?: { type: string; at: string; id?: string };
  /** Signed fields (incl. nonce) of every tx sent for this credit, keyed by lower-case hash: resends reuse the nonce. */
  sentTxs?: Record<string, StoredTx>;
  /** End-to-end handover timestamps (ISO) and durations (ms) for latency traces. */
  timing?: Record<string, string | number | undefined>;
}

/** A broadcast tx, JSON-safe (bigints as decimal strings). */
export interface StoredTx {
  label: string;
  hash: Hex;
  nonce: number;
  gas: string;
  to?: Address;
  data: Hex;
  value: string;
  maxFeePerGas: string;
  maxPriorityFeePerGas: string;
}

export interface SponsorState {
  users: Record<string, UserRecord>;
  checkouts: Record<string, { identity: string; cents: number; first: boolean; at?: number; sessionKey?: Address; sessionExpiry?: string }>;
  credits: Record<string, CreditRecord>;
  pool: Record<string, PoolEntry>;
  /** Deferred sweeps: last attempt per account. */
  sweeps: Record<string, SweepResult & { at: string }>;
  /** Per-account sponsor gas budget (Durable Object). */
  gas?: { budget: GasBudgetState };
  /** Singleton alert records (key "balance"). */
  alerts?: Record<string, BalanceAlertRecord>;
}

export interface SponsorRequest {
  method: string;
  /** Path and query, e.g. "/credits?session=cs_…". */
  url: string;
  header(name: string): string | undefined;
  body: string;
}

export interface SponsorResponse {
  status: number;
  body: unknown;
  headers?: Record<string, string>;
}

export const CORS_HEADERS = { "content-type": "application/json", "access-control-allow-origin": "*", "access-control-allow-headers": "content-type" } as const;

export class HttpError extends Error {
  constructor(readonly status: number, message: string, readonly extra?: Record<string, unknown>) {
    super(message);
  }
}

/** Body fields never choose the route. If the client names a network or chainId, it must match this handler. */
export function assertBodyMatchesNetwork(body: Record<string, unknown>, network: Network, chainId: number): void {
  if (body.network != null && String(body.network) !== network) {
    throw new HttpError(400, `network ${String(body.network)} does not match ${network}`);
  }
  for (const key of ["chainId", "chain"] as const) {
    const value = body[key];
    if (value == null) continue;
    const numeric = Number(value);
    if (Number.isFinite(numeric) && numeric !== chainId) throw new HttpError(400, `${key} ${String(value)} does not match ${chainId}`);
    if (!Number.isFinite(numeric) && String(value) !== network && String(value) !== String(chainId)) {
      throw new HttpError(400, `${key} ${String(value)} does not match ${chainId}`);
    }
  }
}

export function configFromEnv(env: Record<string, string | undefined>, opts: { statePath?: string } = {}): SponsorConfig {
  const factory = env.SPONSOR_FACTORY;
  if (!factory) throw new Error("Set SPONSOR_FACTORY");
  const network: Network = env.SPONSOR_NETWORK === "mainnet" ? "mainnet" : "calibration";
  const chain = chainFor(network);
  const contracts = chain.contracts as unknown as Record<string, { address: Address }>;
  const config: SponsorConfig = {
    network,
    chainId: chain.id,
    factory: getAddress(factory),
    legacyFactory: env.SPONSOR_FACTORY_LEGACY && isAddress(env.SPONSOR_FACTORY_LEGACY) ? getAddress(env.SPONSOR_FACTORY_LEGACY) : undefined,
    beacon: env.SPONSOR_BEACON && isAddress(env.SPONSOR_BEACON) ? getAddress(env.SPONSOR_BEACON) : undefined,
    registry: env.SPONSOR_REGISTRY && isAddress(env.SPONSOR_REGISTRY) ? getAddress(env.SPONSOR_REGISTRY) : undefined,
    providerId: BigInt(env.SPONSOR_PROVIDER_ID ?? "2"),
    statePath: env.SPONSOR_STATE ?? opts.statePath,
    contracts: {
      pay: getAddress(contracts.filecoinPay!.address),
      usdfc: getAddress(contracts.usdfc!.address),
      fwss: getAddress(contracts.fwss!.address),
      pdp: getAddress(contracts.pdp!.address),
      ...(contracts.sessionKeyRegistry?.address ? { skr: getAddress(contracts.sessionKeyRegistry.address) } : {}),
    },
    pricing: pricingFromEnv(env),
    pool: {
      size: Number(env.SPONSOR_POOL_SIZE ?? 2),
      seedUsdfc: env.SPONSOR_POOL_SEED_USDFC ?? "1",
      ...(env.SPONSOR_POOL_SIZE_PREREG ? { preregSize: Number(env.SPONSOR_POOL_SIZE_PREREG) } : {}),
      preregLive: env.SPONSOR_POOL_PREREG_LIVE === "1",
    },
    poolCare: poolCareFromEnv(env),
    minSponsorFil: env.SPONSOR_MIN_FIL ?? "0.005",
    lowFil: env.SPONSOR_LOW_FIL ?? "0.05",
    lowUsdfc: env.SPONSOR_LOW_USDFC ?? "20",
    refundAfterHours: Number(env.SPONSOR_REFUND_AFTER_HOURS ?? 24),
    stripe: {
      secretKey: env.STRIPE_SECRET_KEY || undefined,
      webhookSecret: env.STRIPE_WEBHOOK_SECRET || undefined,
      fake: env.SPONSOR_STRIPE_FAKE === "1",
      allowedOrigins: (env.SPONSOR_ALLOWED_ORIGINS ?? "").split(",").map((value) => value.trim()).filter(Boolean),
    },
    sweepAccounts: (env.SPONSOR_SWEEP_ACCOUNTS ?? "").split(",").map((value) => value.trim()).filter((value) => isAddress(value)).map((value) => getAddress(value)),
    sweepTestAccounts: env.SPONSOR_NETWORK === "mainnet" ? [] : (env.SPONSOR_SWEEP_TEST_ACCOUNTS ?? "").split(",").map((value) => value.trim()).filter((value) => isAddress(value)).map((value) => getAddress(value)),
    gasLimits: limitsFromEnv(env),
  };
  config.alerts = alertThresholdsFromEnv(env, {
    poolSize: Math.max(config.pool?.size ?? 0, config.pool?.preregLive ? (config.pool?.preregSize ?? 0) : 0),
    seedUsdfc: config.pool?.seedUsdfc ?? "1",
    care: config.poolCare ?? { minRunwayDays: 45, topUpMonths: 3, maxAgeDays: 90 },
    pricing: config.pricing!,
  });
  validateConfig(config);
  return config;
}

export function validateConfig(config: SponsorConfig): void {
  const { stripe, network } = config;
  assertStripeSecrets(stripe.secretKey, stripe.webhookSecret, network);
  if (stripe.fake && (network !== "calibration" || stripe.secretKey)) throw new Error("SPONSOR_STRIPE_FAKE is for Calibration without a Stripe key");
  if (network === "mainnet") {
    if (!stripe.secretKey || !stripe.webhookSecret) throw new Error("Mainnet needs STRIPE_SECRET_KEY (live) and STRIPE_WEBHOOK_SECRET");
    if (!stripe.allowedOrigins.length) throw new Error("Mainnet needs SPONSOR_ALLOWED_ORIGINS for Checkout redirects");
  }
  const pricing = config.pricing ?? DEFAULT_PRICING;
  if (pricing.minFirstCents < pricing.setupCents || pricing.maxCents < pricing.minFirstCents) throw new Error("bad pricing bounds");
}

function asAddress(value: unknown, name: string): Address {
  if (typeof value !== "string" || !isAddress(value)) throw new HttpError(400, `${name} must be an address`);
  return getAddress(value);
}

function asBytes32(value: unknown, name: string): Hex {
  if (typeof value !== "string" || !isHex(value) || value.length !== 66) throw new HttpError(400, `${name} must be bytes32`);
  return value.toLowerCase() as Hex;
}

function ownerArgs(identity: Identity): readonly [Address, Hex, Hex] {
  if (identity.kind === "eoa") return [identity.address, ZERO32, ZERO32];
  if (identity.kind === "passkey") return [ZERO_ADDRESS, identity.x, identity.y];
  throw new HttpError(403, "session keys cannot own accounts");
}

function ownerOf(identity: Identity): SponsorOwner {
  if (identity.kind === "eoa") return { kind: "eoa", address: identity.address };
  if (identity.kind === "passkey") return { kind: "passkey", x: identity.x, y: identity.y };
  throw new HttpError(403, "session keys cannot own accounts");
}

export interface SponsorDeps {
  pub?: PublicClient;
  relayer?: Relayer & { sent?: { label: string; hash: Hex }[] };
  /** Sponsor hot-wallet key, when no `relayer` is given. */
  sponsorKey?: Hex;
  rpc?: string;
  fetch?: typeof fetch;
  openDataset?: (account: Address, metadata: Record<string, string>) => Promise<{ dataSetId: string; txHash: Hex }>;
  /** Persisted state to resume from, and where to write it after every change. */
  state?: Partial<SponsorState>;
  persist?: (state: SponsorState) => void;
  /** Clock (tests). */
  now?: () => number;
  /** Rebroadcast a still-pending handover tx if it is not in a head within this many epochs. Default 2. */
  includeWithinEpochs?: number;
  /** Tests: terminate a retiring spare without an owner signature. */
  terminatePoolDataset?: (account: Address, dataSetId: string) => Promise<{ hash?: Hex }>;
  /** Deliver a low-balance / recovery / reminder email. Absent = record the skip on /status. */
  sendEmail?: (msg: { to: string; from: string; subject: string; text: string }) => Promise<{ channel: "email-routing" | "resend" } | void>;
}

function randomHex(bytes: number): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) => b.toString(16).padStart(2, "0")).join("");
}

export function createSponsorCore(config: SponsorConfig, deps: SponsorDeps = {}) {
  validateConfig(config);
  const pricing = config.pricing ?? DEFAULT_PRICING;
  const baseSize = config.pool?.size ?? 0;
  const preregSize = config.pool?.preregSize ?? 0;
  /** In-memory: a probe build did not come out pre-registered, so the larger target is off until this time. */
  let preregFallbackUntil = 0;
  /** The bigger, pre-registered-only pool applies only when configured live, larger than the base, and not in fallback. */
  const preregActive = () => Boolean(config.pool?.preregLive) && preregSize > baseSize && now() >= preregFallbackUntil;
  /** Fewer counting spares than the target (sync; keeps the Durable Object alarm armed while the gate retires/fills). */
  const poolShort = () => Object.values(state.pool).filter(countsToTarget).length < poolTarget() || (preregActive() && Object.values(state.pool).some((e) => e.status === "ready" && hasPrivateSpareDataset(e) && !isPrereg(e)));
  const poolTarget = () => (preregActive() ? preregSize : baseSize);
  const isPrereg = (entry: PoolEntry) => entry.poolSession?.installed === "skr";
  /** Whether a spare counts toward the target: all do, except under the pre-registered gate where only keyed ones do. */
  const countsToTarget = (entry: PoolEntry) => entry.status === "seeding" || (hasPrivateSpareDataset(entry) && (!preregActive() || isPrereg(entry)));
  const seed = parseUnits(config.pool?.seedUsdfc ?? "1", 18);
  const now = deps.now ?? (() => Date.now());
  const pub = deps.pub ?? publicClient({ network: config.network, rpc: deps.rpc });
  if (!deps.relayer && !deps.sponsorKey) throw new Error("Set SPONSOR_KEY");
  const relayer = deps.relayer ?? new SponsorWalletRelayer(deps.sponsorKey!, { network: config.network, rpc: deps.rpc });
  const includeWithinEpochs = deps.includeWithinEpochs ?? 2;
  const maxRebroadcasts = 8;
  const receiptWait = (hash: Hex) => waitForReceipt(pub, hash, { rpcUrls: deps.pub ? undefined : relayRpcUrls(config.network, deps.rpc) });
  const { pay: PAY, usdfc: USDFC, fwss: FWSS, pdp: PDP } = config.contracts;
  const loaded = deps.state ?? {};
  const state: SponsorState = {
    users: loaded.users ?? {},
    checkouts: loaded.checkouts ?? {},
    credits: loaded.credits ?? {},
    pool: loaded.pool ?? {},
    sweeps: loaded.sweeps ?? {},
    gas: { budget: loaded.gas?.budget ?? emptyGasState() },
    alerts: loaded.alerts ?? {},
  };
  const gasLimits = config.gasLimits ?? limitsFromEnv();
  // A pool build interrupted by a restart (or an evicted Durable Object) is not resumable: park it for a sweep.
  for (const entry of Object.values(state.pool)) {
    if (entry.status === "seeding") Object.assign(entry, { status: "failed", error: "interrupted while seeding" });
  }
  const save = () => deps.persist?.(state);
  // Session allowlist switch: session-key calls no longer count toward the lifetime cap, so clear the old counters once.
  if (state.gas && resetLifetimeCounters(state.gas.budget, now()) > 0) save();
  const seen = new Map<string, number>();
  const limits = {
    execute: new RateLimiter(config.limits?.executePerMinute ?? 30, 60_000, now),
    executeIp: new RateLimiter(config.limits?.executeIpPerMinute ?? 120, 60_000, now),
    checkoutIp: new RateLimiter(config.limits?.checkoutIpPerHour ?? 30, 3_600_000, now),
    setup: new RateLimiter(config.limits?.setupPerHour ?? 20, 3_600_000, now),
    checkout: new RateLimiter(config.limits?.checkoutPerHour ?? 10, 3_600_000, now),
    primerIp: new RateLimiter(config.limits?.primerIpPerHour ?? 10, 3_600_000, now),
  };

  const recordFor = (identity: Identity): UserRecord | undefined =>
    identity.kind === "session" ? Object.values(state.users).find((record) => record.account === identity.account) : state.users[identity.id];
  const identityOfAccount = (account: Address) => Object.entries(state.users).find(([, record]) => record.account === account)?.[0];

  async function authenticate(action: string, body: Record<string, unknown>, limiter: RateLimiter): Promise<Identity> {
    let identity: Identity;
    try {
      identity = await verifyAuth({
        chainId: config.chainId,
        action,
        body,
        seen,
        sessionExpiry: async (account, key) => {
          const id = identityOfAccount(account);
          if (!id) return 0n;
          const record = state.users[id];
          const grant = record?.grantedSession;
          if (grant && getAddress(grant.key) === getAddress(key)) {
            const exp = BigInt(grant.expiry);
            if (exp > BigInt(Math.floor(now() / 1000))) return exp;
          }
          const multi = record?.grantedSessions?.[key.toLowerCase()];
          if (multi) {
            const exp = BigInt(multi.expiry);
            if (exp > BigInt(Math.floor(now() / 1000))) return exp;
          }
          return (await pub.readContract({ address: account, abi: lockedAccountAbi, functionName: "sessionSigners", args: [key] })) as bigint;
        },
      });
    } catch (error) {
      if (error instanceof AuthError) throw new HttpError(401, error.message);
      throw error;
    }
    if (!limiter.take(`${action}:${identity.id}`)) throw new HttpError(429, "rate limited");
    return identity;
  }

  /**
   * /claim-session-key: the owner (passkey/EOA), or the browser key the owner named in its signed /checkout for this
   * very credit. That key never leaves the buyer's browser; it can only claim this credit's pool key, once.
   */
  async function authenticateClaim(body: Record<string, unknown>): Promise<Identity> {
    const auth = body.auth as { kind?: string } | undefined;
    if (auth?.kind !== "session") return authenticate("claim-session-key", body, limits.setup);
    const credit = typeof body.session === "string" ? state.credits[body.session] : undefined;
    let identity: Identity;
    try {
      identity = await verifyAuth({
        chainId: config.chainId,
        action: "claim-session-key",
        body,
        seen,
        sessionExpiry: async (account, key) => {
          if (!credit?.checkoutKey || !credit.account || getAddress(credit.account) !== account || getAddress(credit.checkoutKey) !== key) return 0n;
          return BigInt(Math.floor(now() / 1000) + 60);
        },
      });
    } catch (error) {
      if (error instanceof AuthError) throw new HttpError(401, error.message);
      throw error;
    }
    if (!limits.setup.take(`claim-session-key:${identity.id}`)) throw new HttpError(429, "rate limited");
    return identity;
  }

  // ---------------------------------------------------------------- chain helpers (all sends go through `relayer`)

  async function ensureAllowance(spender: Address, amount: bigint): Promise<void> {
    if (amount <= 0n) return;
    const allowance = await pub.readContract({ address: USDFC, abi: erc20Abi, functionName: "allowance", args: [relayer.address, spender] });
    if (allowance < amount) await relayer.relay({ to: USDFC, label: `USDFC approve ${spender}`, data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [spender, parseUnits("1000000", 18)] }) });
  }

  async function deposit(account: Address, amount: bigint, label: string, onSent?: (hash: Hex) => void): Promise<Hex> {
    await ensureAllowance(PAY, amount);
    const hash = await relayer.send({ to: PAY, label, data: encodeFunctionData({ abi: payAbi, functionName: "deposit", args: [USDFC, account, amount] }) });
    onSent?.(hash);
    const receipt = await receiptWait(hash);
    if (receipt.status !== "success") throw new Error(`deposit reverted: ${hash}`);
    return hash;
  }

  async function creditPosition(account: Address): Promise<{ available: string; lockup: string }> {
    const epoch = await pub.getBlockNumber();
    const [funds, lockupCurrent, lockupRate, settledAt] = (await pub.readContract({ address: PAY, abi: payAbi, functionName: "accounts", args: [USDFC, account] })) as readonly bigint[];
    const settled = settledPayAccount(funds, lockupCurrent, lockupRate, settledAt, epoch);
    return { available: formatUnits(settled.available, 18), lockup: formatUnits(settled.lockup, 18) };
  }

  /** admin allowDataSet + provider createDataSet with the keyless signature (r = s = 1, v = 27). */
  const DATASET_RETRY_MS = 10_000;
  async function openDataset(account: Address, metadata: Record<string, string>): Promise<{ dataSetId: string; txHash: Hex }> {
    if (deps.openDataset) return deps.openDataset(account, metadata);
    const keys = Object.keys(metadata).sort();
    const values = keys.map((key) => String(metadata[key]));
    const clientDataSetId = BigInt(Date.now());
    // Any chain/provider failure below used to surface as a bare 500 "internal error": say what happened, and for a
    // lack of credits answer 402 with the buyer's available amount so the app can ask for a top-up.
    const failed = async (what: string, error: unknown): Promise<never> => {
      if (error instanceof HttpError) throw error;
      const text = (error instanceof Error ? `${error.message} ${(error as { shortMessage?: string; details?: string }).shortMessage ?? ""} ${(error as { details?: string }).details ?? ""}` : String(error)).replace(/\s+/g, " ").trim();
      const position = await creditPosition(account).catch(() => undefined);
      console.error(`[sponsor] open data set for ${account}: ${what}: ${describeError(error)}`);
      const lacking = /insufficient|lockup|allowance|not enough|funds|balance|exceed/i.test(text);
      if (lacking) {
        throw new HttpError(402, "Not enough storage credits to open another data set. Add credits, then try again.", {
          code: "insufficient_credits",
          ...(position ? { availableUsdfc: position.available, lockedUsdfc: position.lockup } : {}),
          stage: what,
        });
      }
      throw new HttpError(502, `Could not open the data set (${what}): ${text.slice(0, 200)}`, { code: "dataset_open_failed", stage: what, ...(position ? { availableUsdfc: position.available } : {}) });
    };
    try {
      await relayer.relay({ to: account, label: `allowDataSet ${account}`, data: encodeFunctionData({ abi: lockedAccountAbi, functionName: "allowDataSet", args: [config.providerId, clientDataSetId, keys, values] }) });
    } catch (error) {
      return failed("allow", error);
    }
    const provider = (await getPDPProvider(pub as never, { providerId: config.providerId } as never)) as { pdp?: { serviceURL?: string }; products?: { PDP?: { data?: { serviceURL?: string } } } };
    const serviceURL = provider.pdp?.serviceURL ?? provider.products?.PDP?.data?.serviceURL;
    if (!serviceURL) throw new HttpError(502, `provider ${config.providerId} has no PDP service URL`);
    const one = `0x${"0".repeat(63)}1` as Hex;
    const signature = encodePacked(["bytes32", "bytes32", "uint8"], [one, one, 27]);
    const extraData = encodeAbiParameters(
      [{ type: "address" }, { type: "uint256" }, { type: "string[]" }, { type: "string[]" }, { type: "bytes" }],
      [account, clientDataSetId, keys, values, signature],
    );
    let created: { txHash: Hex } | undefined;
    // Filecoin applies a tipset's messages in the next one: right after allowDataSet's receipt the provider's gas
    // estimate can still see the old state and FWSS answers InvalidSignature (keyless signer not logged in yet).
    // Retry that case for about a minute instead of failing the user's dataset (found on FOC devnet).
    for (let attempt = 0; !created; attempt++) {
      try {
        created = await createDataSetApiRequest({ serviceURL, recordKeeper: FWSS, extraData });
      } catch (error) {
        const text = `${error instanceof Error ? error.message : String(error)} ${(error as { details?: string })?.details ?? ""}`;
        if (attempt >= 6 || !/InvalidSignature/.test(text)) return failed("provider", error);
        await new Promise((resolve) => setTimeout(resolve, DATASET_RETRY_MS));
      }
    }
    let receipt: Awaited<ReturnType<typeof receiptWait>>;
    try {
      receipt = await receiptWait(created.txHash);
    } catch (error) {
      return failed("confirm", error);
    }
    if (receipt.status !== "success") throw new HttpError(402, "The data set could not be opened (likely not enough storage credits). Add credits, then try again.", { code: "insufficient_credits", stage: "reverted", hash: created.txHash });
    const log = receipt.logs.find((entry) => getAddress(entry.address) === PDP && entry.topics[1]);
    if (!log?.topics[1]) throw new HttpError(502, "createDataSet receipt has no DataSetCreated log");
    return { dataSetId: BigInt(log.topics[1]).toString(), txHash: created.txHash };
  }

  const datasetMetadata = () => ({ app: "fifolders", volume: "FiFolders", created: new Date().toISOString() });

  // ---------------------------------------------------------------- warm pool

  let refilling: Promise<void> | null = null;
  /** Legacy public data set on a spare — never hand these to a buyer; retire them. */
  const hasPublicSpareDataset = (entry: PoolEntry) => Boolean(entry.dataSetId) && !entry.privateDataset;
  /** Pre-made private data set: these are the only spares a buyer may be assigned. */
  const hasPrivateSpareDataset = (entry: PoolEntry) => Boolean(entry.dataSetId) && Boolean(entry.privateDataset);
  const isAssignableSpare = (entry: PoolEntry) => entry.status === "ready" && hasPrivateSpareDataset(entry) && !assigningNow.has(entry.account);
  const poolCount = (...statuses: PoolEntry["status"][]) => Object.values(state.pool).filter((entry) => statuses.includes(entry.status)).length;

  async function isFactoryAccount(factory: Address, account: Address): Promise<boolean> {
    return Boolean(await pub.readContract({ address: factory, abi: lockedFactoryAbi, functionName: "isAccount", args: [account] }).catch(() => false));
  }

  /** Ready/seeding accounts of the current factory. Untagged entries are current unless they only exist on the legacy factory. */
  async function poolOnCurrentFactory(...statuses: PoolEntry["status"][]): Promise<PoolEntry[]> {
    const out: PoolEntry[] = [];
    for (const entry of Object.values(state.pool)) {
      if (!statuses.includes(entry.status)) continue;
      if (entry.factory) {
        if (getAddress(entry.factory) === getAddress(config.factory)) out.push(entry);
        continue;
      }
      if (config.legacyFactory && (await isFactoryAccount(config.legacyFactory, entry.account)) && !(await isFactoryAccount(config.factory, entry.account))) {
        entry.factory = config.legacyFactory;
        continue;
      }
      if (await isFactoryAccount(config.factory, entry.account)) entry.factory = config.factory;
      out.push(entry);
    }
    return out;
  }

  async function buildPooled(): Promise<PoolEntry> {
    const salt = BigInt(`0x${randomHex(8)}`);
    const sessionExpiry = BigInt(Math.floor(Date.now() / 1000)) + ACCOUNT_TTL_SEC;
    const account = getAddress((await pub.readContract({ address: config.factory, abi: lockedFactoryAbi, functionName: "predict", args: [ZERO_ADDRESS, ZERO32, ZERO32, salt, sessionExpiry] })) as Address);
    const entry: PoolEntry = { account, salt: salt.toString(), sessionExpiry: sessionExpiry.toString(), status: "seeding", hashes: [], factory: config.factory, createdAt: new Date(now()).toISOString() };
    state.pool[account] = entry;
    save();
    try {
      entry.hashes.push((await relayer.relay({ to: config.factory, label: `pool create ${account}`, data: encodeFunctionData({ abi: lockedFactoryAbi, functionName: "createPooled", args: [salt, sessionExpiry] }) })).transactionHash);
      entry.hashes.push(await deposit(account, seed, `pool seed ${account}`));
      // Every spare carries one private data set (placeholder metadata; the buyer adopts it and writes their key-check).
      const opened = await openDataset(account, poolPrivateMetadata());
      Object.assign(entry, { dataSetId: opened.dataSetId, dataSetTx: opened.txHash, providerId: config.providerId.toString(), privateDataset: true, status: "ready" });
      await attachPoolSession(entry);
    } catch (error) {
      entry.status = "failed";
      entry.error = error instanceof Error ? error.message : String(error);
      throw error;
    } finally {
      save();
    }
    return entry;
  }


  /**
   * True when this spare's implementation has `installPoolSession` (admin, unassigned only): simulated from the admin, no tx.
   * The live implementation may not have it yet (the beacon upgrade is Ledger-only), so the worker detects it per spare and
   * falls back to parking the key with `prepareSession`; spares are upgraded to a registered key once the beacon moves.
   */
  async function canInstallPoolSession(account: Address, key: Address, expiry: bigint): Promise<boolean> {
    try {
      await pub.call({ account: relayer.address, to: account, data: encodeFunctionData({ abi: lockedAccountAbi, functionName: "installPoolSession", args: [key, expiry] }) });
      return true;
    } catch {
      return false;
    }
  }

  /** Register the spare's pre-built key on the SessionKeyRegistry now (before any payment), when the implementation allows it. */
  async function registerPoolSession(entry: PoolEntry): Promise<boolean> {
    const session = entry.poolSession;
    if (!session?.address) return false;
    const expiry = BigInt(session.expiry || entry.sessionExpiry);
    if (!(await canInstallPoolSession(entry.account, session.address, expiry))) return false;
    try {
      await relayer.relay({
        to: entry.account,
        label: `installPoolSession ${entry.account}`,
        data: encodeFunctionData({ abi: lockedAccountAbi, functionName: "installPoolSession", args: [session.address, expiry] }),
      });
      session.installed = "skr";
      save();
      return true;
    } catch (error) {
      console.warn("[sponsor] installPoolSession", error instanceof Error ? error.message : error);
      return false;
    }
  }

  /** Generate a session key for a ready spare, encrypt it at rest, register it (installPoolSession) or park it (prepareSession). */
  async function attachPoolSession(entry: PoolEntry): Promise<void> {
    if (entry.status !== "ready" && entry.status !== "seeding") return;
    if (entry.poolSession?.enc || !deps.sponsorKey) return;
    const nowSec = Math.floor(now() / 1000);
    // The key never outlives the account, and a spare with less than 2 h of key life gets no pre-built key at all.
    const keyExpiry = Math.min(Number(entry.sessionExpiry), nowSec + POOL_SESSION_TTL_SEC);
    if (keyExpiry - nowSec < POOL_SESSION_MIN_SEC) return;
    const wrapped = await generateWrappedPoolSession(deps.sponsorKey, String(keyExpiry));
    entry.poolSession = wrapped;
    save();
    if (await registerPoolSession(entry)) return;
    try {
      await relayer.relay({
        to: entry.account,
        label: `prepareSession ${entry.account}`,
        data: encodeFunctionData({ abi: lockedAccountAbi, functionName: "prepareSession", args: [wrapped.address, BigInt(keyExpiry)] }),
      });
      entry.poolSession.installed = "parked";
      save();
    } catch (error) {
      console.warn("[sponsor] pre-build session park", error instanceof Error ? error.message : error);
    }
  }

  /** After the beacon gains installPoolSession: move spares whose key is only parked to a registered key (before they are bought). */
  async function upgradeParkedPoolSession(entry: PoolEntry): Promise<void> {
    if (entry.status !== "ready" || assigningNow.has(entry.account) || entry.poolSession?.installed !== "parked" || !entry.poolSession.address) return;
    if (Number(entry.poolSession.expiry || entry.sessionExpiry) - Math.floor(now() / 1000) < POOL_SESSION_MIN_SEC) return;
    await registerPoolSession(entry);
  }

  async function claimPoolSession(identity: Identity, body: Record<string, unknown>): Promise<{ privateKey: Hex; address: Address; expiry: string }> {
    const sessionId = typeof body.session === "string" ? body.session : "";
    if (!sessionId) throw new HttpError(400, "session required");
    const credit = state.credits[sessionId];
    const byCheckoutKey = identity.kind === "session" && Boolean(credit?.checkoutKey && credit.account) && getAddress(credit!.checkoutKey!) === identity.key && getAddress(credit!.account!) === identity.account;
    if (!credit || (credit.identity !== identity.id && !byCheckoutKey)) throw new HttpError(404, "not found");
    if (credit.status !== "done" || !credit.account) throw new HttpError(404, "not found");
    if (credit.poolSessionClaimed || !credit.poolSessionEnc) throw new HttpError(410, "already claimed or no pre-built key");
    if (!deps.sponsorKey) throw new HttpError(503, "no pre-built key");
    const privateKey = await unwrapPoolSessionKey(deps.sponsorKey, credit.poolSessionEnc);
    credit.poolSessionEnc = undefined;
    credit.poolSessionClaimed = true;
    save();
    const address = credit.sessionKey;
    if (!address) throw new HttpError(500, "internal error");
    return { privateKey, address, expiry: credit.sessionExpiry ?? "" };
  }

  /**
   * Top the pool up to `size` ready accounts (background; one at a time; stops on the first failure).
   * `max` caps builds per call (the Worker's alarm stays well inside its wall-time limit and re-arms).
   */
  function refillPool(opts: { max?: number } = {}): Promise<void> {
    if (!poolTarget()) return Promise.resolve();
    // Clear the latch in `.finally` (async) so a no-op run cannot leave it set.
    refilling ??= (async () => {
      try {
        let built = 0;
        // M5: two failed builds in 6 h (e.g. the provider is down) pause refills instead of burning FIL every tick.
        const recentFailures = countRefillBlockingFailures(Object.values(state.pool), now());
        if (recentFailures >= 2) {
          console.warn("[sponsor] pool refill paused: recent build failures");
          return;
        }
        // Pre-registered gate: build ONE keyed spare first. If it is not pre-registered the upgrade is not really live: fall back
        // to the base target for 6 h without retiring anything. Once a keyed spare exists, retire the rest, then fill up.
        if (preregActive()) {
          const keyed = (await poolOnCurrentFactory("ready")).filter((entry) => hasPrivateSpareDataset(entry) && isPrereg(entry));
          if (!keyed.length) {
            const funds = await sponsorFunds();
            if (funds.usdfc < pendingUsdfc() + seed || funds.fil < minFil() * 2n) return;
            const probe = await buildPooled();
            built += 1;
            if (!isPrereg(probe)) {
              preregFallbackUntil = now() + 6 * 3600_000;
              console.warn("[sponsor] pool: new spare is not pre-registered; staying at the base pool target");
              return;
            }
          }
          await trimPool();
        }
        while ((await poolOnCurrentFactory("ready", "seeding")).filter(countsToTarget).length < poolTarget() && built < (opts.max ?? Infinity)) {
          // Keep owed credits whole: build only with USDFC to spare for the seed, and FIL above the gas reserve.
          const funds = await sponsorFunds();
          if (funds.usdfc < pendingUsdfc() + seed || funds.fil < minFil() * 2n) {
            console.warn("[sponsor] pool refill paused: sponsor wallet low");
            break;
          }
          await buildPooled();
          built += 1;
        }
      } catch (error) {
        console.error("[sponsor] pool refill stopped:", error instanceof Error ? error.message : error);
      }
    })().finally(() => {
      refilling = null;
    });
    return refilling;
  }

  // ---------------------------------------------------------------- checkout + credits

  /** success/cancel URLs: same scheme and host as an allowed entry (port too, if the entry has one), path under its path. */
  function checkRedirect(url: unknown, name: string): string {
    if (typeof url !== "string" || !/^https?:\/\//.test(url)) throw new HttpError(400, `${name} must be an http(s) URL`);
    const origins = config.stripe.allowedOrigins;
    let target: URL;
    try {
      target = new URL(url);
    } catch {
      throw new HttpError(400, `${name} must be an http(s) URL`);
    }
    const allowed = (entry: string) => {
      try {
        const ok = new URL(entry);
        return ok.protocol === target.protocol && ok.hostname === target.hostname && (!ok.port || ok.port === target.port) && target.pathname.startsWith(ok.pathname);
      } catch {
        return false;
      }
    };
    if (origins.length && !origins.some(allowed)) throw new HttpError(400, `${name} origin not allowed`);
    return url;
  }


  /** Unpaid Checkout Sessions kept at most (Stripe expires them after 24 h; cron drops ours after 48 h). */
  const MAX_OPEN_CHECKOUTS = 5_000;
  const CHECKOUT_TTL_MS = 48 * 3_600_000;

  function expireCheckouts(): number {
    let dropped = 0;
    for (const [id, row] of Object.entries(state.checkouts)) {
      if (state.credits[id]) continue;
      if (row.at == null) row.at = now();
      else if (now() - row.at > CHECKOUT_TTL_MS) {
        delete state.checkouts[id];
        dropped += 1;
      }
    }
    if (dropped) save();
    return dropped;
  }

  async function checkout(identity: Identity, body: Record<string, unknown>): Promise<CheckoutSession & { first: boolean }> {
    assertBodyMatchesNetwork(body, config.network, config.chainId);
    if (Object.keys(state.checkouts).length >= MAX_OPEN_CHECKOUTS) expireCheckouts();
    if (Object.keys(state.checkouts).length >= MAX_OPEN_CHECKOUTS) throw new HttpError(503, "Too many open checkouts; please try again later.");
    const record = recordFor(identity);
    if (!record) ownerArgs(identity); // session keys only top up existing accounts
    const first = !record;
    const cents = Math.round(Number(body.usd) * 100);
    const min = first ? pricing.minFirstCents : pricing.minTopUpCents;
    if (!Number.isFinite(cents) || cents < min || cents > pricing.maxCents) throw new HttpError(400, `amount must be from $${(min / 100).toFixed(2)} to $${(pricing.maxCents / 100).toFixed(2)}`);
    const id = record ? (identityOfAccount(record.account) ?? identity.id) : identity.id;
    const lineItems = first
      ? [{ name: "ProvenStorage storage credits", cents: cents - pricing.setupCents }, { name: "Storage account setup (one-time)", cents: pricing.setupCents }]
      : [{ name: "ProvenStorage storage credits", cents }];
    const input = {
      lineItems,
      successUrl: checkRedirect(body.successUrl, "successUrl"),
      cancelUrl: checkRedirect(body.cancelUrl, "cancelUrl"),
      clientReferenceId: record?.account ?? id.slice(0, 200),
      // Embedded Checkout keeps the buyer on the app page (no unload, no re-prompt after payment). Opt-in per request.
      ...(body.embedded === true ? { embedded: true } : {}),
      metadata: {
        identity: id,
        first: first ? "1" : "0",
        network: config.network,
        chainId: String(config.chainId),
        factory: config.factory,
        ...(identity.kind === "passkey" && identity.credentialId ? { credential: identity.credentialId } : {}),
        ...(typeof body.sessionKey === "string" && isAddress(body.sessionKey)
          ? { sessionKey: getAddress(body.sessionKey), ...(body.sessionExpiry != null && /^\d+$/.test(String(body.sessionExpiry)) ? { sessionExpiry: String(body.sessionExpiry) } : {}) }
          : {}),
      },
    };
    await assertFunded(cents, first);
    let session: CheckoutSession;
    if (config.stripe.secretKey) {
      try {
        session = await createCheckoutSession(config.stripe.secretKey, input, deps.fetch);
      } catch (error) {
        // Embedded is an optimization: if Stripe refuses it, hand back the hosted page (no second owner signature).
        if (!("embedded" in input)) throw error;
        const reason = (error instanceof Error ? error.message : String(error)).replace(/sk_(test|live)_\w+/g, "sk_…").slice(0, 200);
        console.warn("[sponsor] embedded checkout refused; hosted fallback:", reason);
        const { embedded: _embedded, ...hosted } = input;
        session = { ...(await createCheckoutSession(config.stripe.secretKey, hosted, deps.fetch)), embeddedError: reason };
      }
    }
    else if (config.stripe.fake) session = fakeCheckoutSession(input);
    else throw new HttpError(503, "Stripe not configured: card payments need STRIPE_SECRET_KEY on the sponsor");
    try {
      assertStripeObjectMode(session, config.network, "checkout session");
    } catch (error) {
      throw new HttpError(400, (error as Error).message);
    }
    const sessionFromBody = typeof body.sessionKey === "string" && isAddress(body.sessionKey)
      ? { sessionKey: getAddress(body.sessionKey), ...(body.sessionExpiry != null && /^\d+$/.test(String(body.sessionExpiry)) ? { sessionExpiry: String(body.sessionExpiry) } : {}) }
      : {};
    state.checkouts[session.id] = { identity: id, cents, first, at: now(), ...sessionFromBody };
    save();
    return { ...session, first };
  }

  /** Calibration-only: a real test-mode Checkout Session so Stripe Link can remember the browser. No passkey, no credit. */
  async function primerCheckout(body: Record<string, unknown>): Promise<CheckoutSession> {
    if (config.network !== "calibration") throw new HttpError(404, "not found");
    if (body.slug != null && String(body.slug) !== DEMO_PRIMER_SLUG) throw new HttpError(404, "not found");
    if (!config.stripe.secretKey) throw new HttpError(503, "Stripe not configured");
    const successUrl = checkPrimerRedirect(body.successUrl, "successUrl");
    const cancelUrl = checkPrimerRedirect(body.cancelUrl, "cancelUrl");
    const session = await createCheckoutSession(config.stripe.secretKey, {
      lineItems: [{ name: DEMO_PRIMER_LINE_NAME, cents: DEMO_PRIMER_CENTS }],
      successUrl,
      cancelUrl,
      clientReferenceId: "demo-primer",
      metadata: { primer: "1", network: config.network, chainId: String(config.chainId) },
    }, deps.fetch);
    try {
      assertStripeObjectMode(session, config.network, "checkout session");
    } catch (error) {
      throw new HttpError(400, (error as Error).message);
    }
    return session;
  }

  function checkPrimerRedirect(url: unknown, name: string): string {
    const href = checkRedirect(url, name);
    if (!isDemoPrimerPath(new URL(href).pathname)) throw new HttpError(400, `${name} must return to the primer page`);
    return href;
  }

  const minFil = () => parseUnits(config.minSponsorFil ?? "0.005", 18);
  const pendingUsdfc = () => Object.values(state.credits).filter((c) => c.status === "pending" || c.status === "awaiting-funds").reduce((sum, c) => sum + BigInt(c.usdfc), 0n);

  async function sponsorFunds(): Promise<{ fil: bigint; usdfc: bigint }> {
    const [usdfc, fil] = await Promise.all([
      pub.readContract({ address: config.contracts.usdfc, abi: erc20Abi, functionName: "balanceOf", args: [relayer.address] }) as Promise<bigint>,
      pub.getBalance({ address: relayer.address }),
    ]);
    return { fil, usdfc };
  }

  /**
   * Never take a card payment the sponsor cannot honor: it must hold USDFC for this charge (an upper bound on the
   * credit) plus every credit still owed, and FIL for gas. Fails closed if the RPC fails.
   */
  async function assertFunded(cents: number, first: boolean): Promise<void> {
    // Upper bound on what this purchase can cost the sponsor in USDFC: the charge (less the setup fee on a first
    // purchase) at the credit rate; a first purchase served from a ready pool account only needs what exceeds its seed.
    const ceilingCents = Math.max(pricing.minCreditCents, cents - (first ? pricing.setupCents : 0) - pricing.reserveCents);
    const creditCeiling = (parseUnits((ceilingCents / 100).toFixed(2), 18) * parseUnits(pricing.usdfcPerUsd, 18)) / 10n ** 18n;
    const fromPool = first && Object.values(state.pool).some((entry) => isAssignableSpare(entry));
    const need = (fromPool ? poolTopUp(creditCeiling, seed) : creditCeiling) + pendingUsdfc();
    let funds: { fil: bigint; usdfc: bigint };
    try {
      funds = await sponsorFunds();
    } catch {
      throw new HttpError(503, "Card payments are temporarily unavailable. Please try again later.");
    }
    if (funds.usdfc < need || funds.fil < minFil()) {
      console.warn(`[sponsor] checkout paused: sponsor holds ${funds.usdfc} USDFC / ${funds.fil} FIL, needs ${need} / ${minFil()}`);
      throw new HttpError(503, "Card payments are temporarily unavailable (the service wallet is being refilled). Please try again later; you have not been charged.");
    }
  }

  let creditQueue: Promise<unknown> = Promise.resolve();
  /** Pool accounts with an assign tx in flight in this process (never trimmed or reconciled). */
  const assigningNow = new Set<string>();

  function recordInclusion(credit: CreditRecord, kind: string, receipt: { transactionHash: Hex; blockNumber?: bigint | number; blockHash?: Hex }): void {
    if (receipt.blockHash == null || receipt.blockNumber == null) return;
    const row = { kind, hash: receipt.transactionHash, blockNumber: BigInt(receipt.blockNumber).toString(), blockHash: receipt.blockHash as Hex };
    credit.inclusion = [...(credit.inclusion ?? []).filter((item) => item.hash !== row.hash), row];
    if (kind === "assign" || kind === "create" || kind === "deposit") {
      credit.hash = receipt.transactionHash;
      credit.finality = credit.finality === "finalized" ? "finalized" : "included";
    }
  }

  async function headNumber(): Promise<bigint> {
    try {
      return await pub.getBlockNumber();
    } catch {
      return 0n;
    }
  }

  async function peekHandoverInclusion(hash: Hex): Promise<{ blockNumber: bigint; blockHash: Hex; reverted?: boolean } | undefined> {
    const want = hash.toLowerCase();
    try {
      const receipt = await pub.getTransactionReceipt({ hash });
      if (receipt?.blockHash) {
        return { blockNumber: BigInt(receipt.blockNumber), blockHash: receipt.blockHash as Hex, reverted: receipt.status === "reverted" };
      }
    } catch { /* not mined yet */ }
    const hashesIn = (block: { transactions?: unknown[]; hash?: Hex | null; number?: bigint | null } | null | undefined): { blockNumber: bigint; blockHash: Hex } | undefined => {
      if (!block?.hash || block.number == null) return undefined;
      const txs = (block.transactions ?? []).map((item) => {
        if (typeof item === "string") return item.toLowerCase();
        if (item && typeof item === "object" && "hash" in item && typeof (item as { hash: unknown }).hash === "string") return (item as { hash: string }).hash.toLowerCase();
        return "";
      });
      return txs.includes(want) ? { blockNumber: BigInt(block.number), blockHash: block.hash as Hex } : undefined;
    };
    // Lotus deferred execution: a tx can be in tipset T while getTransactionReceipt is empty until T+1.
    // Looking only at "latest" misses T once the head has moved, and checkHandoverFinality then
    // fee-bumps or resubmits as if the assign were dropped.
    try {
      const seen = new Set<string>();
      let block: { transactions?: unknown[]; hash?: Hex | null; number?: bigint | null; parentHash?: Hex } | undefined = await pub.getBlock({ blockTag: "latest", includeTransactions: true } as never);
      for (let i = 0; i < 8 && block?.hash && !seen.has(block.hash.toLowerCase()); i += 1) {
        seen.add(block.hash.toLowerCase());
        const hit = hashesIn(block);
        if (hit) return hit;
        const parentHash: Hex | undefined = block.parentHash;
        if (!parentHash || parentHash === (`0x${"00".repeat(32)}` as Hex)) break;
        block = await pub.getBlock({ blockHash: parentHash, includeTransactions: true } as never);
      }
    } catch { /* head not available */ }
    return undefined;
  }

  function latestHandoverHash(credit: CreditRecord): Hex | undefined {
    const included = (credit.inclusion ?? []).filter((row) => row.kind === "assign" || row.kind === "create");
    if (credit.hash && (credit.finality === "sent" || !included.length)) return credit.hash;
    return included.at(-1)?.hash ?? credit.hash ?? credit.hashes.at(-1);
  }

  async function markUsableAtSend(credit: CreditRecord, account: Address, path: "pool" | "create" | "topup", sessionId: string): Promise<void> {
    credit.account = account;
    credit.status = "done";
    credit.path = path;
    credit.finality = credit.finality === "finalized" || credit.finality === "included" ? credit.finality : "sent";
    credit.sentAtBlock = (await headNumber()).toString();
    delete credit.error;
    markTiming(credit, "ready", { session: sessionId, path });
    save();
  }

  function rememberTx(credit: CreditRecord, hash: Hex): void {
    const tx = relayer.sentTx?.(hash);
    if (!tx) return;
    credit.sentTxs = {
      ...(credit.sentTxs ?? {}),
      [hash.toLowerCase()]: { label: tx.label, hash: tx.hash, nonce: tx.nonce, gas: tx.gas.toString(), to: tx.to, data: tx.data, value: tx.value.toString(), maxFeePerGas: tx.maxFeePerGas.toString(), maxPriorityFeePerGas: tx.maxPriorityFeePerGas.toString() },
    };
  }

  const pendingOf = (tx: StoredTx) => ({ ...tx, gas: BigInt(tx.gas), value: BigInt(tx.value), maxFeePerGas: BigInt(tx.maxFeePerGas), maxPriorityFeePerGas: BigInt(tx.maxPriorityFeePerGas) });

  /** Same-nonce fee bump: from the relayer's memory, or from the credit's persisted record after a restart. */
  async function replaceSameNonce(credit: CreditRecord, hash: Hex): Promise<Hex> {
    const stored = credit.sentTxs?.[hash.toLowerCase()];
    let next: Hex;
    if (relayer.sentTx?.(hash) || !stored || !relayer.resend) next = await relayer.replace!(hash);
    else next = await relayer.resend(pendingOf(stored));
    rememberTx(credit, next);
    if (!credit.sentTxs?.[next.toLowerCase()] && stored) credit.sentTxs = { ...credit.sentTxs, [next.toLowerCase()]: { ...stored, hash: next } };
    return next;
  }

  /**
   * M1: before sending a credit again with FRESH nonces, prove none of its earlier txs can still land. Any earlier nonce
   * not yet consumed on chain → bump that same nonce instead ("rebroadcast"). All consumed and one of them succeeded →
   * it landed ("landed"). All consumed, none succeeded → they can never land, a resubmit is safe ("resubmit").
   * Relayers without nonce records (tests) → "resubmit" (previous behavior).
   */
  async function resubmitGate(credit: CreditRecord): Promise<"resubmit" | "rebroadcast" | "landed"> {
    const txs = Object.values(credit.sentTxs ?? {});
    if (!txs.length || !relayer.resend) return "resubmit";
    const latest = Number(await pub.getTransactionCount({ address: relayer.address, blockTag: "latest" }));
    const open = txs.filter((tx) => tx.nonce >= latest);
    if (open.length) {
      // Bump only the newest record per open nonce.
      const byNonce = new Map<number, StoredTx>();
      for (const tx of open) byNonce.set(tx.nonce, tx);
      for (const tx of byNonce.values()) {
        try {
          const next = await relayer.resend(pendingOf(tx));
          credit.sentTxs = { ...credit.sentTxs, [next.toLowerCase()]: { ...tx, hash: next } };
          if (credit.hash?.toLowerCase() === tx.hash.toLowerCase()) credit.hash = next;
          credit.hashes = [...credit.hashes, next];
        } catch (error) {
          console.warn("[sponsor] same-nonce resend", tx.hash, error);
        }
      }
      save();
      return "rebroadcast";
    }
    for (const tx of txs) {
      if (!/^(assign|create|credit) /.test(tx.label)) continue;
      const receipt = await pub.getTransactionReceipt({ hash: tx.hash }).catch(() => undefined);
      if (receipt?.status === "success") return "landed";
    }
    return "resubmit";
  }

  async function rebroadcastHandover(credit: CreditRecord, hash: Hex): Promise<Hex | undefined> {
    if (!relayer.replace) return undefined;
    if ((credit.rebroadcasts ?? 0) >= maxRebroadcasts) return undefined;
    const next = await replaceSameNonce(credit, hash);
    credit.hashes = [...(credit.hashes ?? []).filter((h) => h.toLowerCase() !== hash.toLowerCase()), next];
    credit.replacedHashes = [...(credit.replacedHashes ?? []), hash];
    credit.hash = next;
    credit.rebroadcasts = (credit.rebroadcasts ?? 0) + 1;
    credit.sentAtBlock = (await headNumber()).toString();
    credit.finality = "sent";
    markTiming(credit, "rebroadcast", { from: hash, to: next, n: credit.rebroadcasts });
    save();
    console.warn("[sponsor] rebroadcast handover", hash, "->", next);
    return next;
  }

  async function waitAndRecord(credit: CreditRecord, kind: string, hash: Hex): Promise<{ transactionHash: Hex; status: string; blockNumber?: bigint; blockHash?: Hex }> {
    const included = await waitForTxInHead(pub, hash, { rpcUrls: deps.pub ? undefined : relayRpcUrls(config.network, deps.rpc) });
    if (included.reverted) throw new Error(`${kind} reverted: ${hash}`);
    recordInclusion(credit, kind, { transactionHash: hash, blockNumber: included.blockNumber, blockHash: included.blockHash });
    void confirmOptimisticReceipt(credit, kind, hash);
    return { transactionHash: hash, status: "success", blockNumber: included.blockNumber, blockHash: included.blockHash };
  }

  /** Watch tipsets after a broadcast-as-usable handover; bump fees / resubmit rather than waiting on cron. */
  async function ensureHandoverLanding(credit: CreditRecord): Promise<void> {
    const deadline = Date.now() + 20 * 60_000;
    const landed = () => credit.finality === "included" || credit.finality === "finalized";
    while (Date.now() < deadline) {
      if (landed()) return;
      if (credit.status === "failed" || credit.status === "pending") return;
      try {
        await checkHandoverFinality();
      } catch (error) {
        console.warn("[sponsor] landing watch", error);
      }
      if (landed()) return;
      await new Promise((resolve) => setTimeout(resolve, 1_500));
    }
    if (!landed()) {
      credit.error = "handover not yet included; still retrying";
      save();
      console.warn("[sponsor] handover stuck", credit.hash, "rebroadcasts", credit.rebroadcasts ?? 0);
    }
  }

  async function confirmOptimisticReceipt(credit: CreditRecord, kind: string, hash: Hex): Promise<void> {
    try {
      const receipt = await receiptWait(hash);
      if (receipt.status !== "success") {
        await checkHandoverFinality();
        return;
      }
      recordInclusion(credit, kind, receipt);
      save();
    } catch (error) {
      console.warn("[sponsor] optimistic receipt confirm", kind, error);
      try { await checkHandoverFinality(); } catch { /* cron will retry */ }
    }
  }

  async function maybeInstallSession(credit: CreditRecord, account: Address): Promise<void> {
    const key = credit.sessionKey;
    if (!key) return;
    const expiry = BigInt(credit.sessionExpiry ?? String(Math.floor(Date.now() / 1000) + Number(ACCOUNT_TTL_SEC)));
    try {
      const already = (await pub.readContract({ address: account, abi: lockedAccountAbi, functionName: "sessionSigners", args: [key] })) as bigint;
      if (already && already > 0n) return;
      const hash = await relayer.send({
        to: account,
        label: `adminAddSessionKey ${account}`,
        data: encodeFunctionData({ abi: lockedAccountAbi, functionName: "adminAddSessionKey", args: [key, expiry] }),
      });
      credit.hashes.push(hash);
      save();
      void waitAndRecord(credit, "session", hash).then(() => save()).catch((error) => console.warn("[sponsor] adminAddSessionKey", error));
    } catch (error) {
      console.warn("[sponsor] adminAddSessionKey", error);
    }
  }

  /**
   * On Stripe confirmation: instantly bind a ready private spare to the buyer, grant their session key
   * off-chain, and mark the credit done so the drive can open. On-chain ownership (assign) and the
   * USDFC top-up (credit minus the 1 USDFC seed) run afterwards and are retried by the server.
   * The spare is never handed to anyone else once bound.
   */
  function assertCreditNetwork(credit: CreditRecord): void {
    const net = credit.network ?? config.network;
    if (net !== config.network) throw new HttpError(400, `credit network ${net} does not match ${config.network}`);
  }

  async function bindReadySpare(credit: CreditRecord, credential?: string): Promise<boolean> {
    assertCreditNetwork(credit);
    if (state.users[credit.identity]) return false;
    const pooled = Object.values(state.pool).find((entry) => isAssignableSpare(entry) && (!entry.factory || getAddress(entry.factory) === getAddress(config.factory)));
    if (!pooled) return false;
    if (!(await isSponsoredAccount(pooled.account))) return false;
    const identity = parseIdentityId(credit.identity);
    if (!identity) return false;
    const expiry = credit.sessionExpiry ?? pooled.sessionExpiry;
    const keyLeftSec = Number(pooled.poolSession?.expiry || pooled.sessionExpiry) - Math.floor(now() / 1000);
    if (pooled.poolSession?.address && keyLeftSec >= POOL_SESSION_MIN_SEC) {
      credit.sessionKey = pooled.poolSession.address;
      credit.sessionExpiry = pooled.poolSession.expiry || expiry;
      if (pooled.poolSession.enc) credit.poolSessionEnc = pooled.poolSession.enc;
      credit.poolSessionClaimed = false;
      const { enc: _moved, ...rest } = pooled.poolSession;
      pooled.poolSession = rest;


    }
    pooled.status = "assigned";
    pooled.assignedTo = credit.identity;
    assigningNow.add(pooled.account);
    const privateRow = pooled.dataSetId
      ? [{ dataSetId: pooled.dataSetId, txHash: (pooled.dataSetTx ?? "0x") as Hex, providerId: pooled.providerId ?? config.providerId.toString(), createdAt: new Date(now()).toISOString() }]
      : [];
    state.users[credit.identity] = {
      owner: ownerOf(identity),
      account: pooled.account,
      sessionExpiry: expiry,
      dataSetId: pooled.dataSetId,
      providerId: pooled.providerId,
      dataSetTx: pooled.dataSetTx,
      via: "pool",
      privateDataSets: privateRow,
      ...(credit.sessionKey ? { grantedSession: { key: credit.sessionKey, expiry } } : {}),
      ...(credential ? { credentialId: credential } : {}),
    };
    const amount = BigInt(credit.usdfc);
    const topUp = poolTopUp(amount, seed);
    credit.account = pooled.account;
    credit.path = "pool";
    credit.depositUsdfc = topUp.toString();
    credit.usdfc = (amount > seed ? amount : seed).toString();
    credit.status = "done";
    credit.finality = credit.finality === "finalized" || credit.finality === "included" ? credit.finality : "sent";
    credit.sentAtBlock = credit.sentAtBlock ?? "0";
    delete credit.error;
    markTiming(credit, "bound", { session: "instant", account: pooled.account, dataSetId: pooled.dataSetId });
    save();
    return true;
  }

  async function gasForAssign(data: Hex, previous?: bigint): Promise<bigint> {
    // First send: use the 500M floor immediately. eth_estimateGas on Glif has stalled for tens of
    // seconds to minutes and left "register session key" spinning (t163u). Retry after OOG still estimates.
    if (!shouldEstimateAssignGas(previous)) return assignGasLimit(undefined, previous);
    try {
      const estimate = await Promise.race([
        pub.estimateGas({ account: relayer.address, to: config.factory, data } as never),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error("assign estimate timeout")), 5_000)),
      ]);
      return assignGasLimit(estimate, previous);
    } catch (error) {
      console.warn("[sponsor] assign estimate", error);
      return assignGasLimit(undefined, previous);
    }
  }

  /** Keep the buyer bound and send assign again with a fresh nonce and a higher/estimated gas cap. */
  async function resubmitPoolAssign(credit: CreditRecord, reason: string): Promise<boolean> {
    const account = credit.account;
    if (!account || credit.path !== "pool") return false;
    const identity = parseIdentityId(credit.identity);
    if (!identity) return false;
    try {
      const stillOpen = await pub.readContract({ address: account, abi: poolAccountAbi, functionName: "unassigned" }).catch(() => true);
      if (!stillOpen) {
        credit.finality = credit.finality === "finalized" ? "finalized" : "included";
        delete credit.error;
        save();
        return true;
      }
      const amount = BigInt(credit.usdfc);
      const topUp = poolTopUp(amount, seed);
      await ensureAllowance(config.factory, topUp);
      const sessionExpiry = BigInt(credit.sessionExpiry ?? String(Math.floor(Date.now() / 1000) + Number(ACCOUNT_TTL_SEC)));
      if (credit.sessionKey) {
        try {
          const prep = await relayer.send({
            to: account,
            label: `prepareSession ${account}`,
            data: encodeFunctionData({ abi: lockedAccountAbi, functionName: "prepareSession", args: [credit.sessionKey, sessionExpiry] }),
            gas: PREPARE_SESSION_GAS,
          });
          credit.hashes.push(prep);
          rememberTx(credit, prep);
        } catch (error) {
          console.warn("[sponsor] prepareSession retry", error);
        }
      }
      const assignData = encodeFunctionData({ abi: lockedFactoryAbi, functionName: "assign", args: [account, ...ownerArgs(identity), topUp] });
      const previous = credit.hash ? BigInt(credit.sentTxs?.[credit.hash.toLowerCase()]?.gas ?? "0") : 0n;
      const assignHash = await relayer.send({
        to: config.factory,
        label: `assign ${account}`,
        data: assignData,
        gas: await gasForAssign(assignData, previous > 0n ? previous : undefined),
      });
      credit.hashes.push((credit.hash = assignHash));
      rememberTx(credit, assignHash);
      credit.finality = "sent";
      credit.sentAtBlock = (await headNumber()).toString();
      credit.status = "done";
      credit.error = reason;
      markTiming(credit, "assignSent", { session: "retry", assignHash, reason });
      save();
      void ensureHandoverLanding(credit).then(() => {
        if (credit.account) void maybeInstallSession(credit, credit.account);
      });
      return true;
    } catch (error) {
      credit.error = `${reason}: ${error instanceof Error ? error.message : String(error)}`;
      save();
      console.warn("[sponsor] resubmit assign", account, error);
      return false;
    }
  }

  async function assignReceiptOutOfGas(credit: CreditRecord, hash: Hex): Promise<boolean> {
    const receipt = await pub.getTransactionReceipt({ hash }).catch(() => undefined);
    const gasLimit = BigInt(credit.sentTxs?.[hash.toLowerCase()]?.gas ?? "0");
    const gasUsed = receipt && "gasUsed" in receipt && receipt.gasUsed != null ? BigInt(receipt.gasUsed) : undefined;
    if (isOutOfGasRevert({ gasUsed, gasLimit })) return true;
    // Filecoin eth_getTransactionReceipt often omits the backtrace; an assign revert while the
    // spare is still unassigned is retried with more gas instead of unwinding the buyer.
    if (credit.account) {
      const unassigned = await pub.readContract({ address: credit.account, abi: poolAccountAbi, functionName: "unassigned" }).catch(() => true);
      if (unassigned) return true;
    }
    return false;
  }

  /** After a restart or OOG, retry factory.assign for pool credits that are bound but still unassigned. */
  async function retryUnassignedHandovers(): Promise<{ retried: string[] }> {
    const retried: string[] = [];
    for (const [id, credit] of Object.entries(state.credits)) {
      if (credit.status !== "done" || credit.path !== "pool" || !credit.account || credit.hash) continue;
      if (credit.finality === "included" || credit.finality === "finalized") continue;
      await queueCredit(id, credit.credential);
      retried.push(id);
    }
    return { retried };
  }

    /** Apply one paid session, at most once. A ready spare is bound and the session granted immediately; prepareSession + factory.assign (owner + top-up) are sent in the background and retried. */
  function queueCredit(sessionId: string, credentialArg?: string): Promise<unknown> {
    creditQueue = creditQueue.then(async () => {
      const credit = state.credits[sessionId];
      if (!credit) return;
      assertCreditNetwork(credit);
      const credential = credentialArg ?? credit.credential;
      // Bind a ready spare (and grant the session) before any chain I/O if we have not already.
      if (credit.status === "pending" || (credit.status === "done" && credit.path === "pool" && !(credit.hashes ?? []).length)) {
        await bindReadySpare(credit, credential);
      }
      const alreadyBound = credit.status === "done" && credit.path === "pool" && Boolean(credit.account);
      const needsPoolChain = alreadyBound && !credit.hash; // assign not yet sent
      if (credit.status !== "pending" && !needsPoolChain) return;
      let inFlight: string | undefined;
      const identity = parseIdentityId(credit.identity);
      try {
        markTiming(credit, "queueStart", { session: sessionId });
        save();
        // Pre-flight: if the sponsor is short, park the credit before sending anything (so a retry is always safe).
        const amount0 = BigInt(credit.usdfc);
        const viaPool = alreadyBound || Object.values(state.pool).some((entry) => isAssignableSpare(entry)) || Boolean(credit.account && credit.path === "pool");
        const needUsdfc = viaPool ? poolTopUp(amount0, seed) : amount0;
        const funds = await sponsorFunds();
        markTiming(credit, "fundsChecked", { session: sessionId, viaPool: viaPool ? 1 : 0 });
        if (funds.usdfc < needUsdfc || funds.fil < minFil()) {
          credit.error = "sponsor wallet short of funds; will retry";
          if (!alreadyBound) credit.status = "awaiting-funds";
          save();
          return;
        }
        let record = state.users[credit.identity];
        const amount = BigInt(credit.usdfc);
        if (record && !alreadyBound) {
          if (!(await isSponsoredAccount(record.account))) throw new HttpError(400, "account is not in this network's registry");
          credit.path = "topup";
          credit.account = record.account;
          if (amount > 0n) {
            credit.hashes.push((credit.hash = await deposit(record.account, amount, `credit ${record.account} (${sessionId})`, (h) => rememberTx(credit, h))));
            const receipt = await pub.getTransactionReceipt({ hash: credit.hash }).catch(() => undefined);
            if (receipt) recordInclusion(credit, "deposit", receipt);
          }
          credit.depositUsdfc = amount.toString();
        } else if (alreadyBound || (await poolOnCurrentFactory("ready")).some((entry) => isAssignableSpare(entry)) || record?.via === "pool") {
          if (!identity) throw new Error(`bad identity ${credit.identity}`);
          if (!alreadyBound) await bindReadySpare(credit, credential);
          record = state.users[credit.identity];
          const pooled = Object.values(state.pool).find((entry) => entry.account === credit.account) ?? Object.values(state.pool).find((entry) => entry.assignedTo === credit.identity);
          if (!record?.account || !pooled) throw new Error("bound spare missing");
          inFlight = pooled.account;
          assigningNow.add(inFlight);
          // Background: teach the buyer's passkey as owner and top up (Stripe credit minus the 1 USDFC already on the spare).
          const topUp = poolTopUp(amount, seed);
          await ensureAllowance(config.factory, topUp);
          markTiming(credit, "allowance", { session: sessionId });
          const sessionExpiry = BigInt(credit.sessionExpiry ?? pooled.sessionExpiry);
          // The spare's pre-built key was parked/registered in Preprocessing (attachPoolSession); re-sending prepareSession for it here
          // would only put one more tx in front of assign on the payment-to-usable path. Only a different key (browser key) needs parking now.
          const prebuilt = pooled.poolSession?.installed && pooled.poolSession.address && credit.sessionKey && getAddress(pooled.poolSession.address) === getAddress(credit.sessionKey);
          if (credit.sessionKey && !prebuilt) {
            const prep = await relayer.send({
              to: pooled.account,
              label: `prepareSession ${pooled.account} (${sessionId})`,
              data: encodeFunctionData({ abi: lockedAccountAbi, functionName: "prepareSession", args: [credit.sessionKey, sessionExpiry] }),
              gas: PREPARE_SESSION_GAS,
            });
            credit.hashes.push(prep);
            rememberTx(credit, prep);
            markTiming(credit, "prepareSent", { session: sessionId, prepareHash: prep });
            save();
          }
          const assignData = encodeFunctionData({ abi: lockedFactoryAbi, functionName: "assign", args: [pooled.account, ...ownerArgs(identity), topUp] });
          const assignHash = await relayer.send({
            to: config.factory,
            label: `assign ${pooled.account} (${sessionId})`,
            data: assignData,
            gas: await gasForAssign(assignData),
          });
          credit.hashes.push((credit.hash = assignHash));
          rememberTx(credit, assignHash);
          markTiming(credit, "assignSent", { session: sessionId, assignHash });
          pooled.status = "assigned";
          credit.depositUsdfc = topUp.toString();
          await markUsableAtSend(credit, pooled.account, "pool", sessionId);
          void ensureHandoverLanding(credit).then(() => {
            if (credit.account) void maybeInstallSession(credit, credit.account);
          });
          void refillPool();
        } else {
          if (!identity) throw new Error(`bad identity ${credit.identity}`);
          {
            // Slow path: create, fund, open the dataset.
            credit.path = "create";
            const sessionExpiry = BigInt(Math.floor(Date.now() / 1000)) + ACCOUNT_TTL_SEC;
            const args = ownerArgs(identity);
            const account = getAddress((await pub.readContract({ address: config.factory, abi: lockedFactoryAbi, functionName: "predict", args: [...args, 0n, sessionExpiry] })) as Address);
            const createHash = await relayer.send({ to: config.factory, label: `create account for ${credit.identity}`, data: encodeFunctionData({ abi: lockedFactoryAbi, functionName: "create", args: [...args, 0n, sessionExpiry] }) });
            credit.hashes.push((credit.hash = createHash));
            rememberTx(credit, createHash);
            record = state.users[credit.identity] = { owner: ownerOf(identity), account, sessionExpiry: sessionExpiry.toString(), via: "create", ...(credential ? { credentialId: credential } : {}) };
            await markUsableAtSend(credit, account, "create", sessionId);
            void ensureHandoverLanding(credit).then(async () => {
              if (credit.sessionKey && credit.account) void maybeInstallSession(credit, credit.account);
            });
            try {
              await waitAndRecord(credit, "create", createHash);
            } catch (error) {
              console.warn("[sponsor] create landing", error);
            }
            if (amount > 0n) {
              credit.hashes.push((credit.hash = await deposit(account, amount, `credit ${account} (${sessionId})`, (h) => rememberTx(credit, h))));
              const receipt = await pub.getTransactionReceipt({ hash: credit.hash }).catch(() => undefined);
              if (receipt) recordInclusion(credit, "deposit", receipt);
            }
            credit.depositUsdfc = amount.toString();
            void refillPool();
          }
        }
        credit.status = "done";
        delete credit.error;
      } catch (error) {
        const text = error instanceof Error ? error.message : String(error);
        if (credit.status === "done" && credit.account) {
          credit.error = text; // already handed to the buyer: keep access, retry chain work
        } else {
          credit.status = "failed";
          credit.error = text;
        }
      }
      if (inFlight) assigningNow.delete(inFlight);
      save();
    });
    return creditQueue;
  }

  async function attachDataset(record: UserRecord): Promise<void> {
    const privateIds = new Set((record.privateDataSets ?? []).map((row) => row.dataSetId));
    if (record.dataSetId && !privateIds.has(record.dataSetId)) return;
    const opened = await openDataset(record.account, datasetMetadata());
    record.dataSetId = opened.dataSetId;
    record.dataSetTx = opened.txHash;
    record.providerId = config.providerId.toString();
    save();
  }

  function sessionKeyFromMetadata(metadata: Record<string, string>): { sessionKey?: Address; sessionExpiry?: string } {
    const raw = metadata.sessionKey ?? metadata.session_key ?? "";
    if (!raw || !isAddress(raw)) return {};
    const sessionKey = getAddress(raw);
    const expiry = metadata.sessionExpiry ?? metadata.session_expiry ?? "";
    return { sessionKey, ...( /^\d+$/.test(expiry) ? { sessionExpiry: expiry } : {}) };
  }

  async function applyPaidCheckout(session: Record<string, unknown>, livemode: boolean, meta: { webhookAt?: string; eventType?: string } = {}): Promise<{ received: true; credited?: string; duplicate?: boolean; ignored?: string }> {
    const id = String(session.id ?? "");
    if (!id) throw new HttpError(400, "event without session id");
    if (isDemoPrimerMetadata((session.metadata ?? {}) as Record<string, string>)) return { received: true, ignored: "demo primer" };
    try {
      assertLivemode(Boolean(livemode), config.network);
      assertStripeObjectMode({ id, livemode: typeof session.livemode === "boolean" ? session.livemode : livemode }, config.network, "checkout session");
    } catch (error) {
      throw new HttpError(400, (error as Error).message);
    }
    const metadataEarly = (session.metadata ?? {}) as Record<string, string>;
    assertBodyMatchesNetwork(metadataEarly, config.network, config.chainId);
    // Only a settled payment credits USDFC (a "complete" session can still be unpaid with delayed methods).
    const paid = session.payment_status === "paid";
    if (!paid && session.payment_status) return { received: true, ignored: `payment_status ${String(session.payment_status)}` };
    if (!paid) return { received: true, ignored: "not paid" };
    if (String(session.currency).toLowerCase() !== "usd") throw new HttpError(400, "currency must be usd");
    if (state.credits[id]) return { received: true, duplicate: true, credited: state.credits[id]!.usdfc };
    const metadata = (session.metadata ?? {}) as Record<string, string>;
    if (metadata.factory && getAddress(metadata.factory) !== config.factory) return { received: true, ignored: "other factory" };
    const identityId = String(metadata.identity ?? "");
    if (!parseIdentityId(identityId)) throw new HttpError(400, "metadata.identity missing");
    const chargeCents = Number(session.amount_total ?? session.amount);
    if (!Number.isInteger(chargeCents) || chargeCents <= 0) throw new HttpError(400, "bad amount_total");
    const feeStarted = Date.now();
    let feeCents = estimateStripeFeeCents(chargeCents, pricing);
    let feeSource = "estimate";
    if (config.stripe.secretKey) {
      // Do not retry/wait on the balance-transaction lag: handover starts immediately on an estimate.
      try {
        feeCents = await stripeFeeCents(config.stripe.secretKey, id, deps.fetch, { attempts: 1, delayMs: 0 });
        feeSource = "stripe";
      } catch {
        feeSource = "estimate-fallback";
      }
    }
    const feeMs = Date.now() - feeStarted;
    const raced = state.credits[id] as CreditRecord | undefined;
    if (raced) return { received: true, duplicate: true, credited: raced.usdfc };
    const first = !state.users[identityId];
    const { creditUsdfc, ...quote } = creditFor(pricing, { chargeCents, feeCents, first });
    const paymentIntent = typeof session.payment_intent === "string" ? session.payment_intent : undefined;
    const sessionKey = sessionKeyFromMetadata(metadata);
    const storedCheckout = state.checkouts[id];
    const granted = sessionKey.sessionKey
      ? sessionKey
      : storedCheckout?.sessionKey
        ? { sessionKey: storedCheckout.sessionKey, ...(storedCheckout.sessionExpiry ? { sessionExpiry: storedCheckout.sessionExpiry } : {}) }
        : {};
    state.credits[id] = { identity: identityId, network: config.network, ...quote, usdfc: creditUsdfc.toString(), depositUsdfc: "0", status: "pending", hashes: [], paidAt: new Date(now()).toISOString(), ...(paymentIntent ? { paymentIntent } : {}), ...(metadata.credential ? { credential: metadata.credential } : {}), ...granted, ...(granted.sessionKey ? { checkoutKey: granted.sessionKey } : {}), timing: { ...(meta.webhookAt ? { webhookAt: meta.webhookAt } : {}), ...(meta.eventType ? { eventType: meta.eventType } : {}), feeMs, feeSource } };
    markTiming(state.credits[id]!, "queued", { session: id, feeMs, feeSource, eventType: meta.eventType, webhookAt: meta.webhookAt });
    save();
    // Instantly bind a ready private spare and grant the session so /credits is done before any chain send.
    await bindReadySpare(state.credits[id]!, metadata.credential);
    void queueCredit(id, metadata.credential);
    return { received: true, credited: creditUsdfc.toString() };
  }

  async function checkoutIdFromPaymentIntent(pi: Record<string, unknown>): Promise<string | undefined> {
    const meta = (pi.metadata ?? {}) as Record<string, string>;
    const direct = pi.checkout_session ?? meta.session ?? meta.checkout ?? meta.checkout_session;
    if (typeof direct === "string" && direct.startsWith("cs_")) return direct;
    if (config.stripe.secretKey && typeof pi.id === "string") {
      return checkoutSessionIdForPaymentIntent(config.stripe.secretKey, pi.id, deps.fetch ?? fetch);
    }
    return undefined;
  }

  /** Verified Stripe event → credit record (idempotent by session id). Starts handover on checkout completion or payment_intent.succeeded. */
  async function onStripeEvent(raw: string, signature: string | undefined): Promise<{ received: true; credited?: string; duplicate?: boolean; ignored?: string }> {
    const secret = config.stripe.webhookSecret;
    if (!secret) throw new HttpError(503, "Stripe not configured: STRIPE_WEBHOOK_SECRET not set");
    try {
      verifyStripeSignature(raw, signature, secret);
    } catch (error) {
      throw new HttpError(400, (error as Error).message);
    }
    const event = JSON.parse(raw) as { type?: string; livemode?: boolean; data?: { object?: Record<string, unknown> } };
    if (typeof event.livemode !== "boolean") throw new HttpError(400, "event missing livemode");
    try {
      assertLivemode(event.livemode, config.network);
      const obj = event.data?.object;
      const objId = typeof obj?.id === "string" ? obj.id : "";
      if (obj && (typeof obj.livemode === "boolean" || /^(cs_test_|cs_live_|pi_test_|pi_live_)/.test(objId))) {
        assertStripeObjectMode(obj, config.network, "webhook object");
      }
    } catch (error) {
      throw new HttpError(400, (error as Error).message);
    }
    const webhookAt = new Date().toISOString();
    console.log(`[handover-timing] ${JSON.stringify({ stage: "webhook", at: webhookAt, type: event.type })}`);
    if (event.type === "payment_intent.succeeded") {
      const pi = event.data?.object ?? {};
      if (isDemoPrimerMetadata((pi.metadata ?? {}) as Record<string, string>)) return { received: true, ignored: "demo primer" };
      const sessionId = await checkoutIdFromPaymentIntent(pi);
      if (!sessionId) return { received: true, ignored: "payment_intent without checkout session" };
      if (state.credits[sessionId]) return { received: true, duplicate: true, credited: state.credits[sessionId]!.usdfc };
      let session: Record<string, unknown> = { id: sessionId, payment_status: "paid", currency: pi.currency, amount_total: pi.amount, payment_intent: pi.id, metadata: pi.metadata ?? {} };
      if (config.stripe.secretKey) {
        try {
          session = { ...(await retrieveCheckoutSession(config.stripe.secretKey, sessionId, deps.fetch ?? fetch)), payment_intent: typeof session.payment_intent === "string" ? session.payment_intent : pi.id };
        } catch {
          /* metadata on the PaymentIntent is enough to start the handover */
        }
      }
      if (!session.id) session.id = sessionId;
      if (session.payment_status !== "paid") session.payment_status = "paid";
      return applyPaidCheckout(session, Boolean(event.livemode), { webhookAt, eventType: event.type });
    }
    if (event.type === "charge.dispute.created" || event.type === "charge.refunded") return onChargeReversed(event.type, event.data?.object ?? {});
    if (event.type !== "checkout.session.completed" && event.type !== "checkout.session.async_payment_succeeded") return { received: true, ignored: event.type };
    return applyPaidCheckout(event.data?.object ?? {}, Boolean(event.livemode), { webhookAt, eventType: event.type });
  }

  /** M3: a chargeback or refund. Flag the credit, stop sponsoring the account's gas (its USDFC stays locked to storage). */
  function onChargeReversed(type: string, object: Record<string, unknown>): { received: true; ignored?: string; credited?: string } {
    const pi = typeof object.payment_intent === "string" ? object.payment_intent : undefined;
    const found = pi ? Object.entries(state.credits).find(([, credit]) => credit.paymentIntent === pi) : undefined;
    if (!found) return { received: true, ignored: `${type} for an unknown payment` };
    const [, credit] = found;
    credit.disputed = { type, at: new Date(now()).toISOString(), ...(typeof object.id === "string" ? { id: object.id } : {}) };
    if (credit.account) {
      if (!state.gas) state.gas = { budget: emptyGasState() };
      blockAccount(state.gas.budget, credit.account, now() + 3650 * 86_400_000, `${type} on ${pi}`);
    }
    console.warn(`[sponsor] ${type}: ${pi} account ${credit.account ?? "?"} flagged`);
    save();
    return { received: true };
  }

  /** Dataset for an account that has none (normally made by the pool or the slow path). */
  /** One more data set, read=restricted, for the caller's own account (capped; same funds check as the first). */
  async function openPrivateDataset(record: UserRecord, metadata: PrivateDatasetMetadata): Promise<{ dataSetId: string; providerId: string; hash?: Hex }> {
    const made = (record.privateDataSets ??= []);
    if (made.length >= MAX_PRIVATE_DATASETS) throw new HttpError(429, `at most ${MAX_PRIVATE_DATASETS} private data sets per account`);
    const [funds] = (await pub.readContract({ address: PAY, abi: payAbi, functionName: "accounts", args: [USDFC, record.account] })) as readonly bigint[];
    if (!funds) throw new HttpError(402, "buy storage credits first");
    const opened = await openDataset(record.account, { ...datasetMetadata(), ...privateDatasetOnChainMetadata() });
    void metadata;
    const providerId = config.providerId.toString();
    made.push({ dataSetId: opened.dataSetId, txHash: opened.txHash, providerId, createdAt: new Date(now()).toISOString() });
    save();
    return { dataSetId: opened.dataSetId, providerId, hash: opened.txHash };
  }

  async function ensureDataset(identity: Identity, body: Record<string, unknown> = {}): Promise<{ dataSetId: string; providerId: string; hash?: Hex }> {
    let privateMetadata: PrivateDatasetMetadata | null;
    try {
      privateMetadata = parseDatasetRequestMetadata(body.metadata);
    } catch (error) {
      if (error instanceof DatasetMetadataError) throw new HttpError(400, error.message);
      throw error;
    }
    const record = recordFor(identity);
    if (!record) throw new HttpError(402, "buy storage credits first");
    if (privateMetadata) return openPrivateDataset(record, privateMetadata);
    const privateIds = new Set((record.privateDataSets ?? []).map((row) => row.dataSetId));
    const hasPublic = Boolean(record.dataSetId) && !privateIds.has(record.dataSetId!);
    if (!hasPublic) {
      const [funds] = (await pub.readContract({ address: PAY, abi: payAbi, functionName: "accounts", args: [USDFC, record.account] })) as readonly bigint[];
      if (!funds) throw new HttpError(402, "buy storage credits first");
      await attachDataset(record);
    }
    return { dataSetId: record.dataSetId!, providerId: record.providerId ?? "", hash: record.dataSetTx };
  }

  async function isSponsoredAccount(account: Address): Promise<boolean> {
    const check = async (factory: Address) =>
      pub.readContract({ address: factory, abi: lockedFactoryAbi, functionName: "isAccount", args: [account] }) as Promise<boolean>;
    if (await check(config.factory).catch(() => false)) return true;
    if (config.legacyFactory && (await check(config.legacyFactory).catch(() => false))) return true;
    return false;
  }

  function purchasesFor(account: Address): number {
    const id = account.toLowerCase();
    return Object.values(state.credits).filter((credit) => credit.status === "done" && !credit.disputed && credit.account?.toLowerCase() === id).length;
  }

  // Defense in depth only (the account contract enforces policy): ERC-20, permit and every Filecoin Pay fund selector.
  const FUND_SELECTORS = new Set(
    [
      "transfer(address,uint256)",
      "transferFrom(address,address,uint256)",
      "approve(address,uint256)",
      "increaseAllowance(address,uint256)",
      "decreaseAllowance(address,uint256)",
      "permit(address,address,uint256,uint256,uint8,bytes32,bytes32)",
      "deposit(address,address,uint256)",
      "depositWithPermit(address,address,uint256,uint256,uint8,bytes32,bytes32)",
      "depositWithPermitAndApproveOperator(address,address,uint256,uint256,uint8,bytes32,bytes32,address,bool,uint256,uint256,uint256)",
      "withdraw(address,uint256)",
      "withdrawTo(address,address,uint256)",
      "setOperatorApproval(address,address,bool,uint256,uint256,uint256)",
      "increaseOperatorApproval(address,address,uint256,uint256)",
    ].map((sig) => toFunctionSelector(`function ${sig}`).toLowerCase()),
  );

  /** Sponsored gas is only for accounts handed to a paying customer (C2): never for self-created factory accounts. */
  function isPaidAccount(account: Address): boolean {
    return Boolean(identityOfAccount(account)) || purchasesFor(account) > 0;
  }

  async function ownerSignedExecute(account: Address, target: Address, value: bigint, data: Hex, nonce: bigint, deadline: bigint, signature: Hex): Promise<{ asOwner: boolean; signer?: Address }> {
    if (signature.length !== 132) {
      // A passkey assertion can only be the owner, and only on an account that has a passkey.
      const qx = (await pub.readContract({ address: account, abi: lockedAccountAbi, functionName: "passkeyX" }).catch(() => ZERO32)) as Hex;
      if (!qx || BigInt(qx) === 0n) throw new HttpError(400, "account has no passkey owner");
      return { asOwner: true };
    }
    try {
      const digest = (await pub.readContract({
        address: account,
        abi: lockedAccountAbi,
        functionName: "executeDigest" as never,
        args: [target, value, data, nonce, deadline] as never,
      })) as Hex;
      const signer = getAddress(await recoverAddress({ hash: digest, signature }));
      const owner = (await pub.readContract({ address: account, abi: lockedAccountAbi, functionName: "owner" })) as Address;
      const asOwner = Boolean(owner) && owner !== "0x0000000000000000000000000000000000000000" && signer === getAddress(owner);
      return { asOwner, signer };
    } catch {
      return { asOwner: false };
    }
  }

  /** Refuse a session-key relay if a debug trace shows any native/token balance change. Nodes without tracers skip this. */
  async function traceShowsBalanceChange(from: Address, to: Address, data: Hex): Promise<boolean> {
    try {
      const trace = (await (pub.request as (args: { method: string; params: unknown }) => Promise<unknown>)({
        method: "debug_traceCall",
        params: [{ from, to, data }, "latest", { tracer: "prestateTracer", tracerConfig: { diffMode: true } }],
      })) as { post?: Record<string, { balance?: string }>; pre?: Record<string, { balance?: string }> };
      const post = trace?.post ?? {};
      const pre = trace?.pre ?? {};
      for (const [addr, next] of Object.entries(post)) {
        const before = pre[addr]?.balance;
        if (next?.balance !== undefined && before !== undefined && next.balance !== before) return true;
        if (next?.balance !== undefined && before === undefined && next.balance !== "0x0" && next.balance !== "0x") return true;
      }
      return false;
    } catch {
      return false;
    }
  }

  /** Relay a signed Execute to a v1 or v2 factory account. Session-key calls that would move funds are refused. */
  const ADD_SESSION_KEY = toFunctionSelector("function addSessionKey(address,uint256)").toLowerCase();
  /** Measured on devnet (see REPORT-saves.md): a session-signed registry commit; ×1.3 headroom is added at signing. */
  const REGISTRY_COMMIT_GAS = 60_000_000n;
  /** gas×1.3 = 299M; a passkey-signed addSessionKey used 178M on Calibration. */
  const ADD_SESSION_KEY_GAS = 230_000_000n;
  /**
   * Gas for calls whose cost does not vary, so no eth_estimateGas (FEVM estimates took ~50s on Glif). `commit` /
   * `commitFor` on the folder registry (v1 and v2 ABIs) move one head pointer.
   */
  const REGISTRY_COMMIT_SELECTORS = new Set(
    [...folderRegistryAbi, ...folderRegistryV2Abi]
      .filter((item) => item.type === "function" && (item.name === "commit" || item.name === "commitFor"))
      .map((item) => toFunctionSelector(item as never).toLowerCase()),
  );
  function derivedExecuteGas(data: Hex): bigint | undefined {
    if (REGISTRY_COMMIT_SELECTORS.has(data.slice(0, 10).toLowerCase())) return REGISTRY_COMMIT_GAS;
    return undefined;
  }
  const SESSION_GRANT_MAX_TTL_SEC = 8 * 24 * 3600;
  const SESSION_GRANTS_MAX = 8;
  /** Background landing of an off-chain-granted session key, so a session-signed Execute can wait for it. */
  const pendingGrants = new Map<string, Promise<void>>();
  const grantKey = (account: Address, key: Address) => `${account.toLowerCase()}:${key.toLowerCase()}`;

  function recordGrant(account: Address, key: Address, grant: GrantedSession): void {
    const id = identityOfAccount(account);
    const record = id ? state.users[id] : undefined;
    if (!record) return;
    const nowSec = Math.floor(now() / 1000);
    const grants = (record.grantedSessions ??= {});
    for (const [k, g] of Object.entries(grants)) if (BigInt(g.expiry) < BigInt(nowSec)) delete grants[k];
    grants[key.toLowerCase()] = grant;
    const keys = Object.keys(grants);
    if (keys.length > SESSION_GRANTS_MAX) {
      keys.sort((a, b) => grants[a]!.at - grants[b]!.at);
      for (const k of keys.slice(0, keys.length - SESSION_GRANTS_MAX)) delete grants[k];
    }
    save();
  }

  function patchGrant(account: Address, key: Address, patch: Partial<GrantedSession>): void {
    const id = identityOfAccount(account);
    const grant = id ? state.users[id]?.grantedSessions?.[key.toLowerCase()] : undefined;
    if (grant) Object.assign(grant, patch);
  }

  function dropGrant(account: Address, key: Address): void {
    const id = identityOfAccount(account);
    const grants = id ? state.users[id]?.grantedSessions : undefined;
    if (grants && grants[key.toLowerCase()]) {
      delete grants[key.toLowerCase()];
      save();
    }
  }

  /** The key is registered on chain (grant landed). */
  async function grantLanded(account: Address, key: Address): Promise<boolean> {
    try {
      const expiry = (await pub.readContract({ address: account, abi: lockedAccountAbi, functionName: "sessionSigners", args: [key] })) as bigint;
      return expiry > BigInt(Math.floor(now() / 1000));
    } catch {
      return false;
    }
  }

  /** Watch an addSessionKey tx in the background; mark landed, or drop the off-chain grant if it reverted. */
  function watchGrant(account: Address, key: Address, hash: Hex, reservationId: string, cost: bigint): void {
    const gk = grantKey(account, key);
    const work = (async () => {
      try {
        const receipt = (await receiptWait(hash)) as { status?: string; gasUsed?: bigint | number; effectiveGasPrice?: bigint | number; gasPrice?: bigint | number };
        const actual = receipt?.gasUsed && (receipt.effectiveGasPrice || receipt.gasPrice) ? BigInt(receipt.gasUsed) * BigInt(receipt.effectiveGasPrice ?? receipt.gasPrice ?? 0n) : cost;
        if (state.gas) settleGas(state.gas.budget, reservationId, actual);
        if (receipt?.status === "success") patchGrant(account, key, { status: "landed" });
        else if (!(await grantLanded(account, key))) dropGrant(account, key);
      } catch (error) {
        // Not confirmed in time: cron keeps retrying (retryPendingGrants); keep the full reservation charged.
        if (state.gas) settleGas(state.gas.budget, reservationId, cost);
        console.warn("[sponsor] session grant landing", describeError(error));
      } finally {
        pendingGrants.delete(gk);
        save();
      }
    })();
    pendingGrants.set(gk, work);
  }

  /** Cron: pending grants whose tx never landed are rebroadcast (same signed Execute) while its nonce is still unused. */
  async function retryPendingGrants(): Promise<{ landed: number; resent: number; dropped: number }> {
    const out = { landed: 0, resent: 0, dropped: 0 };
    for (const record of Object.values(state.users)) {
      for (const [k, grant] of Object.entries(record.grantedSessions ?? {})) {
        if (grant.status !== "pending" || !grant.account) continue;
        const key = getAddress(k);
        if (pendingGrants.has(grantKey(grant.account, key))) continue;
        if (await grantLanded(grant.account, key)) {
          grant.status = "landed";
          out.landed += 1;
          continue;
        }
        const expired = BigInt(grant.expiry) < BigInt(Math.floor(now() / 1000)) || (grant.deadline != null && BigInt(grant.deadline) < BigInt(Math.floor(now() / 1000)));
        const chainNonce = await pub.readContract({ address: grant.account, abi: lockedAccountAbi, functionName: "nonce" }).catch(() => undefined) as bigint | undefined;
        if (expired || chainNonce == null || (grant.nonce != null && chainNonce > BigInt(grant.nonce)) || !grant.call) {
          // The signed Execute cannot land any more (deadline passed or its nonce was used by something else).
          if (chainNonce != null || expired) {
            delete record.grantedSessions![k];
            out.dropped += 1;
          }
          continue;
        }
        if (now() - grant.at < 90_000) continue;
        try {
          grant.hash = await relayer.send({ to: grant.account, data: grant.call, label: `session grant resend ${grant.account}` });
          grant.at = now();
          out.resent += 1;
        } catch (error) {
          console.warn("[sponsor] session grant resend", describeError(error));
        }
      }
    }
    save();
    return out;
  }

  async function relayExecute(body: Record<string, unknown>, ip?: string): Promise<{ hash: Hex }> {
    const account = asAddress(body.account, "account");
    if (ip && !limits.executeIp.take(`execute-ip:${ip}`)) throw new HttpError(429, "rate limited");
    if (!(await isSponsoredAccount(account))) throw new HttpError(404, "not a sponsored account");
    if (!isPaidAccount(account)) throw new HttpError(403, "gas is sponsored only for accounts with a storage purchase");
    const target = asAddress(body.target, "target");
    const data = String(body.data) as Hex;
    if (!isHex(data) || data.length < 10) throw new HttpError(400, "data must be calldata");
    const value = BigInt(String(body.value ?? 0));
    const nonce = BigInt(String(body.nonce));
    const deadline = BigInt(String(body.deadline));
    const signature = String(body.signature) as Hex;
    if (!state.gas) state.gas = { budget: emptyGasState() };
    assertRelayAllowed(state.gas.budget, account, target, now());
    const signed = await ownerSignedExecute(account, target, value, data, nonce, deadline, signature);
    const asOwner = signed.asOwner;
    // Rate limit per (account, signer) so garbage requests for someone else's account cannot lock its owner out.
    if (!limits.execute.take(`execute:${account}:${asOwner ? "owner" : (signed.signer ?? "?")}`)) throw new HttpError(429, "rate limited");
    // Nobody (owner or session key) may log third-party keys into the SessionKeyRegistry through the sponsor (C1).
    if (config.contracts.skr && target.toLowerCase() === config.contracts.skr.toLowerCase()) throw new HttpError(403, `call not allowed: ${target}`);
    if (!asOwner) {
      if (value !== 0n) throw new HttpError(400, "value must be 0");
      const selector = data.slice(0, 10).toLowerCase();
      const tokenOrPay = [config.contracts.usdfc, config.contracts.pay].map((a) => a.toLowerCase());
      if (tokenOrPay.includes(target.toLowerCase()) || FUND_SELECTORS.has(selector)) {
        throw new HttpError(403, `call not allowed: ${target} ${selector}`);
      }
      // addSessionKey stays owner-only: a session key must not grant further keys.
      if (target.toLowerCase() === account.toLowerCase() && selector === ADD_SESSION_KEY) {
        throw new HttpError(403, `session keys may not add session keys; ${target} ${selector} is not allowed`, { code: "session_add_key_not_allowed" });
      }
    }
    // A session key the sponsor accepted off-chain may still be landing: hold this call until it is on chain.
    if (!asOwner && signed.signer) {
      const inflight = pendingGrants.get(grantKey(account, signed.signer));
      if (inflight) await Promise.race([inflight, new Promise((resolve) => setTimeout(resolve, 45_000))]);
      const id = identityOfAccount(account);
      const grant = id ? state.users[id]?.grantedSessions?.[signed.signer.toLowerCase()] : undefined;
      if (grant && grant.status === "pending" && !(await grantLanded(account, signed.signer))) {
        throw new HttpError(429, "Your session key is still being registered on chain. Retrying shortly.", { code: "session_registering", retryAfter: 15 });
      }
    }
    const call = encodeFunctionData({
      abi: lockedAccountAbi,
      functionName: "execute",
      args: [target, value, data, nonce, deadline, signature],
    });
    // The simulation, the balance trace, the fee quote and the sponsor balance are independent reads: run them together
    // (each was a sequential round trip on a slow public RPC).
    const simulation = pub.call({ account: relayer.address, to: account, data: call }).then(() => undefined, (error: unknown) => error);
    const traced = asOwner ? Promise.resolve(false) : traceShowsBalanceChange(relayer.address, account, call);
    const feeQuote = pub.estimateFeesPerGas();
    const fundsRead = sponsorFunds();
    for (const early of [traced, feeQuote, fundsRead]) early.catch(() => undefined);
    const simulated = await simulation;
    if (simulated !== undefined) {
      throw new HttpError(422, `execute would revert: ${(simulated as { shortMessage?: string }).shortMessage ?? String(simulated)}`);
    }
    // Owner-signed addSessionKey (the simulation above proves the signature and nonce): accept the key off-chain now.
    let grantFor: { key: Address; expiry: bigint } | undefined;
    if (asOwner && target.toLowerCase() === account.toLowerCase() && data.slice(0, 10).toLowerCase() === ADD_SESSION_KEY) {
      try {
        const decoded = decodeFunctionData({ abi: lockedAccountAbi, data });
        if (decoded.functionName === "addSessionKey") {
          const [gkey, gexpiry] = decoded.args as readonly [Address, bigint];
          const horizon = BigInt(Math.floor(now() / 1000) + SESSION_GRANT_MAX_TTL_SEC);
          if (gexpiry > BigInt(Math.floor(now() / 1000)) && gexpiry <= horizon) grantFor = { key: getAddress(gkey), expiry: gexpiry };
        }
      } catch { /* not a decodable addSessionKey: no off-chain grant */ }
    }
    if (await traced) {
      throw new HttpError(403, "execute would change a balance");
    }
    // An owner-signed addSessionKey (passkey P-256 check ~180M gas on FEVM) made eth_estimateGas run ~50s on Glif, which
    // was most of the "72s / 500" sign-in. The simulation above already proved it succeeds: sign a fixed padded limit
    // (2026-11-28 live: used 178M of a 290M limit).
    // Folder-registry commits (every save) are sized without eth_estimateGas too: it took ~50s on Glif for these calls.
    const derived = grantFor ? ADD_SESSION_KEY_GAS : derivedExecuteGas(data);
    const gas = derived ?? await pub.estimateGas({ account: relayer.address, to: account, data: call, value: 0n } as never);
    // H2: the relayer signs exactly this limit (estimate × 1.3), never a second, uncapped estimate.
    const gasLimit = (gas * 13n) / 10n;
    const fees = await feeQuote;
    const maxFee = fees.maxFeePerGas ?? fees.gasPrice ?? 0n;
    const cost = reservedCostWei(gas, maxFee);
    const funds = await fundsRead;
    const reservationId = `${account}:${nonce}:${now()}`;
    const purchases = purchasesFor(account);
    const terminate = data.slice(0, 10).toLowerCase() === toFunctionSelector("function terminateService(uint256)").toLowerCase()
      && target.toLowerCase() === FWSS.toLowerCase();
    reserveGas(state.gas.budget, gasLimits, {
      account,
      reservationId,
      costWei: cost,
      gas: gasLimit,
      maxFeePerGas: maxFee,
      lifetimeCapWei: purchases > 0 || identityOfAccount(account) ? lifetimeCapWei(Math.max(1, purchases), gasLimits) : 0n,
      sponsorFilWei: funds.fil,
      sessionKey: asOwner ? null : signed.signer ?? null,
      // Session-signed calls skip the lifetime cap (per-day backstop instead); owner-signed calls keep the lifetime cap.
      sessionCall: !asOwner,
      ip: ip ?? null,
      now: now(),
      txMaxGas: terminate ? gasLimits.txMaxGasTerminate : gasLimits.txMaxGas,
    });
    save();
    let hash: Hex;
    // The sponsor wallet's own nonce can collide with a concurrent pool/handover send ("nonce too low", "already in
    // mpool"): the relayer re-reads its nonce after a failure, so resend the same call a couple of times.
    let sendError: unknown;
    let sent: Hex | undefined;
    for (let attempt = 0; attempt < 3 && !sent; attempt++) {
      try {
        sent = await relayer.send({ to: account, data: call, gas: gasLimit, label: `execute ${target} ${data.slice(0, 10)}` });
      } catch (error) {
        sendError = error;
        if (!/nonce|mpool|replace by fee|already known|underpriced/i.test(describeError(error))) break;
        console.warn(`[sponsor] execute send attempt ${attempt + 1}: ${describeError(error)}`);
        await new Promise((resolve) => setTimeout(resolve, 1_500));
      }
    }
    if (!sent) {
      // Nothing was broadcast: give the reservation back.
      releaseGas(state.gas.budget, reservationId);
      save();
      throw sendError;
    }
    hash = sent;
    if (grantFor) {
      // Accepted now, registered on chain in the background (rebroadcast by cron if dropped).
      recordGrant(account, grantFor.key, { expiry: grantFor.expiry.toString(), at: now(), status: "pending", hash, call, account, nonce: nonce.toString(), deadline: deadline.toString() });
      watchGrant(account, grantFor.key, hash, reservationId, cost);
      return { hash };
    }
    // Return at broadcast: the client already waits for its own receipt (and the save retry / rollback handles a revert).
    // Receipt accounting runs in the background.
    const settling = settleExecuteInBackground(hash, reservationId, cost, maxFee, account, target);
    executeSettlements.add(settling);
    void settling.finally(() => executeSettlements.delete(settling));
    return { hash, txHash: hash, status: "sent" } as { hash: Hex };
  }

  const executeSettlements = new Set<Promise<void>>();

  async function settleExecuteInBackground(hash: Hex, reservationId: string, cost: bigint, maxFee: bigint, account: Address, target: Address): Promise<void> {
    if (!state.gas) return;
    const budget = state.gas.budget;
    try {
      let receipt: { status?: string; gasUsed?: bigint | number; effectiveGasPrice?: bigint | number; gasPrice?: bigint | number } | undefined;
      try {
        receipt = (await receiptWait(hash)) as typeof receipt;
      } catch {
        // Broadcast but not confirmed in time: keep the full reservation charged (the sponsor may still pay it).
        settleGas(budget, reservationId, cost);
        save();
        return;
      }
      const actual = receipt?.gasUsed && (receipt.effectiveGasPrice || receipt.gasPrice)
        ? BigInt(receipt.gasUsed) * BigInt(receipt.effectiveGasPrice ?? receipt.gasPrice ?? maxFee)
        : cost;
      // H1: a mined revert still cost the sponsor gas, so it is charged like a success and counted toward a block.
      settleGas(budget, reservationId, actual);
      if (receipt?.status !== "success") {
        recordRelayFailure(budget, account, target, now());
        console.warn(`[sponsor] execute reverted on chain: ${hash}`);
      }
      save();
    } catch (error) {
      console.warn("[sponsor] execute settlement", error);
    }
  }

  // ---------------------------------------------------------------- deferred sweeps

  /** Retry `sweep` on configured accounts until something is swept (cron). */
  async function sweepDeferred(): Promise<(SweepResult & { at: string })[]> {
    const results: (SweepResult & { at: string })[] = [];
    // Failed (or interrupted) pool builds are sponsor-owned and unassigned: return their deposit too.
    const failedPool = Object.values(state.pool).filter((entry) => entry.status === "failed").map((entry) => entry.account);
    for (const account of [...(config.sweepAccounts ?? []), ...failedPool]) {
      if (state.sweeps[account]?.outcome === "swept") continue;
      try {
        state.sweeps[account] = { ...(await sweepAccount(pub, relayer, account, config.network)), at: new Date().toISOString() };
      } catch (error) {
        state.sweeps[account] = { account, funds: "?", lockup: "?", outcome: `error: ${error instanceof Error ? error.message : String(error)}`, at: new Date().toISOString() };
      }
      results.push(state.sweeps[account]!);
      const entry = state.pool[account];
      const result = state.sweeps[account]!;
      if (entry?.status === "failed" && (result.outcome === "swept" || result.funds === "0")) entry.status = "retired";
      save();
    }
    // Calibration test accounts: re-check every 6h (their lockup frees 30 days after terminate), at most 5 attempts per tick.
    let attempts = 0;
    for (const account of config.network === "mainnet" ? [] : (config.sweepTestAccounts ?? [])) {
      const prev = state.sweeps[account];
      if (attempts >= 5 || (prev && Date.now() - Date.parse(prev.at) < 6 * 3_600_000)) continue;
      attempts += 1;
      try {
        state.sweeps[account] = { ...(await sweepAccount(pub, relayer, account, config.network, { includeAssigned: true })), at: new Date().toISOString() };
      } catch (error) {
        state.sweeps[account] = { account, funds: "?", lockup: "?", outcome: `error: ${error instanceof Error ? error.message : String(error)}`, at: new Date().toISOString() };
      }
      results.push(state.sweeps[account]!);
      save();
    }
    return results;
  }

  // ---------------------------------------------------------------- HTTP (runtime-neutral)

  function parseJson(raw: string): Record<string, unknown> {
    if (raw.length > 256 * 1024) throw new HttpError(413, "body too large");
    try {
      return raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    } catch {
      throw new HttpError(400, "invalid JSON");
    }
  }

  function lookup(url: URL): { account: Address | null; x?: Hex; y?: Hex } {
    const credential = url.searchParams.get("credential");
    if (credential) {
      const found = Object.values(state.users).find((record) => record.credentialId === credential && record.owner.kind === "passkey");
      return found && found.owner.kind === "passkey" ? { account: found.account, x: found.owner.x, y: found.owner.y } : { account: null };
    }
    const user = url.searchParams.get("user");
    const id = user ? `eoa:${asAddress(user, "user").toLowerCase()}` : passkeyId(asBytes32(url.searchParams.get("x"), "x"), asBytes32(url.searchParams.get("y"), "y"));
    return { account: state.users[id]?.account ?? null };
  }

  /**
   * Cron: retry credits parked for funds (nothing was sent for them, so a retry is safe); refund through Stripe once
   * one has waited refundAfterHours. Without a Stripe key (local fake) they just keep waiting.
   */
  /** A paid credit that ended `failed` is retried by cron/alarm: up to this many times, with exponential backoff. */
  const MAX_CREDIT_RETRIES = 8;
  const creditRetryDelayMs = (attempt: number) => Math.min(30 * 60_000, 30_000 * 2 ** attempt);
  const retryableFailed = (credit: CreditRecord) =>
    credit.status === "failed" && Boolean(credit.paymentIntent) && !credit.refundId && !credit.disputed && (credit.retries ?? 0) < MAX_CREDIT_RETRIES;

  /** True while some paid, failed credit still has retries left (keeps the Durable Object alarm armed). */
  function hasRetryableFailedCredits(): boolean {
    return Object.values(state.credits).some(retryableFailed);
  }

  /**
   * Automatic completion of a credit that was paid (Stripe confirmed) but ended `failed` (nonce collision, RPC error, ...).
   * Never double-credits: a payment already refunded in Stripe is marked `refunded` and not retried; earlier txs are checked
   * first (resubmitGate): still open → fee-bump the same nonce, landed → recognised (delivered, or only the account exists so
   * the deposit is still owed), none can land → one fresh run through queueCredit. Runs from cron/alarm only, never on the
   * payment-to-usable path. Failures back off 30s, 1m, 2m … 30m and stop after MAX_CREDIT_RETRIES.
   */
  async function retryFailedCredits(): Promise<{ retried: string[]; delivered: string[]; refunded: string[]; rebroadcast: string[]; exhausted: string[]; errors: string[] }> {
    const out = { retried: [] as string[], delivered: [] as string[], refunded: [] as string[], rebroadcast: [] as string[], exhausted: [] as string[], errors: [] as string[] };
    for (const [id, credit] of Object.entries(state.credits)) {
      if (credit.status === "failed" && credit.paymentIntent && !credit.refundId && !credit.disputed && (credit.retries ?? 0) >= MAX_CREDIT_RETRIES) {
        out.exhausted.push(id);
        continue;
      }
      if (!retryableFailed(credit)) continue;
      if (credit.nextRetryAt && now() < Date.parse(credit.nextRetryAt)) continue;
      try {
        // Refunded in Stripe already (by us, or by hand in the dashboard): resolved, never credited.
        if (config.stripe.secretKey && credit.paymentIntent && (await paymentRefundedCents(config.stripe.secretKey, credit.paymentIntent, deps.fetch)) > 0) {
          credit.status = "refunded";
          credit.refundId = "refunded-in-stripe";
          credit.error = "payment was refunded in Stripe; not credited";
          out.refunded.push(id);
          save();
          continue;
        }
        const attempt = (credit.retries ?? 0) + 1;
        credit.retries = attempt;
        credit.nextRetryAt = new Date(now() + creditRetryDelayMs(attempt)).toISOString();
        save();
        const gate = await resubmitGate(credit);
        if (gate === "rebroadcast") {
          out.rebroadcast.push(id);
          continue;
        }
        if (gate === "landed") {
          let delivered = false;
          for (const tx of Object.values(credit.sentTxs ?? {})) {
            if (!/^(assign|credit) /.test(tx.label)) continue;
            const receipt = await pub.getTransactionReceipt({ hash: tx.hash }).catch(() => undefined);
            if (receipt?.status === "success") delivered = true;
          }
          if (delivered) {
            credit.status = "done";
            delete credit.error;
            out.delivered.push(id);
            save();
            continue;
          }
          // Only the account creation landed: keep the account record, the deposit is still owed.
        } else {
          // Nothing earlier can land: forget a half-made account record so the create path runs again from the start.
          const record = state.users[credit.identity];
          if (record && record.via === "create" && !(await isSponsoredAccount(record.account).catch(() => false))) delete state.users[credit.identity];
        }
        credit.status = "pending";
        delete credit.error;
        out.retried.push(id);
        void queueCredit(id, credit.credential);
      } catch (error) {
        out.errors.push(`${id}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    save();
    await creditQueue;
    for (const id of out.exhausted) console.error("[sponsor] paid credit still failed after automatic retries:", id);
    return out;
  }

  async function retryAwaiting(): Promise<{ retried: string[]; refunded: string[]; errors: string[] }> {
    const out = { retried: [] as string[], refunded: [] as string[], errors: [] as string[] };
    const maxAgeMs = (config.refundAfterHours ?? 24) * 3600_000;
    let funds: { fil: bigint; usdfc: bigint } | undefined;
    let reserved = 0n;
    for (const [id, credit] of Object.entries(state.credits)) {
      if (credit.status !== "awaiting-funds") continue;
      const age = now() - Date.parse(credit.paidAt ?? new Date(now()).toISOString());
      if (age >= maxAgeMs && config.stripe.secretKey && credit.paymentIntent) {
        try {
          const refund = await refundPayment(config.stripe.secretKey, credit.paymentIntent, { session: id, reason: "sponsor could not deliver storage credits in time" }, deps.fetch);
          credit.status = "refunded";
          credit.refundId = refund.id;
          credit.error = `refunded after ${config.refundAfterHours ?? 24}h without sponsor funds`;
          out.refunded.push(id);
        } catch (error) {
          out.errors.push(`${id}: ${error instanceof Error ? error.message : String(error)}`);
        }
        save();
        continue;
      }
      if (!funds) {
        try {
          funds = await sponsorFunds();
        } catch {
          continue;
        }
      }
      const need = BigInt(credit.usdfc);
      if (funds.usdfc < reserved + need || funds.fil < minFil()) continue; // still short: stay parked
      reserved += need;
      credit.status = "pending";
      delete credit.error;
      out.retried.push(id);
      void queueCredit(id);
    }
    save();
    await creditQueue;
    return out;
  }

  /**
   * Pool above target (e.g. SPONSOR_POOL_SIZE lowered): admin-sweep the excess ready accounts back to the treasury
   * (the sponsor on Calibration, so the USDFC is reused) and retire them. An entry leaves "ready" synchronously
   * before any await, so a concurrent purchase (which only takes "ready" entries) can never pick it.
   */
  async function trimPool(): Promise<{ account: Address; outcome: string; swept?: string }[]> {
    const out: { account: Address; outcome: string; swept?: string }[] = [];
    const current = await poolOnCurrentFactory("ready");
    const currentSet = new Set(current.map((entry) => entry.account));
    const stale = Object.values(state.pool).filter((entry) => entry.status === "ready" && !currentSet.has(entry.account));
    // Public leftover spares are retired by maintainPoolSpares; only private-ready accounts count toward the target.
    const privateSpares = current.filter((entry) => hasPrivateSpareDataset(entry));
    // Pre-registered gate: once a keyed spare is ready, spares without a pre-registered key are retired first.
    const unkeyed = preregActive() && privateSpares.some(isPrereg) ? privateSpares.filter((entry) => !isPrereg(entry)) : [];
    const excess = [...unkeyed, ...privateSpares.filter((entry) => !unkeyed.includes(entry) && (!preregActive() || isPrereg(entry))).slice(Math.max(0, poolTarget()))];
    const victims = [...stale, ...excess].filter((entry) => entry.status === "ready" && !assigningNow.has(entry.account));
    for (const entry of victims) {
      entry.status = "trimming";
    }
    if (victims.length) save();
    for (const entry of victims) {
      const reason = currentSet.has(entry.account) ? "trimmed: pool above target" : "trimmed: not on current factory";
      let result: SweepResult;
      try {
        result = await sweepAccount(pub, relayer, entry.account, config.network);
      } catch (error) {
        result = { account: entry.account, funds: "?", lockup: "?", outcome: `error: ${error instanceof Error ? error.message : String(error)}` };
      }
      state.sweeps[entry.account] = { ...result, at: new Date(now()).toISOString() };
      if (result.outcome === "swept" || result.funds === "0") {
        entry.status = "retired";
        entry.error = reason;
      } else if (result.outcome.startsWith("error")) {
        entry.status = "failed"; // a sweep may have been sent: never hand it out again; sweepDeferred retries
        entry.error = `trim: ${result.outcome}`;
      } else entry.status = "ready"; // nothing moved: still a funded warm account
      save();
      out.push({ account: entry.account, outcome: result.outcome, ...(result.swept ? { swept: result.swept } : {}) });
    }
    return out;
  }

  /**
   * "assigning" entries with no assign in flight here (a crash or an RPC error after sending): read the chain.
   * Still unassigned → back to "ready". Assigned → "assigned", and if the buyer's pool credit failed without an
   * account, finish it (the handover landed; only the receipt read failed).
   */
  async function reconcileAssigning(): Promise<{ account: Address; outcome: string }[]> {
    const out: { account: Address; outcome: string }[] = [];
    for (const entry of Object.values(state.pool)) {
      if (entry.status !== "assigning" || assigningNow.has(entry.account)) continue;
      let unassigned: boolean;
      try {
        unassigned = (await pub.readContract({ address: entry.account, abi: poolAccountAbi, functionName: "unassigned" })) as boolean;
      } catch {
        continue;
      }
      if (entry.status !== "assigning" || assigningNow.has(entry.account)) continue;
      if (unassigned) {
        entry.status = "ready";
        delete entry.assignedTo;
        out.push({ account: entry.account, outcome: "not assigned on chain: back to ready" });
      } else {
        entry.status = "assigned";
        let outcome = "assigned on chain";
        const identity = entry.assignedTo ? parseIdentityId(entry.assignedTo) : undefined;
        const found = entry.assignedTo ? Object.values(state.credits).find((c) => c.identity === entry.assignedTo && c.path === "pool" && c.status === "failed" && !c.account) : undefined;
        if (identity && found && !state.users[entry.assignedTo!]) {
          state.users[entry.assignedTo!] = { owner: ownerOf(identity), account: entry.account, sessionExpiry: entry.sessionExpiry, dataSetId: entry.dataSetId, providerId: entry.providerId, dataSetTx: entry.dataSetTx, via: "pool", ...(found.credential ? { credentialId: found.credential } : {}) };
          found.account = entry.account;
          found.status = "done";
          found.error = "reconciled: handover landed on chain";
          outcome += "; buyer's credit completed";
        }
        out.push({ account: entry.account, outcome });
      }
      save();
    }
    return out;
  }

  /**
   * Watch broadcast and included handover txs: bump fees if a tipset does not include them in time,
   * resubmit on drop/reorg/revert, and unwind only when a resubmit is impossible.
   */
  let landingTail = Promise.resolve();
  async function checkHandoverFinality(): Promise<{ finalized: string[]; dropped: string[]; reverted: string[]; resubmitted: string[]; unwound: string[]; rebroadcast: string[]; stuck: string[] }> {
    const run = landingTail.then(runHandoverFinality, runHandoverFinality);
    landingTail = run.then(() => undefined, () => undefined);
    return run;
  }
  async function runHandoverFinality(): Promise<{ finalized: string[]; dropped: string[]; reverted: string[]; resubmitted: string[]; unwound: string[]; rebroadcast: string[]; stuck: string[] }> {
    const out = { finalized: [] as string[], dropped: [] as string[], reverted: [] as string[], resubmitted: [] as string[], unwound: [] as string[], rebroadcast: [] as string[], stuck: [] as string[] };
    try {
    const head = await headNumber();
    for (const [id, credit] of Object.entries(state.credits)) {
      if (credit.finality === "finalized") continue;
      if (credit.status !== "done" && credit.finality !== "included" && credit.finality !== "sent") continue;
      const hash = latestHandoverHash(credit);
      if (!hash && !credit.inclusion?.length) continue;

      if (credit.finality === "sent" || !credit.inclusion?.length) {
        if (!hash) continue;
        let found: { blockNumber: bigint; blockHash: Hex; reverted?: boolean } | undefined;
        let landedHash: Hex = hash;
        try {
          found = await peekHandoverInclusion(hash);
        } catch {
          found = undefined;
        }
        // A fee-bump replacement can lose to the original it replaced (same nonce): then only the earlier hash is ever
        // mined, and bumping the replacement again fails forever with "nonce too low". Check every same-nonce hash.
        if (!found) {
          const nonce = credit.sentTxs?.[hash.toLowerCase()]?.nonce;
          const sameNonce = Object.values(credit.sentTxs ?? {}).filter((tx) => nonce === undefined || tx.nonce === nonce).map((tx) => tx.hash);
          const siblings = [...new Set([...sameNonce, ...(credit.replacedHashes ?? [])].map((h) => h.toLowerCase()))].filter((h) => h !== hash.toLowerCase()) as Hex[];
          for (const sibling of siblings) {
            const other = await peekHandoverInclusion(sibling).catch(() => undefined);
            if (other && !other.reverted) {
              found = other;
              landedHash = sibling;
              credit.hash = sibling;
              break;
            }
          }
        }
        if (found && !found.reverted) {
          recordInclusion(credit, credit.path === "create" ? "create" : "assign", { transactionHash: landedHash, blockNumber: found.blockNumber, blockHash: found.blockHash });
          credit.finality = "included";
          delete credit.error;
          markTiming(credit, "assignIncluded", { session: id, assignBlock: found.blockNumber.toString(), assignBlockHash: found.blockHash });
          save();
          if (credit.account) void maybeInstallSession(credit, credit.account);
          continue;
        }
        if (found?.reverted) {
          if (credit.path === "pool" && credit.account && await assignReceiptOutOfGas(credit, landedHash)) {
            if (await resubmitPoolAssign(credit, "assign ran out of gas; retrying with more gas")) {
              out.resubmitted.push(id);
              continue;
            }
          }
          out.reverted.push(id);
          await recoverHandover(id, credit, "reverted", out);
          continue;
        }
        const sentAt = BigInt(credit.sentAtBlock ?? "0");
        if (sentAt && head >= sentAt + BigInt(includeWithinEpochs)) {
          try {
            const next = await rebroadcastHandover(credit, hash);
            if (next) {
              out.rebroadcast.push(id);
              continue;
            }
          } catch (error) {
            console.warn("[sponsor] rebroadcast failed", error);
          }
          if ((credit.rebroadcasts ?? 0) >= maxRebroadcasts) {
            credit.error = "handover not included after fee bumps; retrying";
            out.stuck.push(id);
            save();
            await recoverHandover(id, credit, "dropped", out);
          }
        }
        continue;
      }

      let worst: "finalized" | "included" | "dropped" | "reverted" = "finalized";
      for (const row of credit.inclusion ?? []) {
        const recorded: RecordedInclusion = { hash: row.hash, blockNumber: row.blockNumber, blockHash: row.blockHash };
        const result = await receiptFate(pub, recorded, { finalityEpochs: FINALITY_EPOCHS });
        if (result.fate === "dropped" || result.fate === "reverted") {
          worst = result.fate;
          break;
        }
        if (result.blockHash && result.blockNumber != null && (result.blockHash.toLowerCase() !== row.blockHash.toLowerCase() || result.blockNumber.toString() !== row.blockNumber)) {
          row.blockHash = result.blockHash;
          row.blockNumber = result.blockNumber.toString();
        }
        if (result.fate === "included") worst = "included";
      }
      if (worst === "finalized") {
        credit.finality = "finalized";
        out.finalized.push(id);
        save();
        continue;
      }
      if (worst === "included") {
        credit.finality = "included";
        save();
        continue;
      }
      if (worst === "dropped" && hash) {
        try {
          const next = await rebroadcastHandover(credit, hash);
          if (next) {
            out.rebroadcast.push(id);
            out.dropped.push(id);
            continue;
          }
        } catch (error) {
          console.warn("[sponsor] rebroadcast after drop failed", error);
        }
      }
      out.dropped.push(id);
      if (worst === "reverted") out.reverted.push(id);
      await recoverHandover(id, credit, worst, out);
    }
    } finally { /* serialized via landingTail */ }
    return out;
  }

  /** Resubmit a failed handover. Unwind the pool account only when that is required to send again. */
  async function recoverHandover(id: string, credit: CreditRecord, reason: "dropped" | "reverted", out: { resubmitted: string[]; unwound: string[]; stuck: string[] }): Promise<void> {
    const account = credit.account;
    credit.error = reason === "reverted" ? "handover tx reverted; retrying" : "handover tx dropped or reorged; retrying";
    save();
    const gate = await resubmitGate(credit).catch(() => "rebroadcast" as const);
    if (gate === "rebroadcast") {
      out.stuck.push(id);
      return; // an earlier nonce is still open: it was re-sent with the same nonce; check again next tick
    }
    if (gate === "landed") {
      credit.status = "done";
      credit.finality = "included";
      delete credit.error;
      save();
      return;
    }
    if (credit.path === "pool" && account) {
      let unassigned = true;
      try {
        unassigned = (await pub.readContract({ address: account, abi: poolAccountAbi, functionName: "unassigned" })) as boolean;
      } catch {
        unassigned = true;
      }
      const entry = Object.values(state.pool).find((item) => item.account.toLowerCase() === account.toLowerCase());
      if (!unassigned && entry) {
        // Still assigned on-chain — keep the credit ready; a receipt drop was a false read.
        credit.account = account;
        credit.status = "done";
        credit.finality = "included";
        delete credit.error;
        entry.status = "assigned";
        save();
        return;
      }
      if (unassigned) {
        if (entry) {
          entry.status = "ready";
          delete entry.assignedTo;
        }
        if (credit.identity && state.users[credit.identity]?.account?.toLowerCase() === account.toLowerCase()) {
          delete state.users[credit.identity];
        }
        credit.status = "pending";
        delete credit.account;
        delete credit.inclusion;
        delete credit.hash;
        credit.finality = "dropped";
        out.unwound.push(id);
        save();
        try {
          await queueCredit(id, credit.credential);
          if (state.credits[id]?.status === "done") out.resubmitted.push(id);
        } catch (error) {
          credit.status = "failed";
          credit.error = `resubmit: ${error instanceof Error ? error.message : String(error)}`;
          out.stuck.push(id);
          save();
        }
        return;
      }
    }
    credit.status = "pending";
    delete credit.account;
    credit.finality = "dropped";
    save();
    try {
      await queueCredit(id, credit.credential);
      if (state.credits[id]?.status === "done") out.resubmitted.push(id);
    } catch (error) {
      credit.status = "failed";
      credit.error = `resubmit: ${error instanceof Error ? error.message : String(error)}`;
      out.stuck.push(id);
      save();
    }
  }


  const poolCare: PoolCareConfig = { ...DEFAULT_POOL_CARE, ...config.poolCare };
  const alertsCfg: AlertThresholds | undefined = config.alerts?.enabled ? config.alerts : undefined;
  const usdfcNeed = usdfcReserveNeed({
    poolSize: Math.max(baseSize, config.pool?.preregLive ? preregSize : 0),
    seedUsdfc: config.pool?.seedUsdfc ?? "1",
    topUpMonths: poolCare.topUpMonths,
    pricing,
  });
  const filFloor = () => gasLimits.filFloorWei > 0n ? gasLimits.filFloorWei : parseUnits("0.05", 18);

  function spareCreatedAtMs(entry: PoolEntry): number {
    if (entry.createdAt) {
      const parsed = Date.parse(entry.createdAt);
      if (Number.isFinite(parsed)) return parsed;
    }
    return createdAtFromSessionExpiry(entry.sessionExpiry, ACCOUNT_TTL_SEC, now());
  }

  async function readSparePay(entry: PoolEntry): Promise<{ available: bigint; lockup: bigint; rate: bigint; runwayDays: number }> {
    const epoch = await pub.getBlockNumber();
    const [funds, lockupCurrent, lockupRate, settledAt] = (await pub.readContract({
      address: PAY,
      abi: payAbi,
      functionName: "accounts",
      args: [USDFC, entry.account],
    })) as readonly bigint[];
    const settled = settledPayAccount(funds, lockupCurrent, lockupRate, settledAt, epoch);
    const days = runwayDays(settled.available, lockupRate);
    entry.pay = {
      available: formatUnits(settled.available, 18),
      lockup: formatUnits(settled.lockup, 18),
      ratePerMonth: formatUnits(effectiveRate(lockupRate) * 86_400n, 18),
      runwayDays: days,
      checkedAt: new Date(now()).toISOString(),
    };
    return { available: settled.available, lockup: settled.lockup, rate: lockupRate, runwayDays: days };
  }

  /** `usdfcNeed` null = the action spends no USDFC (retiring a spare sweeps its USDFC back), so only FIL gas is gated. */
  function canSpendForPoolCare(funds: { fil: bigint; usdfc: bigint }, usdfcNeed: bigint | null): string | null {
    if (funds.fil < filFloor() || funds.fil < minFil()) return `FIL floor ${formatUnits(filFloor(), 18)}`;
    if (usdfcNeed !== null && funds.usdfc < pendingUsdfc() + usdfcNeed) return "sponsor USDFC reserved for paid credits";
    return null;
  }

  /** `admin`: the sponsor retiring its own spare is not user gas, so the per-account lifetime cap (spent building the spare) does not apply. */
  async function withCareGas<T>(account: Address, work: () => Promise<T>, opts: { admin?: boolean } = {}): Promise<T> {
    if (!state.gas) state.gas = { budget: emptyGasState() };
    const funds = await sponsorFunds();
    const reservationId = `pool-care:${account}:${now()}`;
    const cost = gasLimits.txMaxFeeWei;
    reserveGas(state.gas.budget, gasLimits, {
      account,
      reservationId,
      costWei: cost,
      gas: 1n,
      maxFeePerGas: cost,
      lifetimeCapWei: opts.admin ? lifetimeCapWei(0, gasLimits) * 20n : lifetimeCapWei(0, gasLimits),
      sponsorFilWei: funds.fil,
      sessionKey: null,
      ip: null,
      now: now(),
    });
    save();
    try {
      const result = await work();
      settleGas(state.gas.budget, reservationId, cost);
      save();
      return result;
    } catch (error) {
      releaseGas(state.gas.budget, reservationId);
      save();
      throw error;
    }
  }

  async function terminateSpareDataset(entry: PoolEntry): Promise<Hex | undefined> {
    const dataSetId = entry.dataSetId;
    if (deps.terminatePoolDataset) return (await deps.terminatePoolDataset(entry.account, dataSetId ?? "")).hash;
    if (!dataSetId) return undefined;
    let unassigned = true;
    try {
      unassigned = Boolean(await pub.readContract({ address: entry.account, abi: lockedAccountAbi, functionName: "unassigned" }));
    } catch { /* treat as unassigned */ }
    if (unassigned) {
      await relayer.relay({
        to: config.factory,
        label: `retire assign ${entry.account}`,
        data: encodeFunctionData({
          abi: lockedFactoryAbi,
          functionName: "assign",
          args: [entry.account, relayer.address, ZERO32, ZERO32, 0n],
        }),
      });
    }
    const sign = deps.sponsorKey
      ? (params: Parameters<NonNullable<Relayer["signTypedData"]>>[0]) => privateKeyToAccount(deps.sponsorKey!).signTypedData(params as never)
      : relayer.signTypedData?.bind(relayer);
    if (!sign) throw new Error("cannot terminate pool dataset: no sponsor signer");
    const nonce = (await pub.readContract({ address: entry.account, abi: lockedAccountAbi, functionName: "nonce" })) as bigint;
    const deadline = BigInt(Math.floor(now() / 1000) + 3600);
    const data = encodeFunctionData({
      abi: parseAbi(["function terminateService(uint256 dataSetId)"]),
      functionName: "terminateService",
      args: [BigInt(dataSetId)],
    });
    const signature = await sign({
      domain: executeDomain(config.chainId, entry.account) as never,
      types: EXECUTE_TYPES,
      primaryType: "Execute",
      message: { target: FWSS, value: 0n, data, nonce, deadline },
    });
    const receipt = await relayer.relay({
      to: entry.account,
      label: `terminate ${entry.account} dataset ${dataSetId}`,
      data: encodeFunctionData({
        abi: lockedAccountAbi,
        functionName: "execute",
        args: [FWSS, 0n, data, nonce, deadline, signature],
      }),
    });
    return receipt.transactionHash;
  }

  /**
   * For each unassigned ready spare: retire if older than max age (terminate + sweep, pool rebuilds);
   * otherwise top up from the sponsor when Filecoin Pay runway is below the configured threshold.
   */
  async function maintainPoolSpares(): Promise<{ toppedUp: Address[]; retired: Address[]; skipped: { account: Address; reason: string }[] }> {
    const out = { toppedUp: [] as Address[], retired: [] as Address[], skipped: [] as { account: Address; reason: string }[] };
    const ready = (await poolOnCurrentFactory("ready")).filter((entry) => entry.status === "ready" && !assigningNow.has(entry.account));
    for (const entry of ready) {
      if (entry.status !== "ready" || assigningNow.has(entry.account)) continue;
      let pay: { available: bigint; lockup: bigint; rate: bigint; runwayDays: number };
      try {
        pay = await readSparePay(entry);
      } catch (error) {
        out.skipped.push({ account: entry.account, reason: error instanceof Error ? error.message : String(error) });
        continue;
      }
      const age = ageDays(spareCreatedAtMs(entry), now());
      // Legacy public data set: retire (never hand to a buyer). Dataset-less (acffc9d): attach a private one. Else care.
      const action = hasPublicSpareDataset(entry) ? "retire" : !hasPrivateSpareDataset(entry) ? "attach-private" : decideSpareCare({ ageDays: age, runwayDays: pay.runwayDays, care: poolCare });
      if (action === "ok") {
        entry.care = { at: new Date(now()).toISOString(), action: "ok" };
        if (!entry.poolSession?.enc && !entry.poolSession?.address) {
          try { await attachPoolSession(entry); } catch (error) { console.warn("[sponsor] pool session upgrade", error instanceof Error ? error.message : error); }
        } else if (entry.poolSession?.installed === "parked") {
          try { await upgradeParkedPoolSession(entry); } catch (error) { console.warn("[sponsor] pool session register", error instanceof Error ? error.message : error); }
        }
        save();
        continue;
      }
      let funds: { fil: bigint; usdfc: bigint };
      try {
        funds = await sponsorFunds();
      } catch (error) {
        out.skipped.push({ account: entry.account, reason: error instanceof Error ? error.message : String(error) });
        continue;
      }
      // M2: a purchase may have taken this spare while we awaited the chain.
      if (entry.status !== "ready" || assigningNow.has(entry.account)) continue;
      if (action === "attach-private") {
        const blocked = canSpendForPoolCare(funds, null);
        if (blocked) {
          entry.care = { at: new Date(now()).toISOString(), action: "skip", error: blocked };
          out.skipped.push({ account: entry.account, reason: blocked });
          save();
          continue;
        }
        try {
          const opened = await withCareGas(entry.account, () => openDataset(entry.account, poolPrivateMetadata()), { admin: true });
          if (entry.status !== "ready" || assigningNow.has(entry.account)) continue; // purchased while we opened
          Object.assign(entry, { dataSetId: opened.dataSetId, dataSetTx: opened.txHash, providerId: config.providerId.toString(), privateDataset: true });
          entry.care = { at: new Date(now()).toISOString(), action: "attach-private", hash: opened.txHash };
          save();
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          entry.care = { at: new Date(now()).toISOString(), action: "skip", error: message };
          out.skipped.push({ account: entry.account, reason: message });
          save();
        }
        continue;
      }
      if (action === "retire") {
        const blocked = canSpendForPoolCare(funds, null);
        if (blocked) {
          entry.care = { at: new Date(now()).toISOString(), action: "skip", error: blocked };
          out.skipped.push({ account: entry.account, reason: blocked });
          save();
          continue;
        }
        entry.status = "trimming";
        save();
        try {
          const hash = await withCareGas(entry.account, () => terminateSpareDataset(entry), { admin: true });
          let result: SweepResult;
          try {
            result = await sweepAccount(pub, relayer, entry.account, config.network);
          } catch (error) {
            result = { account: entry.account, funds: "?", lockup: "?", outcome: `error: ${error instanceof Error ? error.message : String(error)}` };
          }
          state.sweeps[entry.account] = { ...result, at: new Date(now()).toISOString() };
          entry.status = "retired";
          entry.error = hasPublicSpareDataset(entry) ? "retired: spare with a public data set (buyers get a private one)" : "retired: older than max pool age";
          entry.care = { at: new Date(now()).toISOString(), action: "retire", ...(hash ? { hash } : {}), ...(result.swept ? { amount: result.swept } : {}) };
          out.retired.push(entry.account);
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          if (error instanceof GasBudgetError) {
            entry.status = "ready";
            entry.care = { at: new Date(now()).toISOString(), action: "skip", error: message };
            out.skipped.push({ account: entry.account, reason: message });
          } else {
            entry.status = "failed";
            entry.error = `retire: ${message}`;
            entry.care = { at: new Date(now()).toISOString(), action: "retire", error: message };
            out.skipped.push({ account: entry.account, reason: message });
          }
        }
        save();
        continue;
      }
      const amount = topUpToMonths(pay.available, pay.rate, poolCare.topUpMonths);
      if (amount <= 0n) {
        entry.care = { at: new Date(now()).toISOString(), action: "ok" };
        save();
        continue;
      }
      if (entry.status !== "ready" || assigningNow.has(entry.account)) continue;
      const blocked = canSpendForPoolCare(funds, amount);
      if (blocked) {
        entry.care = { at: new Date(now()).toISOString(), action: "skip", error: blocked };
        out.skipped.push({ account: entry.account, reason: blocked });
        save();
        continue;
      }
      try {
        const hash = await withCareGas(entry.account, () => deposit(entry.account, amount, `pool top-up ${entry.account}`));
        entry.hashes = [...(entry.hashes ?? []), hash];
        entry.care = { at: new Date(now()).toISOString(), action: "topup", amount: formatUnits(amount, 18), hash };
        await readSparePay(entry).catch(() => undefined);
        out.toppedUp.push(entry.account);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        entry.care = { at: new Date(now()).toISOString(), action: "skip", error: message };
        out.skipped.push({ account: entry.account, reason: message });
      }
      save();
    }
    return out;
  }

  async function spareStatusRows() {
    const rows = [];
    for (const entry of await poolOnCurrentFactory("ready")) {
      try {
        if (!entry.pay) await readSparePay(entry);
      } catch { /* leave last snapshot */ }
      rows.push({
        account: entry.account,
        status: entry.status,
        createdAt: entry.createdAt ?? null,
        ageDays: ageDays(spareCreatedAtMs(entry), now()),
        availableUsdfc: entry.pay?.available ?? null,
        lockupUsdfc: entry.pay?.lockup ?? null,
        rateUsdfcPerMonth: entry.pay?.ratePerMonth ?? null,
        runwayDays: entry.pay?.runwayDays ?? null,
        // How the pool session key was installed: "skr" = pre-registered by the V3 upgrade, "parked" = fallback, null = none.
        installed: entry.poolSession?.installed ?? null,
        lastAction: entry.care ?? null,
      });
    }
    return rows;
  }


  function balanceSnapshot(funds: { fil: bigint; usdfc: bigint } | null) {
    if (!funds || !config.alerts) return null;
    const runways = Object.values(state.pool)
      .filter((entry) => entry.status === "ready" && typeof entry.pay?.runwayDays === "number")
      .map((entry) => entry.pay!.runwayDays);
    return classifyBalances({
      filWei: funds.fil,
      usdfcWei: funds.usdfc,
      owedUsdfcWei: pendingUsdfc(),
      spareRunways: runways,
      thresholds: config.alerts,
    });
  }

  function alertView(funds: { fil: bigint; usdfc: bigint } | null) {
    if (!config.alerts) return { enabled: false };
    const snapshot = balanceSnapshot(funds);
    if (!snapshot) return { enabled: config.alerts.enabled, level: "unknown" };
    return alertStatusView(state.alerts?.balance, snapshot, config.alerts, usdfcNeed);
  }

  async function checkBalanceAlerts(): Promise<{ action: AlertAction | null; level: AlertLevel | "unknown"; sent: boolean; error?: string }> {
    if (!alertsCfg) return { action: null, level: "ok", sent: false };
    let funds: { fil: bigint; usdfc: bigint };
    try {
      funds = await sponsorFunds();
    } catch (error) {
      return { action: null, level: "unknown", sent: false, error: error instanceof Error ? error.message : String(error) };
    }
    const snapshot = balanceSnapshot(funds);
    if (!snapshot) return { action: null, level: "ok", sent: false };
    const prev = state.alerts?.balance;
    const action = decideBalanceAlert({
      prev: prev ? { level: prev.level, lastSentAt: prev.lastSentAt ? Date.parse(prev.lastSentAt) : undefined } : undefined,
      level: snapshot.level,
      now: now(),
      reminderMs: alertsCfg.reminderMs,
    });
    state.alerts ??= {};
    const record: BalanceAlertRecord = {
      ...(prev ?? { level: "ok" }),
      level: snapshot.level,
      reasons: snapshot.reasons,
      fil: fmtToken(snapshot.filWei),
      usdfc: fmtToken(snapshot.usdfcWei),
    };
    state.alerts.balance = record;
    if (!action) {
      save();
      return { action: null, level: snapshot.level, sent: false };
    }
    const lastAttempt = record.lastAttemptAt ? Date.parse(record.lastAttemptAt) : 0;
    const retryAfter = deps.sendEmail ? 10 * 60 * 1000 : alertsCfg.reminderMs;
    if (record.lastError && lastAttempt && now() - lastAttempt < retryAfter && record.lastAction === action) {
      save();
      return { action, level: snapshot.level, sent: false, error: record.lastError };
    }
    if (!deps.sendEmail) {
      record.lastError = "no mailer: enable Cloudflare Email Routing send_email on scionbase.ai, or set RESEND_API_KEY";
      record.lastAttemptAt = new Date(now()).toISOString();
      record.lastAction = action;
      save();
      return { action, level: snapshot.level, sent: false, error: record.lastError };
    }
    try {
      const email = composeAlertEmail({
        action,
        snapshot,
        network: config.network,
        sponsor: relayer.address,
        thresholds: alertsCfg,
        need: usdfcNeed,
      });
      const result = await deps.sendEmail(email);
      record.lastSentAt = new Date(now()).toISOString();
      record.lastAction = action;
      record.lastChannel = result?.channel;
      delete record.lastError;
      record.lastAttemptAt = record.lastSentAt;
      save();
      return { action, level: snapshot.level, sent: true };
    } catch (error) {
      record.lastError = error instanceof Error ? error.message : String(error);
      record.lastAttemptAt = new Date(now()).toISOString();
      record.lastAction = action;
      save();
      return { action, level: snapshot.level, sent: false, error: record.lastError };
    }
  }

    /** Background tick (Worker cron / Node interval): owed credits first, then the pool, then deferred sweeps. */
  async function cronTick() {
    expireCheckouts();
    const reconciled = await reconcileAssigning();
    const assigns = await retryUnassignedHandovers();
    const finality = await checkHandoverFinality();
    const credits = await retryAwaiting();
    const failedCredits = await retryFailedCredits();
    const grants = await retryPendingGrants();
    const trimmed = await trimPool();
    const care = await maintainPoolSpares();
    const alerts = await checkBalanceAlerts();
    void refillPool();
    const swept = await sweepDeferred();
    return { reconciled, finality, assigns, credits, failedCredits, grants, trimmed, care, alerts, swept, pool: poolStatus().counts };
  }

  /** Off-chain reserve + creation fees from delivered purchases: dollars owed back to the sponsor. */
  function ledger() {
    let reserve = 0;
    let creation = 0;
    let purchases = 0;
    let first = 0;
    for (const credit of Object.values(state.credits)) {
      if (credit.status !== "done") continue;
      purchases += 1;
      reserve += credit.reserveCents;
      creation += credit.setupCents;
      if (credit.setupCents) first += 1;
    }
    return { purchases, firstPurchases: first, reserveUsd: reserve / 100, creationFeesUsd: creation / 100, owedToSponsorUsd: (reserve + creation) / 100 };
  }

  async function status() {
    let funds: { fil: bigint; usdfc: bigint } | null = null;
    try {
      funds = await sponsorFunds();
    } catch {
      funds = null;
    }
    const lowFil = parseUnits(config.lowFil ?? "0.05", 18);
    const lowUsdfc = parseUnits(config.lowUsdfc ?? "20", 18);
    const owed = pendingUsdfc();
    const level = !funds ? "unknown" : funds.fil < minFil() || funds.usdfc <= owed ? "empty" : funds.fil < lowFil || funds.usdfc - owed < lowUsdfc ? "low" : "ok";
    const credits: Record<string, number> = {};
    for (const credit of Object.values(state.credits)) credits[credit.status] = (credits[credit.status] ?? 0) + 1;
    return {
      network: config.network,
      sponsor: relayer.address,
      funds: {
        level,
        fil: funds ? formatUnits(funds.fil, 18) : null,
        usdfc: funds ? formatUnits(funds.usdfc, 18) : null,
        owedUsdfc: formatUnits(owed, 18),
        thresholds: { minFil: config.minSponsorFil ?? "0.005", lowFil: config.lowFil ?? "0.05", lowUsdfc: config.lowUsdfc ?? "20" },
      },
      checkoutOpen: level === "ok" || level === "low",
      ledger: ledger(),
      pool: {
        ...poolStatus().counts,
        care: poolCare,
        spares: await spareStatusRows(),
      },
      credits,
      refundAfterHours: config.refundAfterHours ?? 24,
      contracts: await chainContracts(),
      gas: gasStatus(state.gas?.budget ?? emptyGasState(), gasLimits, funds?.fil ?? null),
      alerts: alertView(funds),
    };
  }

  async function chainContracts() {
    const factory = config.factory;
    const read = async (fn: "beacon" | "implementation" | "REGISTRY" | "PAY" | "FWSS" | "TOKEN") =>
      pub.readContract({ address: factory, abi: lockedFactoryAbi, functionName: fn } as never).catch(() => undefined) as Promise<Address | undefined>;
    const [beacon, implementation, registry, pay, fwss, token] = await Promise.all([
      config.beacon ? Promise.resolve(config.beacon) : read("beacon"),
      read("implementation"),
      config.registry ? Promise.resolve(config.registry) : read("REGISTRY"),
      read("PAY"),
      read("FWSS"),
      read("TOKEN"),
    ]);
    return {
      factory,
      legacyFactory: config.legacyFactory ?? null,
      beacon: beacon ?? null,
      implementation: implementation ?? null,
      registry: registry ?? null,
      allowlist: {
        pay: pay ?? config.contracts.pay,
        fwss: fwss ?? config.contracts.fwss,
        token: token ?? config.contracts.usdfc,
      },
    };
  }

  async function health() {
    const st = await status();
    const warnings: string[] = [];
    if (st.funds.level === "low") warnings.push(`sponsor wallet low: ${st.funds.fil} FIL / ${st.funds.usdfc} USDFC`);
    if (st.funds.level === "empty") warnings.push(`sponsor wallet empty: card checkout paused (${st.funds.fil} FIL / ${st.funds.usdfc} USDFC, ${st.funds.owedUsdfc} USDFC owed)`);
    if (st.funds.level === "unknown") warnings.push("sponsor balance unreadable (RPC)");
    if (poolTarget() && !poolStatus().counts.ready) warnings.push("warm pool empty: purchases use on-demand creation");
    if (st.credits["awaiting-funds"]) warnings.push(`${st.credits["awaiting-funds"]} paid credit(s) awaiting sponsor funds`);
    const alertLevel = (st.alerts as { level?: string } | undefined)?.level;
    if (alertLevel === "warn" || alertLevel === "critical") {
      const reasons = ((st.alerts as { reasons?: string[] }).reasons ?? []).join("; ") || alertLevel;
      warnings.push(`balance alert (${alertLevel}): ${reasons}`);
    }
    return {
      ok: true,
      funds: st.funds.level,
      checkoutOpen: st.checkoutOpen,
      warnings,
      network: config.network,
      chainId: config.chainId,
      sponsor: relayer.address,
      factory: config.factory,
      providerId: config.providerId.toString(),
      stripe: { checkout: Boolean(config.stripe.secretKey) || Boolean(config.stripe.fake), webhook: Boolean(config.stripe.webhookSecret), fake: Boolean(config.stripe.fake) },
      pool: poolStatus().counts,
    };
  }

  function poolStatus() {
    const counts: Record<string, number> = { target: poolTarget() };
    for (const entry of Object.values(state.pool)) counts[entry.status] = (counts[entry.status] ?? 0) + 1;
    return {
      counts,
      refilling: Boolean(refilling),
      entries: Object.values(state.pool).map(({ account, status, dataSetId, providerId, assignedTo, error }) => ({ account, status, dataSetId, providerId, assigned: Boolean(assignedTo), error })),
    };
  }

  async function handle(req: SponsorRequest): Promise<SponsorResponse> {
    try {
      const url = new URL(req.url || "/", "http://sponsor");
      const ok = (body: unknown): SponsorResponse => ({ status: 200, body });
      if (req.method === "OPTIONS") return { status: 204, body: {} };
      if (req.method === "GET" && url.pathname === "/health") return ok(await health());
      if (req.method === "GET" && url.pathname === "/pool") return ok(poolStatus());
      if (req.method === "GET" && url.pathname === "/status") return ok(await status());
      if (req.method === "GET" && url.pathname === "/config") return ok({ network: config.network, chainId: config.chainId, ...(await chainContracts()) });
      if (req.method === "GET" && url.pathname === "/pricing") {
        return ok({ minFirstUsd: pricing.minFirstCents / 100, minTopUpUsd: pricing.minTopUpCents / 100, maxUsd: pricing.maxCents / 100, suggestedUsd: pricing.suggestedCents / 100, setupFeeUsd: pricing.setupCents / 100, reserveUsd: pricing.reserveCents / 100, minCreditUsd: pricing.minCreditCents / 100, minNetUsd: pricing.minNetCents / 100, stripeFee: { pct: pricing.stripeFeeBps / 100, fixedUsd: pricing.stripeFeeFixedCents / 100 }, usdfcPerUsd: pricing.usdfcPerUsd, testMode: config.network !== "mainnet" });
      }
      if (req.method === "GET" && url.pathname === "/account") return ok(lookup(url));
      if (req.method === "GET" && url.pathname === "/credits") {
        const id = url.searchParams.get("session") ?? "";
        const credit = state.credits[id];
        const record = credit?.identity ? state.users[credit.identity] : undefined;
        return ok(credit ? { status: credit.status, account: credit.account ?? null, usdfc: credit.usdfc, path: credit.path ?? null, hash: credit.hash ?? null, hashes: credit.hashes, error: credit.error ?? null, finality: credit.finality ?? null, sessionKey: credit.sessionKey ?? null, dataSetId: record?.dataSetId ?? null, inclusion: credit.inclusion ?? [], timing: credit.timing ?? null, paidAt: credit.paidAt ?? null } : { status: state.checkouts[id] ? "awaiting-payment" : "unknown" });
      }
      if (req.method === "POST" && url.pathname === "/stripe/webhook") return ok(await onStripeEvent(req.body, req.header("stripe-signature")));
      if (req.method === "POST" && url.pathname.startsWith("/demo_primer/")) {
        if (config.network !== "calibration") throw new HttpError(404, "not found");
        const ip = req.header("cf-connecting-ip") || req.header("x-forwarded-for")?.split(",")[0]?.trim();
        if (!limits.primerIp.take(`primer-ip:${ip || "unknown"}`)) throw new HttpError(429, "rate limited");
        if (url.pathname !== DEMO_PRIMER_CHECKOUT_PATH) throw new HttpError(404, "not found");
        return ok(await primerCheckout(parseJson(req.body)));
      }
      if (req.method === "POST" && url.pathname === "/checkout") {
        const body = parseJson(req.body);
        assertBodyMatchesNetwork(body, config.network, config.chainId);
        const ip = req.header("cf-connecting-ip") || req.header("x-forwarded-for")?.split(",")[0]?.trim();
        if (ip && !limits.checkoutIp.take(`checkout-ip:${ip}`)) throw new HttpError(429, "rate limited");
        return ok(await checkout(await authenticate("checkout", body, limits.checkout), body));
      }
      if (req.method === "POST" && url.pathname === "/dataset") {
        const body = parseJson(req.body);
        assertBodyMatchesNetwork(body, config.network, config.chainId);
        return ok(await ensureDataset(await authenticate("dataset", body, limits.setup), body));
      }
      if (req.method === "POST" && url.pathname === "/execute") {
        const body = parseJson(req.body);
        assertBodyMatchesNetwork(body, config.network, config.chainId);
        const ip = req.header("cf-connecting-ip") || req.header("x-forwarded-for")?.split(",")[0]?.trim();
        return ok(await relayExecute(body, ip));
      }
      if (req.method === "POST" && url.pathname === "/claim-session-key") {
        const body = parseJson(req.body);
        assertBodyMatchesNetwork(body, config.network, config.chainId);
        return ok(await claimPoolSession(await authenticateClaim(body), body));
      }
      return { status: 404, body: { error: "not found" } };
    } catch (error) {
      if (error instanceof GasBudgetError) {
        return { status: 429, body: { error: error.message, limit: error.limit, retryAfter: error.retryAfter }, headers: { "Retry-After": String(error.retryAfter) } };
      }
      const status = error instanceof HttpError ? error.status : 500;
      const retryAfter = error instanceof HttpError && typeof error.extra?.retryAfter === "number" ? Math.max(1, Math.floor(error.extra.retryAfter)) : 60;
      const headers = error instanceof HttpError && error.status === 429 ? { "Retry-After": String(retryAfter) } : undefined;
      console.error(`[sponsor] ${req.method} ${req.url}: ${describeError(error)}`);
      // Internal (non-HTTP) errors can carry RPC URLs or provider detail: log them, answer generically.
      const message = error instanceof HttpError ? error.message : "internal error";
      return { status, body: { error: message, ...(error instanceof HttpError ? error.extra : {}) }, headers };
    }
  }

  // Resume credits interrupted by a restart only if nothing was sent yet (never resend).
  for (const [id, credit] of Object.entries(state.credits)) if (credit.status === "pending" && !credit.hashes?.length) void queueCredit(id);

  return { handle, state, relayer, pub, config, pricing, onStripeEvent, refillPool, sweepDeferred, retryAwaiting, retryFailedCredits, hasRetryableFailedCredits, poolTarget, poolShort, trimPool, reconcileAssigning, checkHandoverFinality, maintainPoolSpares, checkBalanceAlerts, cronTick, status, poolStatus, settled: async () => { await creditQueue; await Promise.all([...executeSettlements]); } };
}

export type SponsorCore = ReturnType<typeof createSponsorCore>;
