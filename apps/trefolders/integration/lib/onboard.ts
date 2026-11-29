// The onboarding a new user goes through, end to end on devnet: passkey → card purchase → pooled account handover →
// one passkey signature for a browser session key → a dataset from the sponsor. Returns what the app would hold.
import { getAddress, type Address } from "viem";
import { addSessionKeyData } from "./account.js";
import { passkeyIdentity, sessionIdentity } from "./identity.js";
import { loadDevnet } from "./devnet.js";
import { mined, relay } from "./relay.js";
import type { Sponsor } from "./sponsor.js";

export interface Onboarded {
  /** With `deferLanding`: settles when the session key's addSessionKey is mined (the sponsor accepted it off-chain at once). */
  landing?: Promise<void>;
  passkey: ReturnType<typeof passkeyIdentity>;
  account: Address;
  session: ReturnType<typeof sessionIdentity>;
  sessionExpiry: bigint;
}

export async function onboard(sp: Sponsor, usd = 10, opts: { deferLanding?: boolean } = {}): Promise<Onboarded> {
  const passkey = passkeyIdentity();
  if (!Object.values(sp.sponsor.state.pool).some((e) => e.status === "ready")) await sp.sponsor.refillPool();
  const { credit } = await sp.buy(passkey, usd);
  if (credit?.status !== "done" || !credit.account) throw new Error(`purchase did not complete: ${JSON.stringify(credit)}`);
  const account = getAddress(credit.account);
  const session = sessionIdentity(account);
  const sessionExpiry = BigInt(Math.floor(Date.now() / 1000) + 7 * 86_400);
  // Like sponsored-client withHandoverRetry: right after the handover the node may still serve pre-assign state.
  let out = await relay(sp, account, passkey, { target: account, data: addSessionKeyData(session.address, sessionExpiry) });
  for (let i = 0; i < 60 && out.status === 400 && /no passkey owner/.test(out.json.error ?? ""); i++) {
    await new Promise((resolve) => setTimeout(resolve, 3_000));
    out = await relay(sp, account, passkey, { target: account, data: addSessionKeyData(session.address, sessionExpiry) });
  }
  if (out.status !== 200 || !out.json.hash) throw new Error(`addSessionKey relay failed: ${JSON.stringify(out.json)}`);
  const landing = mined(out.json.hash).then((r) => {
    if (r.status !== "success") throw new Error("addSessionKey reverted");
  });
  if (opts.deferLanding) {
    landing.catch(() => undefined);
    return { passkey, account, session, sessionExpiry, landing };
  }
  await landing;
  return { passkey, account, session, sessionExpiry };
}

export async function createDataset(sp: Sponsor, user: Onboarded, metadata: Record<string, string> = {}): Promise<string> {
  const out = await sp.signed<{ dataSetId: string; error?: string }>("/dataset", user.session, { metadata });
  if (out.status !== 200) throw new Error(`/dataset ${out.status}: ${out.json.error}`);
  await providerKnowsDataSet(out.json.dataSetId);
  return out.json.dataSetId;
}

/** Curio only accepts addPieces once its chain watcher has recorded the new dataset (a few epochs after creation). */
export async function providerKnowsDataSet(dataSetId: string, timeoutMs = 300_000): Promise<void> {
  const dn = loadDevnet();
  const provider = dn.providers.find((p) => p.approved) ?? dn.providers[0]!;
  const end = Date.now() + timeoutMs;
  for (;;) {
    const res = await fetch(`${provider.serviceURL}/pdp/data-sets/${dataSetId}`).catch(() => undefined);
    if (res?.ok) return;
    if (Date.now() > end) throw new Error(`provider never reported data set ${dataSetId} (last ${res?.status})`);
    await new Promise((resolve) => setTimeout(resolve, 2_000));
  }
}
