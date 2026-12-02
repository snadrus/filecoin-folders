// The real sponsor backend (apps/provenstorage/sponsor, Node host) running in-process against the devnet.
// Stripe runs in its local fake mode: Checkout sessions are local, and payments arrive as webhooks signed with a
// local test secret (the same HMAC v1 scheme Stripe uses), so the webhook verification path is exercised.
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import type { Hex } from "viem";
import { loadDevnet, settleChain } from "./devnet.js";
import { readState, STATE_DIR } from "./deploy.js";
import type { TestIdentity } from "./identity.js";

export const WEBHOOK_SECRET = "whsec_devnet_local";

export type Sponsor = Awaited<ReturnType<typeof startSponsor>>;

export async function startSponsor(env: Record<string, string> = {}) {
  const dn = loadDevnet();
  const st = readState();
  const relayerMod = await import("../../sponsor/relayer.js");
  relayerMod.useDevnetChain(dn.chain, dn.rpc);
  const { createSponsor, configFromEnv } = await import("../../sponsor/server.js");
  const { stripeSignatureHeader } = await import("../../sponsor/stripe.js");
  const statePath = join(STATE_DIR, `sponsor-state-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.json`);
  const config = configFromEnv({
    SPONSOR_NETWORK: "calibration",
    SPONSOR_FACTORY: st.factory,
    SPONSOR_BEACON: st.beacon,
    SPONSOR_REGISTRY: st.registry,
    SPONSOR_PROVIDER_ID: st.providerId,
    SPONSOR_STATE: statePath,
    SPONSOR_STRIPE_FAKE: "1",
    STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET,
    SPONSOR_POOL_SIZE: "1",
    SPONSOR_ALLOWED_ORIGINS: "http://localhost",
    ...env,
  });
  const sponsor = createSponsor(config, { sponsorKey: st.sponsorKey, rpc: dn.rpc });
  await new Promise<void>((resolve) => sponsor.server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(sponsor.server.address() as AddressInfo).port}`;

  async function call<T = Record<string, unknown>>(path: string, body?: unknown, headers: Record<string, string> = {}): Promise<{ status: number; json: T; headers: Headers }> {
    const response = await fetch(`${base}${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { "content-type": "application/json", ...headers },
      ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body, (_, v) => (typeof v === "bigint" ? v.toString() : v)) }),
    });
    return { status: response.status, json: (await response.json().catch(() => ({}))) as T, headers: response.headers };
  }

  async function signed<T = Record<string, unknown>>(path: string, who: TestIdentity, body: Record<string, unknown>) {
    return call<T>(path, { ...body, auth: await who.auth(dn.chainId, path.slice(1), body) });
  }

  /** POST /checkout (signed) then a signed checkout.session.completed webhook, like a paid Stripe test card. */
  async function buy(who: TestIdentity, usd: number, extra: Record<string, unknown> = {}) {
    const out = await signed<{ id: string; url: string; first: boolean; error?: string }>("/checkout", who, { usd, successUrl: "http://localhost/?checkout=success&session_id={CHECKOUT_SESSION_ID}", cancelUrl: "http://localhost/?checkout=cancel", ...extra });
    if (out.status !== 200) return { checkout: out, webhook: undefined, credit: undefined };
    const id = out.json.id;
    const record = sponsor.state.checkouts[id]!;
    const event = webhookEvent(id, Math.round(usd * 100), { identity: record.identity, first: record.first ? "1" : "0", factory: st.factory });
    const webhook = await deliver(event);
    await sponsor.settled();
    await settleChain();
    return { checkout: out, webhook, credit: sponsor.state.credits[id] };
  }

  function webhookEvent(sessionId: string, cents: number, metadata: Record<string, string>, type = "checkout.session.completed") {
    return JSON.stringify({ id: `evt_${sessionId}_${type}`, type, livemode: false, data: { object: { id: sessionId, payment_status: "paid", status: "complete", currency: "usd", amount_total: cents, metadata } } });
  }

  function deliver(event: string, secret = WEBHOOK_SECRET) {
    return call("/stripe/webhook", event, { "stripe-signature": stripeSignatureHeader(event, secret) });
  }

  async function close() {
    await sponsor.settled().catch(() => undefined);
    await new Promise<void>((resolve) => sponsor.server.close(() => resolve()));
  }

  return { sponsor, base, call, signed, buy, webhookEvent, deliver, close, deploy: st, statePath };
}

export type { Hex };
