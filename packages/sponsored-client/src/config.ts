import {
  CALIBRATION_REGISTRY_V1,
  CALIBRATION_REGISTRY_V1_FROM_BLOCK,
  MAINNET_REGISTRY_V2,
  MAINNET_REGISTRY_V2_FROM_BLOCK,
} from "fil-folders";
import { getAddress, type Address } from "viem";
import { readEnv } from "./env.js";

export type ChainChoice = "calibration" | "mainnet";

export const NETWORK_KEY = "fifolders:network";
export const DEFAULT_VOLUME = "My Drive";
export const CALIBRATION_RPC = "https://api.calibration.node.glif.io/rpc/v1";
export const MAINNET_RPC = "https://api.node.glif.io/rpc/v1";
export const CHAIN_IDS: Record<ChainChoice, number> = { calibration: 314159, mainnet: 314 };
export const PROD_APP_ORIGIN = "https://provenstorage.scionbase.ai";
export const CAL_APP_ORIGIN = "https://cal.scionbase.ai";
export const PROD_SPONSOR_ORIGIN = "https://fast.scionbase.ai";
export const CAL_SPONSOR_ORIGIN = "https://fast-cal.scionbase.ai";

/** Build-time network (`VITE_NETWORK`). Production builds always set this; local/dev may omit it. */
export function configuredNetwork(): ChainChoice | null {
  const raw = readEnv("VITE_NETWORK");
  return raw === "mainnet" || raw === "calibration" ? raw : null;
}

export function defaultAppOrigin(chain: ChainChoice = configuredNetwork() ?? "calibration"): string {
  return chain === "mainnet" ? `${PROD_APP_ORIGIN}/` : `${CAL_APP_ORIGIN}/`;
}

export function readNetworkPreference(): ChainChoice {
  const locked = configuredNetwork();
  if (locked) return locked;
  try {
    const saved = localStorage.getItem(NETWORK_KEY);
    return saved === "mainnet" || saved === "calibration" ? saved : "calibration";
  } catch {
    return "calibration";
  }
}

export function saveNetworkPreference(chain: ChainChoice): void {
  if (configuredNetwork()) return;
  try {
    localStorage.setItem(NETWORK_KEY, chain);
  } catch {
    // The selected network still works for this page when storage is unavailable.
  }
}

export function rpcOf(chain: ChainChoice): string {
  assertActiveNetwork(chain, "RPC");
  return chain === "mainnet" ? MAINNET_RPC : CALIBRATION_RPC;
}

export function chainIdOf(chain: ChainChoice): number {
  return CHAIN_IDS[chain];
}

export function chainOf(chain: ChainChoice): ChainChoice {
  return chain;
}

/** Networks with a sponsor. A baked `VITE_NETWORK` locks this to that one network. */
export function sponsorNetworks(): ChainChoice[] {
  const locked = configuredNetwork();
  if (locked) return readEnv("VITE_SPONSOR_URL") ? [locked] : [];
  const raw = readEnv("VITE_SPONSOR_NETWORKS") || "calibration";
  return raw.split(",").map((value) => value.trim()).filter((value): value is ChainChoice => value === "calibration" || value === "mainnet");
}

export function sponsorUrl(chain: ChainChoice = readNetworkPreference()): string {
  const base = readEnv("VITE_SPONSOR_URL").replace(/\/+$/, "");
  if (!base || !sponsorNetworks().includes(chain)) return "";
  // Mainnet still uses the /mainnet path alias on fast.scionbase.ai so existing Stripe live webhooks keep working.
  // Calibration on its own host (fast-cal.scionbase.ai) has no prefix.
  if (chain === "mainnet") {
    return base.endsWith("/mainnet") ? base : `${base}/mainnet`;
  }
  return base.replace(/\/mainnet$/, "");
}

/** Stripe publishable key for a network: test (pk_test_) on Calibration, live (pk_live_) on mainnet. */
export function stripePublishableKey(chain: ChainChoice): string {
  return chain === "mainnet" ? readEnv("VITE_STRIPE_PUBLISHABLE_KEY_MAINNET") : readEnv("VITE_STRIPE_PUBLISHABLE_KEY");
}

export function isSponsored(chain: ChainChoice = readNetworkPreference()): boolean {
  return sponsorUrl(chain) !== "";
}

/** Shown on the landing Create box (first purchase only). */
export const SPONSORED_FIRST_PURCHASE_NOTE = "Includes a one-time $1.50 account setup.";
/** Shown at top-up / in the account menu after the account already exists. */
export const SPONSORED_DEPOSIT_NOTE = "Pay by card. Credits pay only for storage; no FIL or USDFC needed. Top-ups from $5.";
export const SPONSORED_DATASET_NOTE = "Created once for you and paid from your ProvenStorage credits.";

export interface SponsorPricing {
  minFirstUsd: number;
  minTopUpUsd: number;
  maxUsd: number;
  suggestedUsd?: number;
  minCreditUsd?: number;
  minNetUsd?: number;
  setupFeeUsd: number;
  reserveUsd: number;
  testMode: boolean;
}

/**
 * Fallback limits, mirroring the sponsor's defaults. Andy's $5 floor (t139u) sits above the fee-derived
 * $3.91 / $2.37 minima so a first purchase always tops up the 1 USDFC seed.
 */
export const DEFAULT_SPONSOR_LIMITS = { minFirstUsd: 5, minTopUpUsd: 5, maxUsd: 200, suggestedUsd: 5 } as const;

export function sponsoredCreditUsd(fromSponsor?: number): number {
  return Number(readEnv("VITE_SPONSOR_CREDIT_USD") || fromSponsor || 5) || 5;
}

export function sponsoredPurchaseUsd(
  limits: Pick<SponsorPricing, "minFirstUsd" | "minTopUpUsd" | "maxUsd" | "suggestedUsd">,
  first: boolean,
  requested = sponsoredCreditUsd(limits.suggestedUsd),
): number {
  const min = first ? limits.minFirstUsd : limits.minTopUpUsd;
  const usd = Number.isFinite(requested) ? Math.round(requested * 100) / 100 : min;
  return Math.min(limits.maxUsd, Math.max(min, usd));
}

/** Calibration must use Stripe test mode (pk_test_); mainnet live mode. Empty is allowed (sponsor decides). */
export function stripeModeNote(chain: ChainChoice): string | null {
  const key = stripePublishableKey(chain);
  if (!key) return null;
  if (chain === "calibration" && !key.startsWith("pk_test_")) throw new Error("Calibration needs a Stripe test publishable key (pk_test_…).");
  if (chain === "mainnet" && !key.startsWith("pk_live_")) throw new Error("Mainnet needs a Stripe live publishable key (pk_live_…).");
  return chain === "calibration" ? "Test mode: pay with card 4242 4242 4242 4242, any future date, any CVC." : null;
}

/** FolderRegistry the drive uses: env override, else published v1 Calibration (migrates to v2) / v2 mainnet. */
export function registryConfig(chain: ChainChoice): { address: Address; fromBlock: bigint } {
  assertActiveNetwork(chain, "folder registry");
  let out: { address: Address; fromBlock: bigint };
  if (chain === "mainnet") {
    const address = readEnv("VITE_FOLDER_REGISTRY_MAINNET") || MAINNET_REGISTRY_V2;
    const from = readEnv("VITE_REGISTRY_FROM_BLOCK_MAINNET");
    out = { address: getAddress(address), fromBlock: from ? BigInt(from) : MAINNET_REGISTRY_V2_FROM_BLOCK };
  } else {
    const address = getAddress(readEnv("VITE_FOLDER_REGISTRY") || CALIBRATION_REGISTRY_V1);
    const from = readEnv("VITE_REGISTRY_FROM_BLOCK");
    if (from) out = { address, fromBlock: BigInt(from) };
    else if (address.toLowerCase() === CALIBRATION_REGISTRY_V1.toLowerCase()) {
      out = { address, fromBlock: CALIBRATION_REGISTRY_V1_FROM_BLOCK };
    } else {
      throw new Error("Set VITE_REGISTRY_FROM_BLOCK to the deployment block of VITE_FOLDER_REGISTRY.");
    }
  }
  assertNetworkAddress(chain, out.address, "folder registry");
  return out;
}

export interface SponsorChainConfig {
  network: ChainChoice;
  chainId: number;
  factory: Address;
  legacyFactory: Address | null;
  beacon: Address | null;
  implementation: Address | null;
  registry: Address | null;
  allowlist: { pay: Address; fwss: Address; token: Address };
}

/** Hard-coded fallbacks when /config is unreachable. Updated when a v2 factory is deployed. */
export const FALLBACK_SPONSOR_CONFIG: Record<ChainChoice, Omit<SponsorChainConfig, "network">> = {
  calibration: {
    chainId: 314159,
    factory: "0x228867301f1f0EaF75b5d7af62F3c44e1796A56D",
    legacyFactory: "0xCBb99E41C173B06D15212A135ba9F46AAB19DEE5",
    beacon: "0xbF8D1Ff1c632E953c52Cc4a7CdFD81E17374D9fA",
    implementation: "0x632aF12688d61Ef6ae647587735f2418f7A37529",
    registry: "0x9C06335D7DE588Caa104ee4FC3bb7cd8Aba62443",
    allowlist: {
      pay: "0x09a0fDc2723fAd1A7b8e3e00eE5DF73841df55a0",
      fwss: "0x02925630df557F957f70E112bA06e50965417CA0",
      token: "0xb3042734b608a1B16e9e86B374A3f3e389B4cDf0",
    },
  },
  mainnet: {
    chainId: 314,
    factory: "0xaaA1795A150BA01F7A5894A3D1A95334B695F067",
    legacyFactory: null,
    beacon: null,
    implementation: null,
    registry: "0x0ADf3E4fc709EAC4973Ca5D17FCfEB10eB7b01EB",
    allowlist: {
      pay: "0x23b1e018F08BB982348b15a86ee926eEBf7F4DAa",
      fwss: "0x8408502033C418E1bbC97cE9ac48E5528F371A9f",
      token: "0x80B98d3aa09ffff255c3ba4A241111Ff1262F045",
    },
  },
};

const configCache = new Map<ChainChoice, SponsorChainConfig>();

/** Fetch factory, beacon, registry and payment allowlist from the sponsor; fall back to hard-coded values. */
export async function fetchSponsorConfig(chain: ChainChoice = readNetworkPreference()): Promise<SponsorChainConfig> {
  const cached = configCache.get(chain);
  if (cached) return cached;
  const fallback: SponsorChainConfig = { network: chain, ...FALLBACK_SPONSOR_CONFIG[chain] };
  try {
    const { sponsorCall } = await import("./http.js");
    const remote = await sponsorCall<Partial<SponsorChainConfig>>("/config", undefined, chain);
    if (remote.factory) {
      const next: SponsorChainConfig = {
        network: chain,
        chainId: remote.chainId ?? fallback.chainId,
        factory: remote.factory,
        legacyFactory: remote.legacyFactory ?? fallback.legacyFactory,
        beacon: remote.beacon ?? fallback.beacon,
        implementation: remote.implementation ?? fallback.implementation,
        registry: remote.registry ?? fallback.registry,
        allowlist: { ...fallback.allowlist, ...remote.allowlist },
      };
      assertSponsorConfig(next, chain);
      configCache.set(chain, next);
      return next;
    }
  } catch {
    // Sponsor unreachable or old Worker without /config: use the compiled fallback.
  }
  assertSponsorConfig(fallback, chain);
  configCache.set(chain, fallback);
  return fallback;
}

/** Refuse work for a network this build is not compiled for. */
export function assertActiveNetwork(chain: ChainChoice, label = "network"): void {
  const locked = configuredNetwork();
  if (locked && locked !== chain) throw new Error(`${label} ${chain} does not match this build (${locked})`);
}

function foreignAddresses(chain: ChainChoice): Set<string> {
  const other: ChainChoice = chain === "mainnet" ? "calibration" : "mainnet";
  const fallback = FALLBACK_SPONSOR_CONFIG[other];
  const published = other === "mainnet" ? [MAINNET_REGISTRY_V2] : [CALIBRATION_REGISTRY_V1];
  return new Set(
    [fallback.factory, fallback.legacyFactory, fallback.beacon, fallback.implementation, fallback.registry, fallback.allowlist.pay, fallback.allowlist.fwss, fallback.allowlist.token, ...published]
      .filter((value): value is Address => Boolean(value))
      .map((value) => value.toLowerCase()),
  );
}

/** Dataset, provider and contract addresses must belong to this build's network, never the other one. */
export function assertNetworkAddress(chain: ChainChoice, address: string | undefined | null, label = "address"): void {
  assertActiveNetwork(chain, label);
  if (!address) return;
  let normalized: string;
  try {
    normalized = getAddress(address).toLowerCase();
  } catch {
    throw new Error(`${label} is not an address`);
  }
  if (foreignAddresses(chain).has(normalized)) throw new Error(`${label} ${address} belongs to the other Filecoin network`);
}

export function assertSponsorConfig(config: SponsorChainConfig, chain: ChainChoice = config.network): void {
  assertActiveNetwork(chain, "sponsor config");
  if (config.network !== chain) throw new Error(`sponsor config network ${config.network} does not match ${chain}`);
  if (config.chainId !== CHAIN_IDS[chain]) throw new Error(`sponsor config chainId ${config.chainId} does not match ${CHAIN_IDS[chain]}`);
  assertNetworkAddress(chain, config.factory, "factory");
  assertNetworkAddress(chain, config.legacyFactory, "legacyFactory");
  assertNetworkAddress(chain, config.beacon, "beacon");
  assertNetworkAddress(chain, config.implementation, "implementation");
  assertNetworkAddress(chain, config.registry, "registry");
  assertNetworkAddress(chain, config.allowlist.pay, "payments");
  assertNetworkAddress(chain, config.allowlist.fwss, "FWSS");
  assertNetworkAddress(chain, config.allowlist.token, "USDFC");
}
