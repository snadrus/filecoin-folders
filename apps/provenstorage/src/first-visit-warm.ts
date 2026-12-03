/**
 * First-visit prewarm. A visitor with no saved passkey is about to press Create: while they read the landing card, load
 * Stripe.js and fetch the sponsor's pricing (which also opens the sponsor connection), so the passkey prompts and the
 * checkout request after the click find both ready. Nothing here sits between a payment and the drive opening.
 */
import { sponsorPricing, type ChainChoice, type SponsorPricing } from "@provenstorage/sponsored-client";
import { preloadEmbeddedCheckout } from "./embedded-checkout.js";

const PRICING_TTL_MS = 5 * 60_000;
let cached: { chain: ChainChoice; at: number; promise: Promise<SponsorPricing> } | null = null;

/** Pricing from the landing prefetch when it is fresh, else a new request. A failed request is never kept. */
export function warmPricing(chain: ChainChoice): Promise<SponsorPricing> {
  const now = Date.now();
  if (cached && cached.chain === chain && now - cached.at < PRICING_TTL_MS) return cached.promise;
  const promise = sponsorPricing(chain);
  const entry = { chain, at: now, promise };
  cached = entry;
  promise.catch(() => {
    if (cached === entry) cached = null;
  });
  return promise;
}

export function warmFirstVisit(chain: ChainChoice): void {
  try {
    preloadEmbeddedCheckout(chain);
    void warmPricing(chain).catch(() => undefined);
  } catch {
    /* a warm-up must never break the landing */
  }
}
