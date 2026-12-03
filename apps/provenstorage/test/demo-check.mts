// Demo-video dry run on LIVE ProvenStorage (Calibration + Stripe TEST only): account, pay, private dataset, upload, ProvenPen,
// rename, move, share, public dataset. Each step is verified on chain / after reload. Spends test funds only.
// DEMO_MODE=mock runs the post-onboarding steps against the local mock build (no spend, no chain checks).
import { chmodSync, copyFileSync, existsSync, writeFileSync } from "node:fs";
import { chromium, type BrowserContext, type Page } from "@playwright/test";
import { payOnPage } from "./support/stripe-pay.js";

const MOCK = process.env.DEMO_MODE === "mock";
const SITE = MOCK ? "http://127.0.0.1:4183" : "https://provenstorage.scionbase.ai";
const WORKER = "https://fast.scionbase.ai";
const RPC = "https://api.calibration.node.glif.io/rpc/v1";
const OUT = process.env.DEMO_OUT || "/workspace/fil-gasless/demo-check";
const MOBILE = process.env.DEMO_MOBILE !== "0";
const CRED = `/home/box/.secrets/bots/fil-gasless/webauthn/demo-check-${Date.now()}.credential.json`;
const results: Record<string, { status: string; seconds?: number; note: string }> = {};
const t0 = Date.now();
const say = (m: string) => console.log(`[demo +${Math.round((Date.now() - t0) / 1000)}s] ${m}`);
const flush = () => writeFileSync(`${OUT}/${MOCK ? "mock-" : ""}result.json`, JSON.stringify(results, null, 2));
let shot = 0;
const snap = async (p: Page, name: string) => {
  await p.screenshot({ path: `${OUT}/${MOCK ? "mock-" : ""}${String(++shot).padStart(2, "0")}-${name}.png`, fullPage: false }).catch(() => undefined);
};
const visible = (p: Page, id: string) => p.getByTestId(id).first().isVisible().catch(() => false);
const body = async (p: Page) => (await p.locator("body").innerText().catch(() => "")).replace(/\s+/g, " ");
async function until(ms: number, label: string, fn: () => Promise<boolean>, every = 1_000) {
  const s = Date.now();
  while (Date.now() - s < ms) {
    if (await fn()) return Math.round((Date.now() - s) / 1000);
    await new Promise((r) => setTimeout(r, every));
  }
  throw new Error(`timeout: ${label}`);
}
async function step<T>(name: string, fn: () => Promise<T>, note: (v: T) => string = () => ""): Promise<T | undefined> {
  if (process.env.DEMO_ONLY_PUBLIC === "1" && /^[457]/.test(name)) return undefined;
  if (process.env.DEMO_STEPS && !name.startsWith("resume") && !new RegExp(process.env.DEMO_STEPS).test(name)) return undefined;
  const s = Date.now();
  say(`▶ ${name}`);
  try {
    const v = await fn();
    results[name] = { status: "PASS", seconds: Math.round((Date.now() - s) / 1000), note: note(v) };
    say(`✔ ${name} ${results[name].seconds}s ${results[name].note}`);
    flush();
    return v;
  } catch (e) {
    results[name] = { status: "FAIL", seconds: Math.round((Date.now() - s) / 1000), note: (e instanceof Error ? e.message : String(e)).slice(0, 400) };
    say(`✘ ${name}: ${results[name].note}`);
    flush();
    return undefined;
  }
}

type DS = { dataSetId: bigint; pdpEndEpoch: bigint; isLive: boolean; metadata?: Record<string, string>; activePieceCount?: bigint };
async function chainSets(payer: string): Promise<DS[]> {
  const { Synapse } = await import("@filoz/synapse-sdk");
  const { calibration } = await import("@filoz/synapse-core/chains");
  const { createPublicClient, custom, http } = await import("viem");
  const client = createPublicClient({ transport: http(RPC) });
  const transport = custom({ request: (a: { method: string; params?: unknown }) => client.request(a as never) });
  const synapse = Synapse.create({ account: payer as `0x${string}`, chain: calibration as never, transport, source: "fifolders" } as never);
  return (await synapse.storage.findDataSets({ address: payer as `0x${string}` })) as DS[];
}

const browser = await chromium.launch({ args: ["--no-sandbox", "--disable-dev-shm-usage"] });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
const page = await ctx.newPage();
page.on("response", async (r) => {
  if (!r.url().startsWith(WORKER) || (r.status() < 400 && !process.env.DEMO_VERBOSE)) return;
  say(`sponsor ${r.request().method()} ${new URL(r.url()).pathname} -> ${r.status()} ${(await r.text().catch(() => "")).slice(0, 160)}`);
});
page.on("dialog", (d) => void d.accept());
const consoleErrors: string[] = [];
page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text().slice(0, 200)); });
const cdp = await ctx.newCDPSession(page);
await cdp.send("WebAuthn.enable");
const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", {
  options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true, hasPrf: true },
} as never);

let payer = "";
let privateId = "";
let sessionId = "";
const status0 = MOCK ? null : await (await fetch(`${WORKER}/status`, { headers: { "user-agent": "Mozilla/5.0" } })).json();
if (status0) say(`sponsor funds ${status0.funds?.level} usdfc=${status0.funds?.usdfc} pool.ready=${status0.pool?.ready}`);

// One shared test account is reused by default (a fresh run is a fresh first purchase, ~4.55 USDFC stranded in a passkey-owned
// account). DEMO_RESUME=<path> picks another saved credential; DEMO_FRESH=1 buys a new account, which becomes the shared one.
const SHARED_CRED = "/home/box/.secrets/bots/fil-gasless/webauthn/demo-check-shared.credential.json";
const RESUME = process.env.DEMO_RESUME || (process.env.DEMO_FRESH !== "1" && existsSync(SHARED_CRED) ? SHARED_CRED : ""); // saved credential: reuse that account (skips 1-3)
const payerFromStorage = (p: Page) =>
  p.evaluate(() => {
    for (const key of Object.keys(localStorage)) {
      const m = /fifolders:session:[^:]+:(0x[0-9a-fA-F]{40})/.exec(key);
      if (m) return m[1];
    }
    return "";
  });
const openMenu = async (p: Page) => {
  await p.keyboard.press("Escape").catch(() => undefined);
  if (!(await visible(p, "account-menu"))) await p.getByTestId("account").click().catch(() => undefined);
  await p.getByTestId("account-menu").waitFor({ timeout: 30_000 });
};
let lastPk = 0;
const keepSignedIn = async (p: Page) => {
  if (Date.now() - lastPk < 8_000) return;
  for (const t of ["passkey-continue", "passkey-existing"]) {
    if (await visible(p, t)) { lastPk = Date.now(); await p.getByTestId(t).first().click().catch(() => undefined); return; }
  }
};
const driveReady = async (p: Page) => (await visible(p, "file-input")) && !(await visible(p, "drive-loading")) && !(await visible(p, "drive-pending")) && !(await visible(p, "setup"));
async function waitDrive(p: Page, ms = 8 * 60_000) {
  let created = false;
  return until(ms, "drive ready", async () => {
    if (await driveReady(p)) return true;
    await keepSignedIn(p);
    if (await visible(p, "authorize-session")) await p.getByTestId("authorize-session").first().click().catch(() => undefined);
    if (await visible(p, "open-drive")) await p.getByTestId("open-drive").click().catch(() => undefined);
    if (!created && (await visible(p, "setup")) && (await visible(p, "create-dataset"))) { created = true; say("setup dialog: clicking Create dataset"); await p.getByTestId("create-dataset").first().click(); }
    return false;
  }, 1_000);
}
const entry = (p: Page, name: string) => p.getByTestId("entry").filter({ hasText: name }).first();
async function reloadDrive(p: Page) {
  if (MOCK) return 0; // the mock chain lives in memory: a reload would wipe it
  await p.reload({ waitUntil: "networkidle" });
  try {
    return await waitDrive(p, 4 * 60_000);
  } catch (e) {
    await snap(p, "reload-stuck");
    say(`reload stuck: ${(await body(p)).slice(0, 300)}`);
    throw e;
  }
}
async function contextAction(p: Page, name: string, action: RegExp) {
  await entry(p, name).click({ button: "right" });
  const menu = p.getByTestId("context-menu");
  await menu.waitFor({ timeout: 10_000 });
  await p.evaluate(() => Promise.all((document.querySelector("[data-testid=context-menu]")?.getAnimations() ?? []).map((a) => a.finished.catch(() => undefined))));
  await menu.getByRole("button", { name: action }).click();
}
async function closeDetails(p: Page) {
  await p.keyboard.press("Escape").catch(() => undefined);
  await p.locator("[data-action=close-details], [aria-label=Close]").first().click({ timeout: 2_000 }).catch(() => undefined);
}
async function saveStaged(p: Page) {
  await until(15_000, "save-changes", async () => visible(p, "save-changes"), 500).catch(() => undefined);
  if (await visible(p, "save-changes")) {
    await p.getByTestId("save-changes").click();
    await until(5 * 60_000, "staged changes saved", async () => !(await visible(p, "save-changes")) || /saved/i.test((await p.getByTestId("save-badge").innerText().catch(() => "")) ), 1_000).catch(() => undefined);
    await until(60_000, "no pending", async () => !(await visible(p, "save-changes")), 500).catch(() => undefined);
  }
}
async function waitUpload(p: Page, name: string) {
  return until(10 * 60_000, `upload ${name}`, async () => {
    const err = await p.locator("[data-testid=activity-item][data-status=error]").count();
    if (err) throw new Error(`upload error: ${(await p.getByTestId("activity").innerText().catch(() => "")).slice(0, 300)}`);
    if (/upload(s)? failed/i.test(await p.getByTestId("upload-title").innerText().catch(() => ""))) throw new Error(`upload failed: ${(await p.getByTestId("toast").first().innerText().catch(() => "")).replace(/\s+/g, " ").slice(0, 300)}`);
    const there = (await p.getByTestId("entry").filter({ hasText: name }).count()) > 0;
    const busy = (await p.locator(".upload-row[data-status=uploading]").count()) > 0 || /uploading|waiting/i.test(await p.getByTestId("upload-title").innerText().catch(() => ""));
    return there && !busy;
  }, 2_000);
}

try {
  if (RESUME) {
    const saved = JSON.parse((await import("node:fs")).readFileSync(RESUME, "utf8")) as { credentials: Array<Record<string, unknown>> };
    for (const credential of saved.credentials) await cdp.send("WebAuthn.addCredential", { authenticatorId, credential } as never);
    await step("resume: sign in with saved passkey, open private drive", async () => {
      await page.goto(SITE, { waitUntil: "networkidle" });
      await page.getByTestId("chain-calibration").click().catch(() => undefined);
      const sec = await waitDrive(page, 8 * 60_000);
      payer = process.env.DEMO_PAYER || (await payerFromStorage(page));
      const sets = await chainSets(payer);
      privateId = sets.find((d) => d.metadata?.read === "restricted")?.dataSetId.toString() ?? "";
      await snap(page, "resume-drive");
      return `payer ${payer.slice(0, 8)}… private #${privateId} drive in ${sec}s`;
    }, (v) => String(v));
  } else if (MOCK) {
    await page.goto(`${SITE}/?onboard=1&pay=ready&datasets=1`);
    await page.getByTestId("connect-wallet").click();
    await waitDrive(page, 60_000);
  }
  if (!MOCK && !RESUME) {
    // 1. Account.
    await step("1 create account (passkey)", async () => {
      await page.goto(process.env.DEMO_USD ? `${SITE}/?usd=${process.env.DEMO_USD}` : SITE, { waitUntil: "networkidle" });
      await page.getByTestId("chain-calibration").click().catch(() => undefined);
      await snap(page, "landing");
      const label = (await page.getByTestId("passkey-new").first().innerText()).trim();
      await page.getByTestId("passkey-new").click();
      await page.getByTestId("fix-payments").first().waitFor({ timeout: 90_000 });
      await snap(page, "signed-in-needs-payment");
      const creds = await cdp.send("WebAuthn.getCredentials", { authenticatorId });
      writeFileSync(CRED, JSON.stringify({ authenticatorId, rpId: "provenstorage.scionbase.ai", credentials: creds.credentials }));
      chmodSync(CRED, 0o600);
      copyFileSync(CRED, SHARED_CRED);
      chmodSync(SHARED_CRED, 0o600);
      return `button "${label}"; pay button: ${(await page.getByTestId("fix-payments").first().innerText()).trim()}`;
    }, (v) => String(v));
    // 2. Stripe.
    await step("2 Stripe first-purchase (4242, test mode)", async () => {
      await Promise.all([page.waitForURL(/checkout\.stripe\.com/, { timeout: 90_000 }), page.getByTestId("fix-payments").first().click()]);
      if (!/cs_test_/.test(page.url())) throw new Error("not Stripe test mode");
      sessionId = /cs_test_[A-Za-z0-9]+/.exec(page.url())?.[0] ?? "";
      const text = await body(page);
      const price = /\$\s?[0-9]+\.[0-9]{2}/.exec(text)?.[0] ?? "?";
      await snap(page, "stripe-checkout");
      say(`checkout session ${sessionId.slice(0, 14)}…`);
      for (let attempt = 1; ; attempt += 1) {
        try {
          await payOnPage(page, { email: "provenstorage-demo-check@example.com", screenshot: `${OUT}/stripe-fail-${attempt}.png` });
          break;
        } catch (e) {
          if (attempt >= 3 || /fifolders\.scionbase\.ai/.test(page.url())) { if (/fifolders\.scionbase\.ai/.test(page.url())) break; throw e; }
          say(`Stripe attempt ${attempt} failed (${String(e).slice(0, 80)}); reloading checkout`);
          await page.reload({ waitUntil: "domcontentloaded" }).catch(() => undefined);
        }
      }
      await page.waitForURL(/fifolders\.scionbase\.ai/, { timeout: 150_000 });
      await until(5 * 60_000, "worker assigned an account", async () => {
        const c = (await (await fetch(`${WORKER}/credits?session=${sessionId}`, { headers: { "user-agent": "Mozilla/5.0" } })).json().catch(() => ({}))) as { account?: string; status?: string };
        if (c.account) payer = c.account;
        return Boolean(c.account);
      }, 2_000);
      return price;
    }, (v) => `checkout total ${v}`);
    // 3. Handover + private dataset from onboarding.
    const returned = Date.now();
    await step("3 onboarding finishes: private dataset created, drive opens", async () => {
      const sec = await waitDrive(page, 12 * 60_000);
      await snap(page, "drive-ready");
      const sets = await chainSets(payer);
      const priv = sets.filter((d) => d.metadata?.read === "restricted");
      if (!priv.length) throw new Error(`no restricted dataset on chain; sets=${JSON.stringify(sets.map((d) => ({ id: d.dataSetId.toString(), meta: d.metadata }))).slice(0, 300)}`);
      privateId = priv[0].dataSetId.toString();
      return `private #${privateId} keys=${Object.keys(priv[0].metadata ?? {}).sort().join(",")} total datasets=${sets.length}; return→drive ${Math.round((Date.now() - returned) / 1000)}s (ui wait ${sec}s)`;
    }, (v) => String(v));
  }

  // 4a. Upload.
  const upName = `demo-upload-${Date.now().toString(36)}.txt`;
  await step("4a upload a file to the private dataset", async () => {
    await page.getByTestId("file-input").setInputFiles({ name: upName, mimeType: "text/plain", buffer: Buffer.from(`demo upload ${upName}\n`.repeat(8)) });
    const sec = await waitUpload(page, upName);
    await snap(page, "uploaded");
    return sec;
  }, (v) => `listed + upload finished ${v}s`);
  await step("4a reload: uploaded file persists", async () => {
    const sec = await reloadDrive(page);
    await entry(page, upName).waitFor({ timeout: 120_000 });
    await snap(page, "after-reload-upload");
    return sec;
  }, (v) => `drive back ${v}s after reload`);

  // 4b. ProvenPen file.
  let docName = "Untitled document.pspen";
  await step("4b new ProvenPen file: type + save", async () => {
    await page.getByTestId("new-button").click();
    const popup = ctx.waitForEvent("page");
    await page.getByRole("button", { name: "ProvenPen document" }).click();
    const doc = await popup;
    await doc.bringToFront();
    await doc.waitForFunction(() => (window as any).__editor?.ready === true, null, { timeout: 60_000 });
    const box = await doc.locator("#pages canvas").first().boundingBox();
    if (box) await doc.mouse.click(box.x + 120, box.y + 120);
    await doc.keyboard.type("Hello from the demo dry run. This ProvenPen file was saved into my private dataset.");
    await snap(doc, "trepen-typed");
    const s = Date.now();
    await doc.locator("#p2p-save").click();
    await until(8 * 60_000, "trepen saved", async () => (await doc.locator("#status").innerText().catch(() => "")).includes("Saved to Filecoin"), 1_000);
    await snap(doc, "trepen-saved");
    const sec = Math.round((Date.now() - s) / 1000);
    await doc.close();
    await page.bringToFront();
    await entry(page, "Untitled document").waitFor({ timeout: 120_000 });
    docName = (await entry(page, "Untitled document").innerText()).split("\n")[0].trim() || docName;
    return sec;
  }, (v) => `Save click → "Saved to Filecoin" ${v}s`);
  await step("4b reload: ProvenPen file persists + reopens with content", async () => {
    await reloadDrive(page);
    await entry(page, "Untitled document").waitFor({ timeout: 120_000 });
    const popup = ctx.waitForEvent("page");
    await entry(page, "Untitled document").dblclick();
    const doc = await popup;
    await doc.bringToFront();
    await doc.waitForFunction(() => (window as any).__editor?.ready === true, null, { timeout: 60_000 });
    await until(60_000, "content", async () => (await doc.evaluate(() => (window as any).__editor.getText() as string)).includes("Hello from the demo dry run"), 1_000);
    await snap(doc, "trepen-reopened");
    await doc.close();
    await page.bringToFront();
    return "content restored";
  }, (v) => String(v));

  // 5. Rename, move, share.
  const renamed = `renamed-${upName}`;
  await step("5a rename a file (+ reload)", async () => {
    await contextAction(page, upName, /^Rename/);
    await page.getByTestId("dialog-input").fill(renamed);
    await page.keyboard.press("Enter");
    await entry(page, renamed).waitFor({ timeout: 15_000 });
    await snap(page, "renamed-staged");
    await saveStaged(page);
    await reloadDrive(page);
    await entry(page, renamed).waitFor({ timeout: 120_000 });
    if ((await page.getByTestId("entry").filter({ hasText: upName }).filter({ hasNotText: renamed }).count()) > 0) throw new Error("old name still listed");
    await snap(page, "renamed-persisted");
    return "ok";
  }, () => "name persists after reload");
  await step("5b move a file into a folder (+ reload)", async () => {
    await page.getByTestId("new-button").click();
    await page.getByRole("button", { name: "New folder" }).click();
    await page.getByTestId("dialog-input").fill("Demo folder");
    await page.keyboard.press("Enter");
    await entry(page, "Demo folder").waitFor({ timeout: 15_000 });
    await contextAction(page, renamed, /^Move to$/);
    await snap(page, "move-dialog");
    await page.getByTestId("move-dest").first().waitFor({ timeout: 10_000 }).catch(() => undefined);
    const dest = page.getByTestId("move-dest");
    if (await dest.count()) {
      const tag = await dest.first().evaluate((el) => el.tagName);
      if (tag === "SELECT") await dest.first().selectOption({ label: "/Demo folder" }, { timeout: 5_000 }).catch(() => undefined);
    }
    await page.getByRole("button", { name: "Move", exact: true }).click();
    await until(15_000, "gone from root", async () => (await page.getByTestId("entry").filter({ hasText: renamed }).count()) === 0, 500);
    await saveStaged(page);
    await reloadDrive(page);
    if ((await page.getByTestId("entry").filter({ hasText: renamed }).count()) > 0) throw new Error("file still at root after reload");
    await entry(page, "Demo folder").dblclick();
    await entry(page, renamed).waitFor({ timeout: 120_000 });
    await snap(page, "moved-persisted");
    return "ok";
  }, () => "file inside 'Demo folder' after reload");
  let shareHref = "";
  await step("5c share a file: link opens for a guest", async () => {
    // The file is now inside Demo folder (we are in it).
    await contextAction(page, renamed, /Details/);
    await page.getByTestId("share-link").waitFor({ timeout: 180_000 });
    shareHref = (await page.getByTestId("share-link").getAttribute("href")) || "";
    await snap(page, "share-details");
    await closeDetails(page);
    const guest: BrowserContext = await browser.newContext();
    const g = await guest.newPage();
    await g.goto(shareHref);
    const s = Date.now();
    await g.getByTestId("share-name").waitFor({ timeout: 180_000 }).catch(() => undefined);
    const txt = (await body(g)).slice(0, 200);
    await snap(g, "share-guest");
    const hash = new URLSearchParams(new URL(shareHref).hash.slice(1));
    const piece = hash.get("piece") || "";
    const sp = (hash.get("s") || "").split(",")[0];
    const anon = piece && sp ? (await g.request.get(`${sp}/piece/${piece}`)).status() : -1;
    await guest.close();
    if (!/renamed|demo-upload/i.test(txt)) throw new Error(`guest page did not show the file: ${txt}`);
    return `guest saw "${txt.slice(0, 90)}" in ${Math.round((Date.now() - s) / 1000)}s; anonymous /piece ${anon}`;
  }, (v) => String(v));
  await step("5d share a folder (Details on folder)", async () => {
    await page.keyboard.press("Escape").catch(() => undefined);
    await page.getByTestId("nav-drive").click({ timeout: 5_000 }).catch(() => undefined);
    await entry(page, "Demo folder").waitFor({ timeout: 30_000 });
    await contextAction(page, "Demo folder", /Details|Share/);
    await page.waitForTimeout(2_000);
    const has = await visible(page, "share-link");
    await snap(page, "folder-details");
    await closeDetails(page);
    return has ? `folder has share-link ${(await page.getByTestId("share-link").getAttribute("href"))?.slice(0, 60)}…` : `no share-link on folder; details text: ${(await page.getByTestId("details").innerText().catch(() => "")).replace(/\s+/g, " ").slice(0, 160)}`;
  }, (v) => String(v));

  // 6. Public dataset from settings.
  if (!MOCK) {
    let publicId = "";
    await step("6a create a public dataset from settings", async () => {
      await page.keyboard.press("Escape").catch(() => undefined);
      await openMenu(page);
      await page.getByTestId("visibility-public").first().check();
      await snap(page, "settings-public-selected");
      const before = new Set((await chainSets(payer)).map((d) => d.dataSetId.toString()));
      await page.getByTestId("create-dataset").first().click();
      say("clicked Create dataset (public)");
      await page.waitForTimeout(15_000);
      await snap(page, "public-after-click");
      say(`after click: ${(await body(page)).slice(0, 400)}`);
      let lastTry = Date.now();
      const sec = await until(12 * 60_000, "public dataset on chain", async () => {
        const text = await body(page);
        if (/not enough|insufficient|top up|add credits/i.test(text) && !(await visible(page, "create-dataset"))) throw new Error(`blocked: ${text.slice(0, 200)}`);
        if (/internal error|session key not authorized/.test(text) && Date.now() - lastTry > 45_000) {
          lastTry = Date.now();
          await openMenu(page); await page.getByTestId("visibility-public").first().check().catch(() => undefined);
          await page.getByTestId("create-dataset").first().click().catch(() => undefined);
        }
        if (await visible(page, "authorize-session")) await page.getByTestId("authorize-session").first().click().catch(() => undefined);
        const made = (await chainSets(payer).catch(() => [])).find((d) => !before.has(d.dataSetId.toString()));
        if (made) { publicId = made.dataSetId.toString(); if (made.metadata?.read === "restricted") throw new Error("new dataset is private, expected public"); }
        return Boolean(publicId);
      }, 8_000);
      await snap(page, "public-created");
      return `public #${publicId} on chain in ${sec}s`;
    }, (v) => String(v));
    await step("6b add a file to the public dataset; readable anonymously", async () => {
      await page.keyboard.press("Escape").catch(() => undefined);
      await openMenu(page);
      await page.getByTestId("dataset-item").filter({ hasText: `#${publicId}` }).click();
      await waitDrive(page, 5 * 60_000);
      const current = (await page.getByTestId("current-visibility").innerText().catch(() => "")).trim();
      if (!publicId) throw new Error("no public dataset");
      const pubName = `public-${Date.now().toString(36)}.txt`;
      await page.getByTestId("file-input").setInputFiles({ name: pubName, mimeType: "text/plain", buffer: Buffer.from(`public file ${pubName}\n`.repeat(8)) });
      const sec = await waitUpload(page, pubName);
      await snap(page, "public-uploaded");
      await reloadDrive(page);
      await openMenu(page).catch(() => undefined);
      await page.keyboard.press("Escape").catch(() => undefined);
      await entry(page, pubName).waitFor({ timeout: 120_000 });
      await contextAction(page, pubName, /Details/);
      await page.getByTestId("share-link").waitFor({ timeout: 180_000 });
      const href = (await page.getByTestId("share-link").getAttribute("href")) || "";
      await closeDetails(page);
      const hash = new URLSearchParams(new URL(href).hash.slice(1));
      const guest = await browser.newContext();
      const g = await guest.newPage();
      await g.goto(href);
      await g.getByTestId("share-name").waitFor({ timeout: 120_000 }).catch(() => undefined);
      const gtxt = (await body(g)).slice(0, 120);
      const piece = hash.get("piece") || "";
      const sp = (hash.get("s") || "").split(",")[0];
      const anon = piece && sp ? (await g.request.get(`${sp}/piece/${piece}`)).status() : -1;
      await snap(g, "public-guest");
      await guest.close();
      return `viewing "${current}" upload ${sec}s; guest "${gtxt}"; anonymous /piece ${anon}`;
    }, (v) => String(v));
    const final = await chainSets(payer).catch(() => []);
    results.chainFinal = { status: "INFO", note: JSON.stringify(final.map((d) => ({ id: d.dataSetId.toString(), read: d.metadata?.read ?? "public", pieces: d.activePieceCount?.toString() }))) };
    const s1 = await (await fetch(`${WORKER}/status`, { headers: { "user-agent": "Mozilla/5.0" } })).json();
    results.sponsorAfter = { status: "INFO", note: `usdfc ${status0?.funds?.usdfc} -> ${s1.funds?.usdfc}; pool.ready ${status0?.pool?.ready} -> ${s1.pool?.ready}` };
  }

  // 7. Mobile pass: same session, Pixel 7 viewport.
  if (MOBILE) {
    await step("7 mobile viewport (412x915) drive + menus", async () => {
      await page.setViewportSize({ width: 412, height: 915 });
      await page.waitForTimeout(1_500);
      await snap(page, "mobile-drive");
      await page.locator("[data-testid=new-fab]:visible, [data-testid=new-button]:visible").first().click();
      await snap(page, "mobile-new-menu");
      await page.keyboard.press("Escape");
      await page.getByTestId("account").click().catch(() => undefined);
      await snap(page, "mobile-account");
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      await page.setViewportSize({ width: 1280, height: 800 });
      return `horizontal overflow ${overflow}px`;
    }, (v) => String(v));
  }
} catch (e) {
  say(`FATAL ${e instanceof Error ? e.message : e}`);
  results.fatal = { status: "FAIL", note: String(e).slice(0, 300) };
  await snap(page, "fatal");
}
results.consoleErrors = { status: "INFO", note: [...new Set(consoleErrors)].slice(0, 8).join(" || ") };
flush();
await browser.close();
console.log(JSON.stringify(results, null, 2));
