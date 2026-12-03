// Stripe without the SDK: Checkout Session creation over REST and webhook signature checks
// (https://docs.stripe.com/webhooks#verify-manually: HMAC-SHA256 of `${t}.${payload}`, header `t=…,v1=…`).
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { stripeFeeModelCents } from "./pricing.js";

export type Network = "calibration" | "mainnet";

/** True when this network must run Stripe in live mode (mainnet); Calibration is test-only. */
export function stripeLiveExpected(network: Network): boolean {
  return network === "mainnet";
}

/** Calibration takes test keys only; mainnet takes live keys only. */
export function assertStripeMode(secretKey: string, network: Network): void {
  const live = secretKey.startsWith("sk_live_") || secretKey.startsWith("rk_live_");
  const test = secretKey.startsWith("sk_test_") || secretKey.startsWith("rk_test_");
  if (network === "calibration" && !test) throw new Error("Calibration needs a Stripe test key (sk_test_…)");
  if (network === "mainnet" && !live) throw new Error("Mainnet needs a Stripe live key (sk_live_…)");
}

/** Webhook secrets are `whsec_…` (never a sk_/rk_ key). Mode binding is the route: this secret is the only one used. */
export function assertWebhookSecret(webhookSecret: string | undefined, network: Network): void {
  if (!webhookSecret) {
    if (network === "mainnet") throw new Error("Mainnet needs STRIPE_WEBHOOK_SECRET (live whsec_…)");
    return;
  }
  if (!webhookSecret.startsWith("whsec_")) throw new Error(`${network} Stripe webhook secret must be a whsec_… (not a sk_/rk_ key)`);
}

/** Startup: secret key mode and webhook secret format must match the network. */
export function assertStripeSecrets(secretKey: string | undefined, webhookSecret: string | undefined, network: Network): void {
  if (secretKey) assertStripeMode(secretKey, network);
  assertWebhookSecret(webhookSecret, network);
}

/** event.livemode (and a session/payment object's own livemode) must match the route's network. */
export function assertLivemode(livemode: boolean, network: Network, label = "livemode"): void {
  if (Boolean(livemode) !== stripeLiveExpected(network)) {
    throw new Error(`${label} ${livemode} on ${network}`);
  }
}

/**
 * Checkout / PaymentIntent ids carry the mode (`cs_test_…` / `cs_live_…`). Prefer an explicit `livemode`
 * flag; otherwise infer from the id prefix. Refuse if neither matches the network.
 */
export function assertStripeObjectMode(object: { id?: unknown; livemode?: unknown }, network: Network, label = "Stripe object"): void {
  const id = typeof object.id === "string" ? object.id : "";
  if (typeof object.livemode === "boolean") {
    assertLivemode(object.livemode, network, label);
    if (id.startsWith("cs_test_") || id.startsWith("pi_test_") || id.startsWith("cs_test_local_")) {
      if (stripeLiveExpected(network)) throw new Error(`${label} test id ${id.slice(0, 8)}… on ${network}`);
    }
    if (id.startsWith("cs_live_") || id.startsWith("pi_live_")) {
      if (!stripeLiveExpected(network)) throw new Error(`${label} live id ${id.slice(0, 8)}… on ${network}`);
    }
    return;
  }
  if (id.startsWith("cs_test_") || id.startsWith("pi_test_") || id.startsWith("cs_test_local_")) {
    if (stripeLiveExpected(network)) throw new Error(`${label} test id on ${network}`);
    return;
  }
  if (id.startsWith("cs_live_") || id.startsWith("pi_live_")) {
    if (!stripeLiveExpected(network)) throw new Error(`${label} live id on ${network}`);
    return;
  }
  throw new Error(`${label} missing livemode on ${network}`);
}

export function stripeSignatureHeader(payload: string, secret: string, timestamp = Math.floor(Date.now() / 1000)): string {
  const v1 = createHmac("sha256", secret).update(`${timestamp}.${payload}`).digest("hex");
  return `t=${timestamp},v1=${v1}`;
}

/** Throws unless `header` carries a v1 signature of `payload` under `secret` within `toleranceSec`. */
export function verifyStripeSignature(payload: string, header: string | undefined, secret: string, toleranceSec = 300, nowSec = Math.floor(Date.now() / 1000)): void {
  if (!header) throw new Error("missing Stripe-Signature");
  const parts = header.split(",").map((part) => part.trim().split("=") as [string, string]);
  const t = Number(parts.find(([key]) => key === "t")?.[1]);
  const signatures = parts.filter(([key]) => key === "v1").map(([, value]) => value);
  if (!Number.isFinite(t) || !signatures.length) throw new Error("malformed Stripe-Signature");
  if (Math.abs(nowSec - t) > toleranceSec) throw new Error("Stripe-Signature timestamp outside tolerance");
  const expected = Buffer.from(createHmac("sha256", secret).update(`${t}.${payload}`).digest("hex"));
  const ok = signatures.some((sig) => {
    const got = Buffer.from(sig);
    return got.length === expected.length && timingSafeEqual(got, expected);
  });
  if (!ok) throw new Error("Stripe signature mismatch");
}

export interface CheckoutInput {
  /** Shown as separate lines on the Stripe page (e.g. credits + one-time account setup). */
  lineItems: { name: string; cents: number }[];
  successUrl: string;
  cancelUrl: string;
  metadata: Record<string, string>;
  clientReferenceId: string;
  /**
   * Embedded Checkout (ui_mode=embedded, redirect_on_completion=if_required): the payment form mounts inside the app page,
   * so the page never unloads and in-memory keys survive. The app's onComplete takes the place of success_url.
   */
  embedded?: boolean;
}

export interface CheckoutSession {
  id: string;
  /** Hosted page URL ("" for an embedded session). */
  url: string;
  livemode: boolean;
  /** Embedded sessions only: handed to Stripe.js createEmbeddedCheckoutPage in the buyer's page. */
  clientSecret?: string;
  /** Why Stripe refused an embedded session (the hosted page was returned instead). Diagnostics only. */
  embeddedError?: string;
}

function form(input: Record<string, string | number>): string {
  return Object.entries(input)
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`)
    .join("&");
}

/** POST /v1/checkout/sessions (one-time payment for storage credits). */
export async function createCheckoutSession(secretKey: string, input: CheckoutInput, fetchImpl: typeof fetch = fetch): Promise<CheckoutSession> {
  if (!input.embedded) return createCheckoutSessionAs(secretKey, input, fetchImpl);
  // API 2026-03-25.dahlia renamed ui_mode "embedded" to "embedded_page"; the account's default version decides
  // which one Stripe accepts. Try the current name, then the legacy one.
  try {
    return await createCheckoutSessionAs(secretKey, input, fetchImpl, "embedded_page");
  } catch (error) {
    if (!/ui_mode/i.test(error instanceof Error ? error.message : String(error))) throw error;
    return createCheckoutSessionAs(secretKey, input, fetchImpl, "embedded");
  }
}

async function createCheckoutSessionAs(secretKey: string, input: CheckoutInput, fetchImpl: typeof fetch, uiMode?: "embedded_page" | "embedded"): Promise<CheckoutSession> {
  const body: Record<string, string | number> = {
    mode: "payment",
    // Embedded: card/Link finish in the page (onComplete); a payment method that must redirect returns to the
    // same success URL the hosted page uses, which the app already handles.
    ...(input.embedded && uiMode
      ? { ui_mode: uiMode, redirect_on_completion: "if_required", return_url: input.successUrl }
      : { success_url: input.successUrl, cancel_url: input.cancelUrl }),
    client_reference_id: input.clientReferenceId,
    // Omit payment_method_types so Checkout uses the Dashboard payment method configuration
    // (card, Link, Apple Pay, Google Pay). Instant methods still settle at checkout.session.completed.
    // Collect a phone number so Stripe Link can offer SMS approval on mobile.
    "phone_number_collection[enabled]": "true",
  };
  input.lineItems.forEach((item, i) => {
    body[`line_items[${i}][quantity]`] = 1;
    body[`line_items[${i}][price_data][currency]`] = "usd";
    body[`line_items[${i}][price_data][unit_amount]`] = item.cents;
    body[`line_items[${i}][price_data][product_data][name]`] = item.name;
  });
  for (const [key, value] of Object.entries(input.metadata)) {
    body[`metadata[${key}]`] = value;
    body[`payment_intent_data[metadata][${key}]`] = value;
  }
  const response = await fetchImpl("https://api.stripe.com/v1/checkout/sessions", {
    method: "POST",
    headers: { authorization: `Bearer ${secretKey}`, "content-type": "application/x-www-form-urlencoded" },
    body: form(body),
  });
  const json = (await response.json()) as { id?: string; url?: string | null; client_secret?: string | null; livemode?: boolean; error?: { message?: string } };
  if (!response.ok || !json.id || (input.embedded ? !json.client_secret : !json.url)) throw new Error(`Stripe: ${json.error?.message ?? response.status}`);
  const session: CheckoutSession = { id: json.id, url: json.url ?? "", livemode: Boolean(json.livemode), ...(input.embedded && json.client_secret ? { clientSecret: json.client_secret } : {}) };
  // Infer test vs live from the id when Stripe omits livemode (tests / older mocks).
  if (typeof json.livemode !== "boolean") {
    if (json.id.startsWith("cs_live_")) session.livemode = true;
    else if (json.id.startsWith("cs_test_")) session.livemode = false;
  }
  return session;
}

/** Local stand-in when no Stripe key is configured (Calibration only): no card page, the webhook is simulated. */
export function fakeCheckoutSession(input: CheckoutInput): CheckoutSession {
  const id = `cs_test_local_${randomBytes(12).toString("hex")}`;
  const url = new URL(input.successUrl);
  url.searchParams.set("session_id", id);
  return { id, url: url.toString(), livemode: false };
}

/** Stripe's standard US card pricing (2.9% + 30¢); only for the local fake, where there is no balance transaction. */
export function estimateStripeFeeCents(cents: number, model?: { stripeFeeBps: number; stripeFeeFixedCents: number }): number {
  return stripeFeeModelCents(cents, model);
}

/**
 * Stripe's actual fee for a paid Checkout Session, from its charge's balance transaction (in cents, USD balance).
 * The balance transaction can lag the webhook slightly, so retry a few times.
 */
export async function stripeFeeCents(secretKey: string, sessionId: string, fetchImpl: typeof fetch = fetch, opts: { attempts?: number; delayMs?: number } = {}): Promise<number> {
  const url = `https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(sessionId)}?expand[]=payment_intent.latest_charge.balance_transaction`;
  for (let attempt = 1; ; attempt += 1) {
    const response = await fetchImpl(url, { headers: { authorization: `Bearer ${secretKey}` } });
    const json = (await response.json()) as { payment_intent?: { latest_charge?: { balance_transaction?: { fee?: number; currency?: string } | string | null } }; error?: { message?: string } };
    if (!response.ok) throw new Error(`Stripe: ${json.error?.message ?? response.status}`);
    const bt = json.payment_intent?.latest_charge?.balance_transaction;
    if (bt && typeof bt === "object" && typeof bt.fee === "number") {
      if (bt.currency && bt.currency !== "usd") throw new Error(`Stripe balance currency ${bt.currency} (expected usd)`);
      return bt.fee;
    }
    if (attempt >= (opts.attempts ?? 6)) throw new Error("Stripe balance transaction not available yet");
    await new Promise((resolve) => setTimeout(resolve, opts.delayMs ?? 5_000));
  }
}

/** Full refund of a Checkout payment (idempotent per session via Idempotency-Key). */
export async function refundPayment(secretKey: string, paymentIntent: string, meta: { session: string; reason: string }, fetchImpl: typeof fetch = fetch): Promise<{ id: string; status: string }> {
  const body = new URLSearchParams({ payment_intent: paymentIntent, reason: "requested_by_customer", "metadata[session]": meta.session, "metadata[note]": meta.reason.slice(0, 450) });
  const response = await fetchImpl("https://api.stripe.com/v1/refunds", {
    method: "POST",
    headers: { authorization: `Bearer ${secretKey}`, "content-type": "application/x-www-form-urlencoded", "idempotency-key": `refund-${meta.session}` },
    body,
  });
  const json = (await response.json()) as { id?: string; status?: string; error?: { message?: string; code?: string } };
  if (!response.ok || !json.id) throw new Error(`Stripe refund: ${json.error?.message ?? response.status}`);
  return { id: json.id, status: json.status ?? "unknown" };
}

/** Cents already refunded on a PaymentIntent's charge (0 when none, or when it has no charge yet). */
export async function paymentRefundedCents(secretKey: string, paymentIntent: string, fetchImpl: typeof fetch = fetch): Promise<number> {
  const url = `https://api.stripe.com/v1/payment_intents/${encodeURIComponent(paymentIntent)}?expand[]=latest_charge`;
  const response = await fetchImpl(url, { headers: { authorization: `Bearer ${secretKey}` } });
  const json = (await response.json()) as { latest_charge?: { amount_refunded?: number } | string | null; error?: { message?: string } };
  if (!response.ok) throw new Error(`Stripe: ${json.error?.message ?? response.status}`);
  const charge = json.latest_charge;
  return charge && typeof charge === "object" && typeof charge.amount_refunded === "number" ? charge.amount_refunded : 0;
}

/** Map a PaymentIntent to its Checkout Session id (webhook may arrive as payment_intent.succeeded first). */
export async function checkoutSessionIdForPaymentIntent(
  secretKey: string,
  paymentIntent: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string | undefined> {
  const url = `https://api.stripe.com/v1/checkout/sessions?payment_intent=${encodeURIComponent(paymentIntent)}&limit=1`;
  const response = await fetchImpl(url, { headers: { authorization: `Bearer ${secretKey}` } });
  const json = (await response.json()) as { data?: { id?: string }[]; error?: { message?: string } };
  if (!response.ok) throw new Error(`Stripe: ${json.error?.message ?? response.status}`);
  const id = json.data?.[0]?.id;
  return id || undefined;
}

export async function retrieveCheckoutSession(
  secretKey: string,
  sessionId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<Record<string, unknown>> {
  const url = `https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(sessionId)}`;
  const response = await fetchImpl(url, { headers: { authorization: `Bearer ${secretKey}` } });
  const json = (await response.json()) as Record<string, unknown> & { error?: { message?: string } };
  if (!response.ok) throw new Error(`Stripe: ${json.error?.message ?? response.status}`);
  return json;
}
