// First-visit timeline on Calibration (Stripe TEST, card 4242): landing -> Create -> passkey scans -> Stripe -> drive usable
// -> first upload complete. Records every user interaction (act) and every wait (mark), plus sponsor/RPC requests.
// Spends ONE Cal test checkout. Never prints keys. Usage: pnpm exec tsx apps/provenstorage/test/first-visit-timeline.mts (VISIT_OUT=/dir)
import { mkdirSync, writeFileSync } from "node:fs";
import { launchLiveBrowser, newLiveContext } from "./support/live-browser.js";

const SITE = process.env.VISIT_SITE || "https://cal.scionbase.ai";
if (new URL(SITE).hostname !== "cal.scionbase.ai") throw new Error("Calibration only");
const OUT = process.env.VISIT_OUT || "/workspace/fvx/out";
mkdirSync(OUT, { recursive: true });
const t0 = Date.now();
const rel = () => ((Date.now() - t0) / 1000).toFixed(1);
const events: Array<{ t: number; kind: string; what: string }> = [];
const log = (kind: string, what: string) => {
  events.push({ t: Math.round((Date.now() - t0) / 100) / 10, kind, what });
  console.log(`[+${rel()}s] ${kind.padEnd(5)} ${what}`.slice(0, 220));
};
const act = (what: string) => log("ACT", what);
const mark = (what: string) => log("MARK", what);

const browser = await launchLiveBrowser();
const ctx = await newLiveContext(browser);
const page = await ctx.newPage();
const cdp = await ctx.newCDPSession(page);
await cdp.send("WebAuthn.enable");
let scans = 0;
cdp.on("WebAuthn.credentialAdded" as never, (() => { scans += 1; act(`passkey scan #${scans} (create)`); }) as never);
cdp.on("WebAuthn.credentialAsserted" as never, (() => { scans += 1; act(`passkey scan #${scans} (get)`); }) as never);
const { authenticatorId } = (await cdp.send("WebAuthn.addVirtualAuthenticator", {
  options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true, hasPrf: true },
} as never)) as { authenticatorId: string };
const dialogs: string[] = [];
page.on("dialog", async (d) => { dialogs.push(d.type()); act(`DIALOG ${d.type()}`); await d.accept().catch(() => undefined); });
const result: Record<string, unknown> = { site: SITE, started: new Date().toISOString() };
const reqStart = new Map<unknown, number>();
const rpcMethods = new Map<unknown, string>();
page.on("request", (r) => {
  const u = new URL(r.url());
  if (u.hostname === new URL(SITE).hostname) return; // the app's own static files
  if (/stripe\.com$|stripe\.network$|stripecdn\.com$|hcaptcha\.com$|gstatic|googleapis/.test(u.hostname)) return;
  reqStart.set(r, Date.now());
  if (r.method() === "POST" && !/scionbase\.ai$/.test(u.hostname)) {
    try {
      const j = JSON.parse(r.postData() || "null") as { method?: string } | Array<{ method?: string }> | null;
      rpcMethods.set(r, Array.isArray(j) ? `batch[${j.map((x) => x.method).join(",")}]` : String(j?.method ?? ""));
    } catch { /* not JSON */ }
  }
});
page.on("requestfinished", (r) => {
  const s = reqStart.get(r);
  if (!s) return;
  const u = new URL(r.url());
  if (u.pathname === "/credits") { credits += 1; return; }
  log("NET", `${r.method()} ${u.hostname}${u.pathname.slice(0, 30)} ${rpcMethods.get(r) ?? ""} ${((Date.now() - s) / 1000).toFixed(1)}s (started +${((s - t0) / 1000).toFixed(1)}s)`);
});
page.on("console", (m) => { const t = m.text(); if (/^(ProvenStorage|\[timing\]|\[ps-trace\])/.test(t)) log("LOG", t.slice(0, 160)); });
let credits = 0;
page.on("response", async (r) => {
  const u = new URL(r.url());
  if (u.pathname === "/checkout" && r.request().method() === "POST") {
    const id = ((await r.json().catch(() => ({}))) as { id?: string }).id;
    if (id) result.sessionId = id;
  }
});

try {
  const RESUME = process.env.VISIT_RESUME || "";
  let submit = Date.now();
  if (RESUME) {
    // Reuse a paid Cal test account from an earlier run (no new checkout): load its passkey, sign in, open the drive.
    const saved = JSON.parse((await import("node:fs")).readFileSync(RESUME, "utf8")) as { credentials: Array<Record<string, unknown>> };
    for (const credential of saved.credentials) await cdp.send("WebAuthn.addCredential", { authenticatorId, credential } as never);
    await page.goto(SITE, { waitUntil: "domcontentloaded" });
    await page.getByTestId("passkey-existing").first().waitFor({ timeout: 60_000 });
    mark("landing interactive (resume)");
    act("click Sign in to an existing storage folder");
    submit = Date.now();
    await page.getByTestId("passkey-existing").first().click();
  } else {
    await page.goto(`${SITE}/?usd=5`, { waitUntil: "domcontentloaded" });
    mark("landing DOMContentLoaded");
    await page.getByTestId("passkey-new").first().waitFor({ timeout: 60_000 });
    mark("landing interactive (Create button visible)");
    if (await page.getByTestId("chain-calibration").count()) await page.getByTestId("chain-calibration").click();
    const tCreate = Date.now();
    act("click Create a new storage folder");
    await page.getByTestId("passkey-new").first().click();
    const embedded = await Promise.race([
      page.waitForURL(/checkout\.stripe\.com/, { timeout: 120_000 }).then(() => false),
      page.getByTestId("embedded-checkout").waitFor({ timeout: 120_000 }).then(() => true),
    ]);
    mark(`Stripe ${embedded ? "sheet mounted" : "hosted page"} (+${((Date.now() - tCreate) / 1000).toFixed(1)}s after Create click)`);
    result.scansBeforeStripe = scans;
    const inner = await (async () => {
      for (let i = 0; i < 100; i++) {
        const f = page.frames().find((x) => x.url().includes("embedded-checkout-inner"));
        if (f && (await f.locator("#email").isVisible().catch(() => false))) return f;
        await page.waitForTimeout(200);
      }
      throw new Error("embedded checkout form never became fillable");
    })();
    mark(`Stripe form fillable (+${((Date.now() - tCreate) / 1000).toFixed(1)}s after Create click)`);
    const fill = async (label: string, sel: string, value: string) => {
      const el = inner.locator(sel).first();
      if (await el.isVisible().catch(() => false)) { act(`type ${label}`); await el.fill(value).catch(() => undefined); }
    };
    await fill("email", "#email", "provenstorage-first-visit@example.com");
    await fill("phone", "#phoneNumber", "2015550123");
    act("choose card payment method");
    await inner.getByTestId("card-accordion-item-button").evaluate((e) => (e as HTMLElement).click());
    await inner.locator("#cardNumber").waitFor({ timeout: 20_000 });
    await fill("card number", "#cardNumber", "4242424242424242");
    await fill("expiry", "#cardExpiry", "12 / 34");
    await fill("cvc", "#cardCvc", "123");
    await fill("name on card", "#billingName", "ProvenStorage E2E");
    if (await inner.locator("#billingCountry").isVisible().catch(() => false)) { act("select country"); await inner.locator("#billingCountry").selectOption("US").catch(() => undefined); }
    await fill("postal code", "#billingPostalCode", "60601");
    const optIn = inner.locator("#enableStripePass");
    if (await optIn.isChecked().catch(() => false)) { act("untick save-my-info"); await optIn.setChecked(false, { force: true }).catch(() => undefined); }
    await page.waitForTimeout(1_000);
    submit = Date.now();
    act("click Pay");
    await inner.getByTestId("hosted-payment-submit-button").evaluate((e) => (e as HTMLElement).click());
    await page.getByTestId("embedded-checkout").waitFor({ state: "detached", timeout: 150_000 });
    mark(`Stripe sheet closed (+${((Date.now() - submit) / 1000).toFixed(1)}s after Pay)`);
  }
  const sel = "[data-testid=new-button]:visible, [data-testid=new-fab]:visible, [data-testid=breadcrumbs]:visible";
  await page.locator(sel).first().waitFor({ timeout: 300_000 });
  const usable = Date.now();
  mark(`DRIVE USABLE (+${((usable - submit) / 1000).toFixed(1)}s after Pay)`);
  result.secPayToUsable = Math.round((usable - submit) / 1000);
  // Is the upload affordance already open? (autopen) Otherwise the user must click New > Upload.
  const picker = await page.getByTestId("file-input").count();
  const name = `first-visit-${Date.now().toString(36)}.txt`;
  const chooser = page.waitForEvent("filechooser", { timeout: 1500 }).then(() => true, () => false);
  mark(`upload affordance after usable: ${(await chooser) ? "file picker auto-opened" : "not auto-opened"}; file-input present=${picker > 0}`);
  act("pick a file to upload");
  const pick = Date.now();
  await page.getByTestId("file-input").setInputFiles({ name, mimeType: "text/plain", buffer: Buffer.from(`first visit ${name}\n`.repeat(8)) });
  let listed = 0;
  let done = 0;
  const within = <T,>(ms: number, p: Promise<T>) => Promise.race([p, new Promise<never>((_, rej) => setTimeout(() => rej(new Error("timeout")), ms))]);
  let hung = 0;
  for (let i = 0; i < 900 && !done; i++) {
    try {
      const state = await within(5_000, page.evaluate(() => ({
        entries: [...document.querySelectorAll("[data-testid=entry]")].map((e) => e.textContent ?? ""),
        busy: document.querySelectorAll(".upload-row[data-status=uploading]").length > 0 || /uploading|waiting/i.test(document.querySelector("[data-testid=upload-title]")?.textContent ?? ""),
        err: document.querySelectorAll("[data-testid=activity-item][data-status=error]").length,
        title: document.querySelector("[data-testid=upload-title]")?.textContent ?? "",
      })));
      hung = 0;
      const there = state.entries.some((t) => t.includes(name));
      if (there && !listed) { listed = Date.now(); mark(`file listed (+${((listed - pick) / 1000).toFixed(1)}s after pick)`); }
      if (state.err) throw new Error("upload error row");
      if (there && !state.busy) done = Date.now();
      else if (i % 20 === 0) log("STAT", `upload state: "${state.title}" entries=${state.entries.length} busy=${state.busy}`);
    } catch (e) {
      if (!/timeout/.test(String(e))) throw e;
      hung += 1;
      log("HANG", `page main thread did not answer for ${hung * 5}s`);
      if (hung === 2) {
        // Where is the JS stuck? Pause the debugger and report the top frames (function names and lines only).
        try {
          await cdp.send("Debugger.enable");
          const paused = new Promise<{ callFrames: Array<{ functionName: string; url: string; location: { lineNumber: number; columnNumber: number } }> }>((resolve) => cdp.once("Debugger.paused" as never, resolve as never));
          await cdp.send("Debugger.pause");
          const p = await within(10_000, paused);
          for (const f of p.callFrames.slice(0, 12)) log("STACK", `${f.functionName || "(anon)"} ${f.url.split("/").pop()}:${f.location.lineNumber + 1}:${f.location.columnNumber + 1}`);
          await cdp.send("Debugger.resume");
        } catch (err) { log("STACK", `could not pause: ${String(err).slice(0, 80)}`); }
      }
      if (hung >= 6) throw new Error("page hung");
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  mark(done ? `UPLOAD COMPLETE (+${((done - pick) / 1000).toFixed(1)}s after pick; +${((done - usable) / 1000).toFixed(1)}s after usable)` : "UPLOAD DID NOT COMPLETE");
  result.secUsableToUpload = done ? Math.round((done - usable) / 1000) : "timeout";
  await page.screenshot({ path: `${OUT}/final.png` });
} catch (e) {
  result.error = e instanceof Error ? e.message : String(e);
  log("ERR", String(result.error));
  await page.screenshot({ path: `${OUT}/error.png` }).catch(() => undefined);
} finally {
  result.scans = scans;
  result.creditPolls = credits;
  try {
    result.credentials = ((await cdp.send("WebAuthn.getCredentials", { authenticatorId } as never)) as { credentials: unknown[] }).credentials;
  } catch { /* diagnostics only */ }
  result.dialogs = dialogs;
  result.events = events;
  result.interactions = events.filter((e) => e.kind === "ACT").length;
  writeFileSync(`${OUT}/timeline-${Date.now()}.json`, JSON.stringify(result, null, 2));
  console.log(`TOTAL interactions=${result.interactions} scans=${scans} dialogs=${dialogs.length} payToUsable=${result.secPayToUsable} usableToUpload=${result.secUsableToUpload}`);
  await browser.close().catch(() => undefined);
  process.exit(0);
}
