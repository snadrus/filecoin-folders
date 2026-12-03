// Counts biometric (WebAuthn) prompts and beforeunload "Leave page?" dialogs in the new-user Create flow on
// Calibration (Stripe TEST, card 4242). Spends one Cal test checkout. Never prints keys.
// Usage: pnpm exec tsx apps/provenstorage/test/prompt-count.mts   (PROMPT_OUT=/dir)
import { mkdirSync, writeFileSync } from "node:fs";
import { payOnPage } from "./support/stripe-pay.js";
import { launchLiveBrowser, newLiveContext } from "./support/live-browser.js";

const SITE = process.env.PROMPT_SITE || "https://cal.scionbase.ai";
if (new URL(SITE).hostname !== "cal.scionbase.ai") throw new Error("Calibration only");
const OUT = process.env.PROMPT_OUT || "/workspace/gel-passkey/out";
mkdirSync(OUT, { recursive: true });
const t0 = Date.now();
const say = (m: string) => console.log(`[+${((Date.now() - t0) / 1000).toFixed(1)}s] ${m}`);
const browser = await launchLiveBrowser();
const ctx = await newLiveContext(browser);
await ctx.addInitScript(() => {
  const w = window as unknown as { __prompts: unknown[] };
  const log = (kind: string, opts: CredentialCreationOptions | CredentialRequestOptions | undefined) => {
    const ext = (opts as { publicKey?: { extensions?: Record<string, unknown> } })?.publicKey?.extensions ?? {};
    const entry = { kind, at: Date.now(), url: location.pathname + location.search.replace(/session_id=[^&]+/, "session_id=…"), prf: Boolean(ext.prf), stack: (new Error().stack ?? "").split("\n").slice(2, 9).join(" | ") };
    const saved = JSON.parse(sessionStorage.getItem("__prompts") || "[]");
    saved.push(entry);
    sessionStorage.setItem("__prompts", JSON.stringify(saved));
    console.log(`__PROMPT__ ${JSON.stringify(entry)}`);
  };
  const create = navigator.credentials.create.bind(navigator.credentials);
  const get = navigator.credentials.get.bind(navigator.credentials);
  navigator.credentials.create = (o) => (log("create", o), create(o));
  navigator.credentials.get = (o) => {
    if ((o as { mediation?: string })?.mediation === "conditional") return get(o);
    log("get", o);
    return get(o);
  };
  void w;
});
ctx.on("page", (p) => say(`NEW PAGE/POPUP ${p.url()}`));
const page = await ctx.newPage();

const prompts: Array<Record<string, unknown>> = [];
const dialogs: string[] = [];
page.on("console", (m) => {
  const t = m.text();
  if (t.startsWith("__PROMPT__ ")) {
    const p = JSON.parse(t.slice(11));
    say(`hook ${p.kind} prf=${p.prf} on ${p.url} :: ${String(p.stack).slice(0, 300)}`);
  }
});
page.on("dialog", async (d) => {
  dialogs.push(`${d.type()}@${page.url().replace(/session_id=[^&]+/, "session_id=…")}`);
  say(`DIALOG ${d.type()} (accepting)`);
  await d.accept().catch(() => undefined);
});
const cdp = await ctx.newCDPSession(page);
await cdp.send("WebAuthn.enable");
const ceremony = (kind: string) => () => {
  prompts.push({ kind, at: Date.now(), url: page.url().replace(/session_id=[^&]+/, "session_id=…") });
  say(`CDP ${kind} #${prompts.length} on ${page.url().replace(/session_id=[^&]+/, "session_id=…").slice(0, 80)}`);
};
cdp.on("WebAuthn.credentialAdded" as never, ceremony("create") as never);
cdp.on("WebAuthn.credentialAsserted" as never, ceremony("get") as never);
await cdp.send("WebAuthn.addVirtualAuthenticator", {
  options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true, hasPrf: true },
} as never);
const result: Record<string, unknown> = { site: SITE, started: new Date().toISOString() };
try {
  await page.goto(`${SITE}/?usd=5`, { waitUntil: "networkidle" });
  await page.getByTestId("chain-calibration").click().catch(() => undefined);
  await page.getByTestId("volume-name").fill(`prompt-count-${Date.now().toString(36)}`).catch(() => undefined);
  await page.getByTestId("passkey-new").first().click();
  const embedded = await Promise.race([
    page.waitForURL(/checkout\.stripe\.com/, { timeout: 120_000 }).then(() => false),
    page.getByTestId("embedded-checkout").waitFor({ timeout: 120_000 }).then(() => true),
  ]);
  result.embedded = embedded;
  result.promptsBeforeStripe = prompts.length;
  say(`on Stripe (${embedded ? "embedded in page" : "hosted redirect"}); prompts so far ${prompts.length}`);
  if (embedded) {
    await page.waitForTimeout(15_000);
    await page.screenshot({ path: `${OUT}/embedded.png` });
    for (const f of page.frames()) {
      const ids = await f.locator("input").evaluateAll((els) => els.map((e) => (e as HTMLInputElement).id || (e as HTMLInputElement).name).filter(Boolean).slice(0, 12)).catch(() => []);
      say(`frame ${f.url().replace(/#.*/, "").slice(0, 90)} inputs=${ids.join(",")}`);
    }
  }
  if (process.env.STOP_AT_STRIPE === "1") throw new Error("stopped at Stripe (no spend)");
  let submit = 0;
  if (embedded) {
    const inner = page.frames().find((f) => f.url().includes("embedded-checkout-inner"));
    if (!inner) throw new Error("embedded checkout frame missing");
    const fill = async (sel: string, value: string) => {
      const el = inner.locator(sel).first();
      if (await el.isVisible().catch(() => false)) await el.fill(value).catch((e) => say(`fill ${sel}: ${String(e).slice(0, 80)}`));
    };
    await fill("#email", "provenstorage-prompt-count@example.com");
    await fill("#phoneNumber", "2015550123");
    await inner.getByTestId("card-accordion-item-button").evaluate((e) => (e as HTMLElement).click());
    await inner.locator("#cardNumber").waitFor({ timeout: 20_000 });
    await fill("#cardNumber", "4242424242424242");
    await fill("#cardExpiry", "12 / 34");
    await fill("#cardCvc", "123");
    await fill("#billingName", "ProvenStorage E2E");
    if (await inner.locator("#billingCountry").isVisible().catch(() => false)) await inner.locator("#billingCountry").selectOption("US").catch(() => undefined);
    await fill("#billingPostalCode", "60601");
    const optIn = inner.locator("#enableStripePass");
    if (await optIn.isChecked().catch(() => false)) await optIn.setChecked(false, { force: true }).catch(() => undefined);
    await page.waitForTimeout(1_500);
    submit = Date.now();
    await inner.getByTestId("hosted-payment-submit-button").evaluate((e) => (e as HTMLElement).click());
    try {
      await page.getByTestId("embedded-checkout").waitFor({ state: "detached", timeout: 150_000 });
    } catch (e) {
      await page.screenshot({ path: `${OUT}/embedded-stuck.png` });
      throw e;
    }
  } else {
    await payOnPage(page, { email: "provenstorage-prompt-count@example.com", screenshot: `${OUT}/stripe-fail.png`, onSubmit: () => (submit = Date.now()) });
  }
  const back = Date.now();
  result.promptsBeforeReturn = prompts.length;
  say(`payment done/back on app after ${((back - submit) / 1000).toFixed(1)}s`);
  // Usable = the drive's file area is shown (or New button).
  const usable = await Promise.race([
    page.locator("[data-testid=new-button]:visible, [data-testid=new-fab]:visible, [data-testid=breadcrumbs]:visible").first().waitFor({ timeout: 300_000 }).then(() => Date.now()),
    new Promise<number>((r) => setTimeout(() => r(0), 300_000)),
  ]);
  result.secSubmitToUsable = usable ? Math.round((usable - submit) / 1000) : "timeout";
  say(`usable: ${result.secSubmitToUsable}s after submit`);
  await page.waitForTimeout(25_000);
  await page.screenshot({ path: `${OUT}/after.png` });
} catch (e) {
  result.error = e instanceof Error ? e.message : String(e);
  say(`ERROR ${result.error}`);
  await page.screenshot({ path: `${OUT}/error.png` }).catch(() => undefined);
} finally {
  result.prompts = prompts;
  result.promptCount = prompts.length;
  result.dialogs = dialogs;
  writeFileSync(`${OUT}/prompt-count-${Date.now()}.json`, JSON.stringify(result, null, 2));
  say(`TOTAL prompts=${prompts.length} dialogs=${JSON.stringify(dialogs)}`);
  await browser.close().catch(() => undefined);
  process.exit(0);
}
