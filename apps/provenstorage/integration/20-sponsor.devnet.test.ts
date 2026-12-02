// The sponsor backend (Node host, real code) against the devnet: Stripe purchase → USDFC credit, warm pool handover,
// private/public dataset creation limits, relay rules and gas caps. Stripe runs in local fake mode with signed webhooks.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { encodeFunctionData, getAddress, parseUnits, type Address, type Hex } from "viem";
import { CreateDataSetPermission } from "@filoz/synapse-core/session-key";
import { devnetAvailable, freshKey, loadDevnet, payAbi, payFunds, settleChain } from "./lib/devnet.js";
import { readState } from "./lib/deploy.js";
import { accountAbi, addSessionKeyData, createAccount, skrAbi } from "./lib/account.js";
import { eoaIdentity, passkeyIdentity, sessionIdentity } from "./lib/identity.js";
import { startSponsor, type Sponsor } from "./lib/sponsor.js";
import { mined, relay } from "./lib/relay.js";
import { creditFor, DEFAULT_PRICING } from "../sponsor/pricing.js";
import { estimateStripeFeeCents } from "../sponsor/stripe.js";

const run = devnetAvailable();
const hex32 = () => Array.from({ length: 32 }, () => "0123456789abcdef"[Math.floor(Math.random() * 16)]).join("");
const privateMeta = () => ({ read: "restricted", "foc/enc": "1", "foc/gkid": `0x${hex32()}`, "foc/kc": `v2.${hex32()}` });

describe.skipIf(!run)("sponsor on devnet", () => {
  let sp: Sponsor;
  let dn: ReturnType<typeof loadDevnet>;
  const buyer = passkeyIdentity();
  let account: Address;
  let session: ReturnType<typeof sessionIdentity>;
  let firstSessionId = "";

  beforeAll(async () => {
    dn = loadDevnet();
    sp = await startSponsor();
  });
  afterAll(async () => sp?.close());

  // Andy 2026-11-27/28 (t123u) / af8b9f7: every spare carries ONE private dataset (placeholder gkid/kc) funded with 1 USDFC.
  it("R-POOL-01 R-POOL-02: every ready spare is ownerless with exactly one private (read=restricted) dataset and 1 USDFC in Filecoin Pay", async () => {
    await sp.sponsor.refillPool();
    const ready = Object.values(sp.sponsor.state.pool).filter((e) => e.status === "ready");
    expect(ready.length).toBeGreaterThan(0);
    const fwssView = (dn.chain.contracts as unknown as { fwssView: { address: Address; abi: unknown } }).fwssView;
    for (const spare of ready) {
      expect(await dn.pub.readContract({ address: spare.account, abi: accountAbi, functionName: "unassigned" })).toBe(true);
      expect(await payFunds(spare.account)).toBe(parseUnits("1", 18));
      expect(spare.privateDataset).toBe(true);
      const ids = (await dn.pub.readContract({ address: fwssView.address, abi: fwssView.abi as never, functionName: "getClientDataSets", args: [spare.account] })) as readonly unknown[];
      expect(ids).toHaveLength(1);
      expect(spare.dataSetId).toBeTruthy();
      const [keys, values] = (await dn.pub.readContract({ address: fwssView.address, abi: fwssView.abi as never, functionName: "getAllDataSetMetadata", args: [BigInt(spare.dataSetId!)] })) as [string[], string[]];
      const meta = Object.fromEntries(keys.map((k, i) => [k, values[i]]));
      expect(meta).toMatchObject({ read: "restricted", "foc/enc": "1" });
      expect(meta["foc/gkid"]).toBeUndefined();
      expect(meta["foc/kc"]).toBeUndefined();
    }
  });

  it("R-SEC-11: webhooks need a valid Stripe signature, test mode off mainnet, and USD", async () => {
    const event = sp.webhookEvent("cs_test_local_forged", 1000, { identity: "x", first: "1", factory: sp.deploy.factory });
    expect((await sp.deliver(event, "whsec_wrong")).status).toBe(400);
    expect((await sp.call("/stripe/webhook", event, { "stripe-signature": "t=1,v1=00" })).status).toBe(400);
    const live = JSON.stringify({ ...JSON.parse(event), livemode: true });
    expect((await sp.deliver(live)).status).toBe(400);
    expect(Object.keys(sp.sponsor.state.credits)).toHaveLength(0);
  });

  it("R-PAY-02: a first purchase below the $5 minimum or above $200 is refused before checkout", async () => {
    const who = passkeyIdentity();
    for (const usd of [3.9, 4.99, 200.01]) {
      const out = await sp.signed("/checkout", who, { usd, successUrl: "http://localhost/", cancelUrl: "http://localhost/" });
      expect(out.status).toBe(400);
    }
  });

  it("R-PAY-01 R-PAY-02 R-POOL-01 R-ACC-01 R-UX-10: a passkey buyer pays $10 by card; /credits is instantly done with the spare and its dataset, then assign + top-up land in the background", async () => {
    const spare = Object.values(sp.sponsor.state.pool).find((e) => e.status === "ready")!;
    const pendingSession = sessionIdentity(spare.account);
    const sentBefore = sp.sponsor.relayer.sent!.length;
    const checkout = await sp.signed<{ id: string; url: string; first: boolean }>("/checkout", buyer, {
      usd: 10,
      successUrl: "http://localhost/?checkout=success&session_id={CHECKOUT_SESSION_ID}",
      cancelUrl: "http://localhost/?checkout=cancel",
      sessionKey: pendingSession.address,
      sessionExpiry: String(Math.floor(Date.now() / 1000) + 7 * 86_400),
    });
    expect(checkout.status).toBe(200);
    expect(checkout.json.first).toBe(true);
    firstSessionId = checkout.json.id;
    const record = sp.sponsor.state.checkouts[firstSessionId]!;
    const webhook = await sp.deliver(sp.webhookEvent(firstSessionId, 1000, { identity: record.identity, first: "1", factory: sp.deploy.factory }));
    expect(webhook.status).toBe(200);
    // Instant (before the assign tx is required to have landed): the drive can open.
    const instant = await sp.call<{ status: string; account?: string; dataSetId?: string; path?: string; finality?: string }>(`/credits?session=${firstSessionId}`);
    expect(instant.json).toMatchObject({ status: "done", path: "pool", account: spare.account, dataSetId: spare.dataSetId });
    expect(["sent", "included", "finalized"]).toContain(instant.json.finality);
    account = getAddress(instant.json.account!);
    expect(await dn.pub.readContract({ address: account, abi: accountAbi, functionName: "sessionSigners", args: [pendingSession.address] })).toBe(0n);

    await sp.sponsor.settled();
    await settleChain();
    const credit = sp.sponsor.state.credits[firstSessionId]!;
    expect(credit).toMatchObject({ status: "done", path: "pool", account });
    expect(sp.sponsor.relayer.sent!.slice(sentBefore).filter((s) => s.label.startsWith("assign"))).toHaveLength(1);
    const quote = creditFor(DEFAULT_PRICING, { chargeCents: 1000, feeCents: estimateStripeFeeCents(1000), first: true });
    expect(quote.setupCents).toBe(150);
    expect(quote.reserveCents).toBe(100);
    expect(BigInt(credit.usdfc)).toBe(quote.creditUsdfc);
    expect(BigInt(credit.depositUsdfc ?? "0")).toBe(quote.creditUsdfc - parseUnits("1", 18)); // top-up = credit minus the 1 USDFC seed
    expect(await payFunds(account)).toBe(quote.creditUsdfc);
    expect(((await dn.pub.readContract({ address: account, abi: accountAbi, functionName: "passkeyX" })) as Hex).toLowerCase()).toBe(buyer.x.toLowerCase());
    expect(await dn.pub.readContract({ address: account, abi: accountAbi, functionName: "unassigned" })).toBe(false);
  });

  it("R-POOL-05: the buyer gets the spare's private dataset at handover (no new dataset after payment)", async () => {
    const record = Object.values(sp.sponsor.state.users).find((u) => u.account && getAddress(u.account) === account)!;
    expect(record.dataSetId).toBeTruthy();
    expect(record.privateDataSets).toHaveLength(1);
    expect(record.privateDataSets![0]!.dataSetId).toBe(record.dataSetId);
    const status = await sp.call<{ status: string; account?: string; dataSetId?: string }>(`/credits?session=${firstSessionId}`);
    expect(status.json.status).toBe("done");
    expect(String(status.json.dataSetId)).toBe(String(record.dataSetId));
  });

  it("R-UX-10: /credits stays done with account and dataSetId; assign finality is reported separately as background progress", async () => {
    const status = await sp.call<{ status: string; account?: string; dataSetId?: string; finality?: string }>(`/credits?session=${firstSessionId}`);
    expect(status.json.status).toBe("done");
    expect(status.json.account).toBeTruthy();
    expect(status.json.dataSetId).toBeTruthy();
    expect(["sent", "included", "finalized"]).toContain(status.json.finality);
  });

  it("R-PAY-03: a replayed payment webhook does not credit twice", async () => {
    const before = await payFunds(account);
    const record = sp.sponsor.state.checkouts[firstSessionId]!;
    const again = await sp.deliver(sp.webhookEvent(firstSessionId, 1000, { identity: record.identity, first: "1", factory: sp.deploy.factory }));
    expect(again.status).toBe(200);
    expect(again.json).toMatchObject({ duplicate: true });
    await sp.sponsor.settled();
    expect(await payFunds(account)).toBe(before);
  });

  it("R-ACC-04 R-SEC-07: the passkey signs one Execute(addSessionKey); the sponsor relays it; the session key never holds FIL", async () => {
    session = sessionIdentity(account);
    const out = await relay(sp, account, buyer, { target: account, data: addSessionKeyData(session.address, BigInt(Math.floor(Date.now() / 1000) + 7 * 86_400)) });
    expect(out.status, JSON.stringify(out.json)).toBe(200);
    expect((await mined(out.json.hash!)).status).toBe("success");
    expect(await dn.pub.readContract({ address: account, abi: accountAbi, functionName: "sessionSigners", args: [session.address] })).toBeGreaterThan(0n);
    expect(await dn.pub.getBalance({ address: session.address })).toBe(0n);
    expect(await dn.pub.getTransactionCount({ address: session.address })).toBe(0);
  });

  // GEL-11 (Andy t125u, A 2026-11-28): a fresh browser/device signs in with its passkey; the sponsor accepts the new session
  // key off-chain at once and registers it on chain in the background, so the drive opens without the ~70s chain wait.
  it("R-SESSION-01: a new passkey-signed session key is accepted off-chain at once (POST /dataset authenticates) and lands on chain in the background", async () => {
    const fresh = sessionIdentity(account);
    const started = Date.now();
    const out = await relay(sp, account, buyer, { target: account, data: addSessionKeyData(fresh.address, BigInt(Math.floor(Date.now() / 1000) + 7 * 86_400)) });
    expect(out.status, JSON.stringify(out.json)).toBe(200);
    const elapsedMs = Date.now() - started;
    expect(out.json.hash).toMatch(/^0x[0-9a-f]{64}$/);
    const record = Object.values(sp.sponsor.state.users).find((u) => u.account && getAddress(u.account) === account);
    expect(record?.grantedSessions?.[fresh.address.toLowerCase()]).toMatchObject({ hash: out.json.hash });
    // Accepted by the sponsor before (or without waiting for) the chain: bad metadata is a 400, never a 401/403.
    const accepted = await sp.signed("/dataset", fresh, { metadata: { source: "attacker" } });
    expect(accepted.status, JSON.stringify(accepted.json)).toBe(400);
    expect((await mined(out.json.hash!)).status).toBe("success");
    expect(await dn.pub.readContract({ address: account, abi: accountAbi, functionName: "sessionSigners", args: [fresh.address] })).toBeGreaterThan(0n);
    // The server settles the grant in the background.
    for (let i = 0; i < 40 && record?.grantedSessions?.[fresh.address.toLowerCase()]?.status !== "landed"; i++) await new Promise((r) => setTimeout(r, 500));
    expect(record?.grantedSessions?.[fresh.address.toLowerCase()]?.status).toBe("landed");
    console.log(`[R-SESSION-01] /execute(addSessionKey) answered in ${elapsedMs}ms (before chain confirmation)`);
    // The key is scoped like any session key: it can never move USDFC through the sponsor.
    expect(await dn.pub.getBalance({ address: fresh.address })).toBe(0n);
  });

  it("R-DS-04: POST /dataset refuses any metadata other than read=restricted and foc/enc=1 (legacy gkid/kc accepted, not written)", async () => {
    const bad: Record<string, string>[] = [
      { ...privateMeta(), extra: "1" },
      { ...privateMeta(), read: "public" },
      { ...privateMeta(), "foc/enc": "0" },
      { read: "restricted" },
      { ...privateMeta(), "foc/gkid": "0xNOTHEX" },
      { ...privateMeta(), withCDN: "true" },
      { source: "attacker" },
    ];
    for (const metadata of bad) {
      const out = await sp.signed("/dataset", session, { metadata });
      expect(out.status, JSON.stringify(metadata)).toBe(400);
    }
  });

  const privateIds: string[] = [];
  it("R-DS-01 R-DS-04 R-DS-06: a private (read=restricted) dataset is opened for the caller's own account at the approved provider", async () => {
    const preMade = Object.values(sp.sponsor.state.users).find((u) => u.account && getAddress(u.account) === account)?.dataSetId;
    if (preMade) privateIds.push(preMade); // the spare's private dataset counts toward the cap of 3
    const meta = privateMeta();
    const out = await sp.signed<{ dataSetId: string; providerId: string }>("/dataset", session, { metadata: { ...meta, app: "provenstorage", volume: "My Folders" } });
    expect(out.status, JSON.stringify(out.json)).toBe(200);
    expect(out.json.providerId).toBe(sp.deploy.providerId);
    expect(privateIds).not.toContain(out.json.dataSetId);
    privateIds.push(out.json.dataSetId);
    const fwssView = (dn.chain.contracts as unknown as { fwssView: { address: Address; abi: unknown } }).fwssView;
    const [keys, values] = (await dn.pub.readContract({ address: fwssView.address, abi: fwssView.abi as never, functionName: "getAllDataSetMetadata", args: [BigInt(out.json.dataSetId)] })) as [string[], string[]];
    const onChain = Object.fromEntries(keys.map((k, i) => [k, values[i]]));
    // R-DS-04: legacy gkid/kc on the request are accepted but not written; new datasets store only read + foc/enc.
    expect(onChain).toMatchObject({ read: "restricted", "foc/enc": "1" });
    expect(onChain["foc/gkid"]).toBeUndefined();
    expect(onChain["foc/kc"]).toBeUndefined();
    const info = (await dn.pub.readContract({ address: fwssView.address, abi: fwssView.abi as never, functionName: "getDataSet", args: [BigInt(out.json.dataSetId)] })) as { payer: Address };
    expect(getAddress(info.payer)).toBe(account);
  });

  it("R-DS-05: at most 3 private datasets per account; the 4th is refused", async () => {
    while (privateIds.length < 3) {
      const out = await sp.signed<{ dataSetId: string }>("/dataset", session, { metadata: privateMeta() });
      expect(out.status, JSON.stringify(out.json)).toBe(200);
      privateIds.push(out.json.dataSetId);
    }
    const fourth = await sp.signed("/dataset", session, { metadata: privateMeta() });
    expect(fourth.status).toBe(429);
    expect(new Set(privateIds).size).toBe(3);
  });

  it("R-DS-03: a public dataset can still be created after private ones", async () => {
    const out = await sp.signed<{ dataSetId: string }>("/dataset", session, { metadata: { app: "provenstorage" } });
    expect(out.status, JSON.stringify(out.json)).toBe(200);
    expect(privateIds).not.toContain(out.json.dataSetId);
    const fwssView = (dn.chain.contracts as unknown as { fwssView: { address: Address; abi: unknown } }).fwssView;
    const [keys] = (await dn.pub.readContract({ address: fwssView.address, abi: fwssView.abi as never, functionName: "getAllDataSetMetadata", args: [BigInt(out.json.dataSetId)] })) as [string[], string[]];
    expect(keys).not.toContain("read");
  });

  it("R-SPN-05 R-SEC-01 R-SEC-04: the relay refuses SessionKeyRegistry targets and fund-moving calls before spending gas", async () => {
    const sent = sp.sponsor.relayer.sent!.length;
    const login = encodeFunctionData({ abi: skrAbi, functionName: "login", args: [session.address, 9_999_999_999n, [CreateDataSetPermission], "x"] });
    expect((await relay(sp, account, session, { target: dn.contracts.skr, data: login })).status).toBe(403);
    expect((await relay(sp, account, buyer, { target: dn.contracts.skr, data: login })).status).toBe(403);
    const withdraw = encodeFunctionData({ abi: payAbi, functionName: "withdraw", args: [dn.contracts.usdfc, 1n] });
    expect([403, 422]).toContain((await relay(sp, account, buyer, { target: dn.contracts.pay, data: withdraw })).status);
    expect([403, 422]).toContain((await relay(sp, account, session, { target: dn.contracts.pay, data: withdraw })).status);
    expect(sp.sponsor.relayer.sent!.length).toBe(sent);
  });

  it("R-SPN-01: an account someone created straight from the factory (no purchase) gets no sponsored gas", async () => {
    const attacker = await freshKey({ fil: "5" });
    const owner = eoaIdentity();
    const free = await createAccount(attacker.key, { address: owner.address });
    const out = await relay(sp, free, owner, { target: free, data: addSessionKeyData(owner.address, 9_999_999_999n) });
    expect(out.status).toBe(403);
  });

  it("R-SPN-07 R-SPN-08: every response carries CORS headers, and /config publishes the factory and registry", async () => {
    const config = await sp.call<{ factory?: string; registry?: string; chainId: number }>("/config");
    expect(config.status).toBe(200);
    expect(config.headers.get("access-control-allow-origin")).toBe("*");
    expect(config.json.chainId).toBe(dn.chainId);
    expect(JSON.stringify(config.json).toLowerCase()).toContain(sp.deploy.factory.toLowerCase());
    expect(JSON.stringify(config.json).toLowerCase()).toContain(sp.deploy.registry.toLowerCase());
    const bad = await sp.call("/execute", { account: "0x0" });
    expect(bad.status).toBeGreaterThanOrEqual(400);
    expect(bad.headers.get("access-control-allow-origin")).toBe("*");
    const options = await fetch(`${sp.base}/execute`, { method: "OPTIONS" });
    expect(options.headers.get("access-control-allow-origin")).toBe("*");
  });

  it("R-SEC-08: a card dispute stops sponsored gas for that account", async () => {
    const who = passkeyIdentity();
    await sp.sponsor.refillPool();
    const { credit, checkout } = await sp.buy(who, 5, {});
    expect(credit?.status).toBe("done");
    const acct = getAddress(credit!.account!);
    sp.sponsor.state.credits[checkout.json.id]!.paymentIntent = `pi_${checkout.json.id}`;
    const dispute = JSON.stringify({ id: `evt_dispute_${checkout.json.id}`, type: "charge.dispute.created", livemode: false, data: { object: { id: `dp_${checkout.json.id}`, payment_intent: `pi_${checkout.json.id}` } } });
    expect((await sp.deliver(dispute)).status).toBe(200);
    const s = sessionIdentity(acct);
    const out = await relay(sp, acct, who, { target: acct, data: addSessionKeyData(s.address, 9_999_999_999n) });
    expect(out.status).toBe(429);
  });

  it("R-PAY-02 R-POOL-02: a $5 first purchase credits 2.05 USDFC (1.05 top-up above the 1 USDFC seed)", async () => {
    await sp.sponsor.refillPool();
    const who = passkeyIdentity();
    const { credit } = await sp.buy(who, 5);
    expect(credit).toMatchObject({ status: "done", path: "pool", usdfc: parseUnits("2.05", 18).toString() });
    expect(await payFunds(getAddress(credit!.account!))).toBe(parseUnits("2.05", 18));
  });

  it("R-SPN-02: the lifetime gas cap (tied to purchases) answers 429 with Retry-After", async () => {
    const statePath = sp.statePath;
    await sp.close();
    sp = await startSponsor({ SPONSOR_STATE: statePath, SPONSOR_GAS_LIFETIME_BASE_FIL: "0", SPONSOR_GAS_LIFETIME_PER_PURCHASE_FIL: "0.000000000000000001", SPONSOR_POOL_SIZE: "0" });
    // An owner-signed addSessionKey passes the account policy, so only the gas budget can refuse it.
    const out = await relay(sp, account, buyer, { target: account, data: addSessionKeyData(sessionIdentity(account).address, BigInt(Math.floor(Date.now() / 1000) + 86_400)) });
    expect(out.status).toBe(429);
    expect(out.headers.get("retry-after")).toMatch(/^\d+$/);
    expect(out.headers.get("access-control-allow-origin")).toBe("*");
  });
});
