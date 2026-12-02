// GEL-11 live check (Calibration, reused paid account): fresh-context passkey sign-in vs plain reload.
// Times: sign-in -> drive ready, /execute latency+status, write while the key is still landing, reload -> drive ready.
import { writeFileSync } from "node:fs";
import { chromium, type Page } from "@playwright/test";

const SITE = "https://provenstorage.scionbase.ai";
const WORKER = "https://fast.scionbase.ai";
const OUT = process.env.DEMO_OUT || "/workspace/fil-gasless/demo-check/gel11";
const CREDS = process.env.DEMO_RESUME!;
const t0 = Date.now();
const say = (m: string) => console.log(`[gel11 +${((Date.now() - t0) / 1000).toFixed(1)}s] ${m}`);
const visible = (p: Page, id: string) => p.getByTestId(id).first().isVisible().catch(() => false);
const body = async (p: Page) => (await p.locator("body").innerText().catch(() => "")).replace(/\s+/g, " ");
const out: Record<string, unknown> = {};
const snap = (p: Page, n: string) => p.screenshot({ path: `${OUT}/${n}.png` }).catch(() => undefined);

const browser = await chromium.launch({ args: ["--no-sandbox", "--disable-dev-shm-usage"] });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
const page = await ctx.newPage();
const calls: { path: string; status: number; ms: number; at: number; text: string }[] = [];
const started = new Map<string, number>();
page.on("request", (r) => { if (r.url().startsWith(WORKER) && r.method() === "POST") started.set(r.url() + r.postData()?.length, Date.now()); });
page.on("response", async (r) => {
  if (!r.url().startsWith(WORKER) || r.request().method() !== "POST") return;
  const s = started.get(r.url() + r.request().postData()?.length) ?? Date.now();
  calls.push({ path: new URL(r.url()).pathname, status: r.status(), ms: Date.now() - s, at: Math.round((Date.now() - t0) / 1000), text: (await r.text().catch(() => "")).slice(0, 120) });
});
page.on("dialog", (d) => void d.accept());
const cdp = await ctx.newCDPSession(page);
await cdp.send("WebAuthn.enable");
const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", {
  options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true, hasPrf: true },
} as never);
const saved = JSON.parse((await import("node:fs")).readFileSync(CREDS, "utf8")) as { credentials: Array<Record<string, unknown>> };
for (const credential of saved.credentials) await cdp.send("WebAuthn.addCredential", { authenticatorId, credential } as never);

const driveReady = async (p: Page) => (await visible(p, "file-input")) && !(await visible(p, "drive-loading")) && !(await visible(p, "drive-pending")) && !(await visible(p, "setup"));
let lastPk = 0;
async function waitDrive(p: Page, ms = 6 * 60_000): Promise<number> {
  const s = Date.now();
  while (Date.now() - s < ms) {
    if (await driveReady(p)) return (Date.now() - s) / 1000;
    if (Date.now() - lastPk > 8_000) for (const t of ["passkey-continue", "passkey-existing"]) if (await visible(p, t)) { lastPk = Date.now(); await p.getByTestId(t).first().click().catch(() => undefined); break; }
    if (await visible(p, "authorize-session")) await p.getByTestId("authorize-session").first().click().catch(() => undefined);
    if (await visible(p, "open-drive")) await p.getByTestId("open-drive").click().catch(() => undefined);
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error("drive not ready: " + (await body(p)).slice(0, 300));
}
const sessionKey = () => page.evaluate(() => Object.entries(localStorage).filter(([k]) => /fifolders:session:/.test(k)).map(([k, v]) => `${k}=${v.slice(0, 60)}`));

try {
  // A. fresh context sign-in
  await page.goto(SITE, { waitUntil: "networkidle" });
  await page.getByTestId("chain-calibration").click().catch(() => undefined);
  const tA = Date.now();
  out.freshSignInToDriveSec = await waitDrive(page);
  say(`fresh sign-in -> drive ready ${out.freshSignInToDriveSec}s (since click ${(Date.now() - tA) / 1000}s)`);
  await snap(page, "01-fresh-drive");
  out.afterFreshCalls = calls.slice();
  out.stored = await sessionKey();
  // B. write while the key may still be landing
  const name = `gel11-${Date.now()}.txt`;
  const tU = Date.now();
  await page.getByTestId("file-input").setInputFiles({ name, mimeType: "text/plain", buffer: Buffer.from(`gel11 ${name}\n`.repeat(8)) });
  const upDeadline = Date.now() + 9 * 60_000;
  let upErr = "";
  while (Date.now() < upDeadline) {
    const there = (await page.getByTestId("entry").filter({ hasText: name }).count()) > 0;
    const busy = (await page.locator(".upload-row[data-status=uploading]").count()) > 0 || /uploading|waiting/i.test(await page.getByTestId("upload-title").innerText().catch(() => ""));
    if (/failed/i.test(await page.getByTestId("upload-title").innerText().catch(() => ""))) { upErr = (await page.getByTestId("toast").first().innerText().catch(() => "")).slice(0, 200); break; }
    if (there && !busy) break;
    await new Promise((r) => setTimeout(r, 1000));
  }
  out.uploadSec = (Date.now() - tU) / 1000;
  out.uploadError = upErr;
  say(`upload ${upErr ? "FAILED " + upErr : "ok"} in ${out.uploadSec}s`);
  await snap(page, "02-uploaded");
  // C. plain reload, same context
  const keyBefore = await sessionKey();
  const callsBefore = calls.length;
  const tR = Date.now();
  await page.reload({ waitUntil: "domcontentloaded" });
  const rSec = await waitDrive(page);
  out.reloadToDriveSec = rSec;
  out.reloadExecuteCalls = calls.slice(callsBefore).filter((c) => c.path === "/execute").length;
  out.reloadSessionKeyUnchanged = JSON.stringify(keyBefore) === JSON.stringify(await sessionKey());
  say(`reload -> drive ready ${rSec}s, /execute calls on reload: ${out.reloadExecuteCalls}, key unchanged: ${out.reloadSessionKeyUnchanged}`);
  await snap(page, "03-reload-drive");
  // D. second reload after a minute-ish (still no re-auth)
  const callsBefore2 = calls.length;
  await page.reload({ waitUntil: "domcontentloaded" });
  out.reload2ToDriveSec = await waitDrive(page);
  out.reload2ExecuteCalls = calls.slice(callsBefore2).filter((c) => c.path === "/execute").length;
  say(`reload #2 -> drive ready ${out.reload2ToDriveSec}s, /execute ${out.reload2ExecuteCalls}`);
} catch (e) {
  out.error = String(e);
  say("ERROR " + e);
  await snap(page, "error");
}
out.calls = calls;
writeFileSync(`${OUT}/session-check-result.json`, JSON.stringify(out, null, 2));
await browser.close();
