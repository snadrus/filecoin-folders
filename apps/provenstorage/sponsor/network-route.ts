/** Host and path routing for the sponsor worker. Durable Object class names stay unchanged. */

export type SponsorRouteNetwork = "calibration" | "mainnet";

const CAL_HOSTS = new Set(["fast-cal.scionbase.ai", "cal.scionbase.ai"]);

/** Pick the network for a request. `/mainnet` on fast.scionbase.ai stays a mainnet alias (live Stripe webhook). */
export function sponsorNetworkForRequest(url: URL): SponsorRouteNetwork {
  const host = url.hostname.toLowerCase();
  if (CAL_HOSTS.has(host)) return "calibration";
  const path = url.pathname;
  if (path === "/mainnet" || path.startsWith("/mainnet/")) return "mainnet";
  return "calibration";
}

/** Strip the /mainnet prefix when the path alias was used, so the core sees the same routes as the root. */
export function sponsorPathForRequest(url: URL): string {
  if (sponsorNetworkForRequest(url) !== "mainnet") return url.pathname;
  if (url.pathname === "/mainnet" || url.pathname.startsWith("/mainnet/")) {
    return url.pathname.slice("/mainnet".length) || "/";
  }
  return url.pathname;
}

/**
 * Env view for one network. The route (Host/path) picks the network; this never reads the request body.
 * Calibration never sees live Stripe keys. Mainnet remaps STRIPE_LIVE_* onto STRIPE_SECRET_KEY / STRIPE_WEBHOOK_SECRET
 * and never retains the test-mode keys or SPONSOR_STRIPE_FAKE.
 */
export function networkEnv(env: Record<string, string | undefined>, network: SponsorRouteNetwork): Record<string, string | undefined> {
  if (network === "calibration") {
    const {
      STRIPE_LIVE_SECRET_KEY: _liveKey,
      STRIPE_LIVE_WEBHOOK_SECRET: _liveWhsec,
      ...rest
    } = env;
    // Calibration-only pool-care tuning (CAL_SPONSOR_POOL_*): test accounts are throwaway, so spares carry a smaller runway
    // and retire sooner. Mainnet never reads these (its branch below ignores the CAL_ prefix).
    const calOverrides = Object.fromEntries(
      Object.entries(env)
        .filter(([key, value]) => /^CAL_SPONSOR_(POOL_(MIN_RUNWAY_DAYS|TOPUP_MONTHS|MAX_AGE_DAYS)|ALERT_MIN_RUNWAY_DAYS)$/.test(key) && value !== undefined && value !== "")
        .map(([key, value]) => [key.slice("CAL_".length), value]),
    );
    return { ...rest, ...calOverrides, SPONSOR_NETWORK: "calibration" };
  }
  return {
    SPONSOR_NETWORK: "mainnet",
    SPONSOR_KEY: env.SPONSOR_KEY_MAINNET,
    SPONSOR_FACTORY: env.SPONSOR_FACTORY_MAINNET,
    SPONSOR_PROVIDER_ID: env.SPONSOR_PROVIDER_ID_MAINNET,
    SPONSOR_POOL_SIZE: env.SPONSOR_POOL_SIZE_MAINNET,
    SPONSOR_POOL_SEED_USDFC: env.SPONSOR_POOL_SEED_USDFC,
    SPONSOR_ALLOWED_ORIGINS: env.SPONSOR_ALLOWED_ORIGINS_MAINNET,
    SPONSOR_SWEEP_ACCOUNTS: env.SPONSOR_SWEEP_ACCOUNTS_MAINNET,
    SPONSOR_FACTORY_LEGACY: env.SPONSOR_FACTORY_LEGACY_MAINNET,
    SPONSOR_BEACON: env.SPONSOR_BEACON_MAINNET,
    SPONSOR_REGISTRY: env.SPONSOR_REGISTRY_MAINNET,
    SPONSOR_RPC: env.SPONSOR_RPC_MAINNET,
    STRIPE_SECRET_KEY: env.STRIPE_LIVE_SECRET_KEY,
    STRIPE_WEBHOOK_SECRET: env.STRIPE_LIVE_WEBHOOK_SECRET,
    ...Object.fromEntries(Object.entries(env).filter(([key]) => /^(RESEND_|SPONSOR_(RESERVE|SETUP_FEE|MIN_|MAX_|STRIPE_FEE|USDFC_PER|LOW_|REFUND_|GAS_|POOL_MIN_|POOL_TOPUP_|POOL_MAX_AGE_|ALERT_))/.test(key))),
  };
}
