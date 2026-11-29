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
