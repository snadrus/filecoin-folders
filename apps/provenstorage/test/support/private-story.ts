// Live private-folder story for a sponsored (passkey) account: create, upload, share, guest opens, delete, terminate.
import type { Browser, Page } from "@playwright/test";
import { assertCalibrationShareUrl, newLiveContext } from "./live-browser.js";
import { confirmedDatasetIdsFromStorage } from "../../src/copies.js";

const RPC = "https://api.calibration.node.glif.io/rpc/v1";

export interface StoryIO {
  page: Page;
  browser: Browser;
  say: (msg: string) => void;
  snap: (p: Page, name: string) => Promise<string>;
  steps: Record<string, unknown>;
  payer: string;
  credentials: unknown[];
  site: string;
}

const visible = async (p: Page, testId: string) => p.getByTestId(testId).first().isVisible().catch(() => false);

async function openMenu(p: Page) {
  await p.keyboard.press("Escape").catch(() => undefined);
  if (!(await visible(p, "account-menu"))) await p.getByTestId("account").click().catch(() => undefined);
  await p.getByTestId("account-menu").waitFor({ timeout: 30_000 });
}

async function waitFor(p: Page, ms: number, label: string, fn: () => Promise<boolean>, every = 3_000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (await fn()) return Math.round((Date.now() - t0) / 1000);
    await p.waitForTimeout(every);
  }
  throw new Error(`timeout: ${label}`);
}

async function datasetsOnChain(payer: string) {
  const { Synapse } = await import("@filoz/synapse-sdk");
  const { calibration } = await import("@filoz/synapse-core/chains");
  const { createPublicClient, custom, http } = await import("viem");
  const client = createPublicClient({ transport: http(RPC) });
  const transport = custom({ request: (args: { method: string; params?: unknown }) => client.request(args as never) });
  const synapse = Synapse.create({ account: payer as `0x${string}`, chain: calibration as never, transport, source: "fifolders" } as never);
  return (await synapse.storage.findDataSets({ address: payer as `0x${string}` })) as Array<{ dataSetId: bigint; pdpEndEpoch: bigint; isLive: boolean; metadata?: Record<string, string>; activePieceCount?: bigint }>;
}

type ListedDataset = { dataSetId: bigint; pdpEndEpoch?: bigint; isLive?: boolean; metadata?: Record<string, string> };

/** Live private data set already bound to the account (pool placeholder after Stripe). */
export function pickAdoptedPrivateDataset(datasets: ListedDataset[]): string | undefined {
  const live = datasets.filter((d) => d.isLive !== false && !((d.pdpEndEpoch ?? 0n) > 0n));
  const priv = live.find((d) => d.metadata?.read === "restricted");
  return priv?.dataSetId.toString();
}

export async function runPrivateStory(io: StoryIO): Promise<void> {
  const { page, say, snap, steps } = io;
  page.on("dialog", (d) => void d.accept());
  const listed = await datasetsOnChain(io.payer);
  const before = new Set(listed.map((d) => d.dataSetId.toString()));

  // 1. Use the pool's pre-made private data set when present. A second POST /dataset can 402 on ~1 USDFC.
  let id = pickAdoptedPrivateDataset(listed) ?? "";
  let secCreate = 0;
  if (id) {
    say(`adopting existing private dataset #${id} (no second create)`);
  } else {
    await openMenu(page);
    if (!(await page.getByTestId("create-dataset").first().isVisible().catch(() => false)) && (await page.getByTestId("tools-toggle").first().isVisible().catch(() => false))) await page.getByTestId("tools-toggle").click();
    await page.getByTestId("create-dataset").first().click();
    say("clicked create-dataset (private is the default)");
    let lastTry = Date.now();
    secCreate = await waitFor(page, 12 * 60_000, "private dataset on chain", async () => {
      const text = (await page.locator("body").innerText().catch(() => "")).replace(/\s+/g, " ");
      if (/can't make an encryption key|Dataset was not created|not allowed|Out of storage credit/.test(text)) throw new Error(`create refused: ${text.slice(0, 300)}`);
      if (/session key not authorized|internal error/.test(text) && Date.now() - lastTry > 45_000) {
        lastTry = Date.now();
        say(`create failed transiently (${/internal error/.test(text) ? "internal error" : "session key race"}); clicking again`);
        await openMenu(page);
        await page.getByTestId("create-dataset").first().click().catch(() => undefined);
      }
      const now = await datasetsOnChain(io.payer).catch(() => []);
      const made = now.find((d) => !before.has(d.dataSetId.toString()) && d.metadata?.read === "restricted");
      if (made) id = made.dataSetId.toString();
      return Boolean(made);
    }, 10_000);
  }
  const meta = (await datasetsOnChain(io.payer)).find((d) => d.dataSetId.toString() === id)?.metadata ?? {};
  steps.privateCreate = { ok: true, adopted: Boolean(pickAdoptedPrivateDataset(listed)), datasetId: id, seconds: secCreate, metadataKeys: Object.keys(meta).sort(), read: meta.read };
  say(`private dataset #${id} ${pickAdoptedPrivateDataset(listed) ? "adopted" : "created"} in ${secCreate}s; keys ${Object.keys(meta).sort().join(",")}`);

  // 2. Open it. Reload in this same browser context so the virtual authenticator keeps PRF
  // (a new process / addCredential does not). Real users also reload this way.
  await page.reload({ waitUntil: "networkidle" });
  await waitFor(page, 120_000, "signed in after reload", async () => {
    for (const t of ["passkey-continue", "passkey-existing"]) if (await visible(page, t)) await page.getByTestId(t).first().click().catch(() => undefined);
    return visible(page, "account");
  });
  if (await visible(page, "retry-load")) {
    say("load still pending after reload; clicking Retry");
    await page.getByTestId("retry-load").first().click().catch(() => undefined);
  }
  await openMenu(page);
  const item = page.getByTestId("dataset-item").filter({ hasText: `#${id}` });
  await item.waitFor({ timeout: 120_000 });
  const badge = await item.getByTestId("dataset-visibility").getAttribute("data-visibility");
  await item.click();
  await waitFor(page, 5 * 60_000, "private dataset open", async () => {
    if (await visible(page, "open-drive")) await page.getByTestId("open-drive").click().catch(() => undefined);
    const openId = (await page.getByTestId("open-dataset").getAttribute("data-dataset-id").catch(() => "")) || "";
    const reading = /Reading your folders from Filecoin/i.test((await page.locator("body").innerText().catch(() => "")).replace(/\s+/g, " "));
    return openId === id && !(await visible(page, "drive-loading")) && !reading;
  });
  await openMenu(page);
  const current = (await page.getByTestId("dataset-visibility").first().innerText().catch(() => "")).trim();
  await snap(page, "private-open");
  steps.privateOpen = { ok: badge === "private" && /Private/.test(current), badge, current };
  if (!/Private/.test(current)) throw new Error(`current dataset not shown private: ${current}`);
  await page.keyboard.press("Escape").catch(() => undefined);

  // 3. Upload an encrypted file.
  await page.getByTestId("nav-drive").click().catch(() => undefined);
  const name = `private-${Date.now()}.txt`;
  const body = `only people with the link can read this ${name}`;
  await page.getByTestId("file-input").setInputFiles({ name, mimeType: "text/plain", buffer: Buffer.from(`${body}\n`) });
  const secUpload = await waitFor(page, 15 * 60_000, "upload saved", async () => {
    const entry = (await page.getByTestId("entry").filter({ hasText: name }).count()) > 0;
    const uploads = await page.getByTestId("upload-panel").innerText().catch(() => "");
    const busy = !/upload(s)? complete/i.test(uploads) || (await page.locator(".upload-row[data-status=uploading]").count()) > 0;
    const err = (await page.locator("[data-testid=activity-item][data-status=error]").count()) > 0;
    if (err) throw new Error(`upload error: ${(await page.getByTestId("activity").innerText().catch(() => "")).slice(0, 300)}`);
    return entry && !busy;
  }, 5_000);
  await snap(page, "private-uploaded");
  steps.txlogAfterUpload = await page.locator("[data-testid=activity-item]").evaluateAll((els) => els.map((el) => `${(el as HTMLElement).dataset.status}:${el.textContent?.replace(/\s+/g, " ").trim().slice(0, 120)}`)).catch(() => []);
  const stored = await page.evaluate(() => Object.entries(localStorage));
  const copyIds = confirmedDatasetIdsFromStorage(stored);
  if (copyIds.length && !copyIds.includes(id)) throw new Error(`upload landed in dataset #${copyIds.join(",")} not the open #${id}`);
  steps.privateUpload = { ok: true, file: name, seconds: secUpload, datasetId: id, copyDatasetIds: copyIds };
  say(`uploaded ${name} in ${secUpload}s (dataset #${id}${copyIds.length ? `, copies ${copyIds.join(",")}` : ""})`);

  // 4. Share link; a guest (fresh browser, no account) opens it.
  const entry = page.getByTestId("entry").filter({ hasText: name }).first();
  await entry.click({ button: "right" });
  await page.getByRole("button", { name: /Details/ }).first().click();
  const link = page.getByTestId("share-link");
  await link.waitFor({ timeout: 180_000 });
  const href = (await link.getAttribute("href"))!;
  const shareUrl = assertCalibrationShareUrl(href, io.site);
  await snap(page, "private-share");
  await page.keyboard.press("Escape").catch(() => undefined);
  await page.locator("[data-action=close-details], [aria-label=Close]").first().click({ timeout: 3_000 }).catch(() => undefined);
  // Same #114 network settings as the main context — a bare newContext()
  // inherits host-resolver-rules but not the egress proxy (r5s guest share).
  const guest = await newLiveContext(io.browser);
  const g = await guest.newPage();
  await g.goto(shareUrl.href);
  await g.getByTestId("share-preview").filter({ hasText: body }).waitFor({ timeout: 180_000 });
  await snap(g, "private-guest");
  const hash = new URLSearchParams(new URL(href).hash.slice(1));
  const piece = hash.get("piece") || "";
  const sp = (hash.get("s") || "").split(",")[0];
  const anon = piece && sp ? (await g.request.get(`${sp}/piece/${piece}`)).status() : -1;
  const noGrant = piece && sp ? (await g.request.get(`${sp}/download/${piece}`)).status() : -1;
  await guest.close();
  steps.privateShare = { ok: true, link: href.replace(/#.*/, "#…"), guestOpened: true, anonymousPiece: anon, downloadWithoutGrant: noGrant, hasQuery: new URL(href).search !== "" };
  say(`guest opened the link; anonymous /piece/ ${anon}, /download/ without grant ${noGrant}`);
  if (anon === 200) throw new Error("private piece readable anonymously");

  // 5. Delete the file forever (schedules the piece removal with the session key).
  const openContext = async (action: RegExp) => {
    await page.getByTestId("entry").filter({ hasText: name }).first().click({ button: "right" });
    const menu = page.getByTestId("context-menu");
    await menu.waitFor({ timeout: 10_000 });
    await page.evaluate(() => Promise.all((document.querySelector("[data-testid=context-menu]")?.getAnimations() ?? []).map((a) => a.finished.catch(() => undefined))));
    await menu.getByRole("button", { name: action }).click();
    await menu.waitFor({ state: "hidden", timeout: 10_000 }).catch(() => undefined);
  };
  await openContext(/Move to trash/);
  await page.getByTestId("nav-trash").click();
  await page.getByTestId("entry").filter({ hasText: name }).first().waitFor({ timeout: 30_000 });
  await openContext(/Delete forever/);
  await waitFor(page, 30_000, "Save changes after Delete forever", async () => visible(page, "save-changes"), 500);
  // Trash and Delete forever are staged edits: Save commits them and schedules the released piece's removal.
  await snap(page, "private-delete-staged");
  await page.getByTestId("save-changes").click({ timeout: 60_000 });
  say("saved the delete");
  await page.waitForTimeout(5_000);
  await snap(page, "private-delete-saved");
  let lastDump = 0;
  try {
  let removal: Record<string, unknown> | null = null;
  const secRemove = await waitFor(page, 6 * 60_000, "piece removal confirmed", async () => {
    const records = await page.evaluate(() => Object.entries(localStorage).filter(([k]) => /remov/i.test(k)).map(([k, v]) => [k, v] as const));
    for (const [, v] of records) {
      try {
        const parsed = JSON.parse(v) as Record<string, Record<string, { confirmed?: boolean; transactionHash?: string }>>;
        for (const [pieceCid, byDataset] of Object.entries(parsed)) {
          const hit = byDataset?.[id];
          if (hit?.confirmed && hit.transactionHash) removal = { pieceCid, ...hit };
        }
      } catch {
        /* not ours */
      }
    }
    if (!removal && Date.now() - lastDump > 60_000) {
      lastDump = Date.now();
      const keys = await page.evaluate(() => Object.keys(localStorage).filter((k) => /copies|copy|removal|checkpoint|replic/i.test(k)).map((k) => `${k}=${(localStorage.getItem(k) || "").slice(0, 300)}`));
      say(`removal records so far: ${JSON.stringify(records).slice(0, 300)}; storage ${JSON.stringify(keys).slice(0, 900)}; body ${(await page.locator("body").innerText().catch(() => "")).replace(/\s+/g, " ").slice(0, 300)}`);
    }
    return Boolean(removal);
  }, 5_000);
  await snap(page, "private-deleted");
  steps.privateDelete = { ok: true, seconds: secRemove, ...(removal ?? {}) };
  say(`piece removal confirmed in ${secRemove}s: ${JSON.stringify(removal)}`);
  } catch (error) {
    steps.privateDelete = { ok: false, error: error instanceof Error ? error.message : String(error) };
    say(`DELETE STEP FAILED (continuing to terminate): ${(steps.privateDelete as { error: string }).error}`);
    await snap(page, "private-delete-failed");
  }

  // 6. Terminate the private dataset from the account menu.
  await openMenu(page);
  const term = page.getByTestId("terminate-dataset");
  await term.waitFor({ timeout: 60_000 });
  const label = await term.innerText();
  if (!label.includes(`#${id}`)) throw new Error(`terminate button targets ${label}, expected #${id}`);
  await term.click();
  const secTerm = await waitFor(page, 10 * 60_000, "terminated on chain", async () => {
    const d = (await datasetsOnChain(io.payer).catch(() => [])).find((x) => x.dataSetId.toString() === id);
    return Boolean(d && (d.pdpEndEpoch > 0n || d.isLive === false));
  }, 10_000);
  await snap(page, "private-terminated");
  const after = (await datasetsOnChain(io.payer)).find((x) => x.dataSetId.toString() === id);
  steps.privateTerminate = { ok: true, seconds: secTerm, pdpEndEpoch: after?.pdpEndEpoch?.toString(), isLive: after?.isLive };
  say(`dataset #${id} terminated in ${secTerm}s (pdpEndEpoch ${after?.pdpEndEpoch})`);
}

/** Same passkey on an authenticator without PRF: create falls back to a public dataset with a notice, no hard fail. */
export async function runNoPrfRefusal(io: StoryIO): Promise<void> {
  const ctx = await newLiveContext(io.browser);
  const p = await ctx.newPage();
  const cdp = await ctx.newCDPSession(p);
  await cdp.send("WebAuthn.enable");
  const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true, hasPrf: false },
  } as never);
  for (const credential of io.credentials) await cdp.send("WebAuthn.addCredential", { authenticatorId, credential } as never);
  const datasetCalls: string[] = [];
  p.on("request", (r) => {
    if (/\/dataset$/.test(new URL(r.url()).pathname)) datasetCalls.push(r.method());
  });
  await p.goto(io.site, { waitUntil: "networkidle" });
  await waitFor(p, 120_000, "signed in (no PRF)", async () => {
    for (const t of ["passkey-continue", "passkey-existing"]) if (await visible(p, t)) await p.getByTestId(t).first().click().catch(() => undefined);
    return visible(p, "account");
  });
  await openMenu(p);
  await p.getByTestId("create-dataset").first().click();
  let text = "";
  await waitFor(p, 5 * 60_000, "public fallback notice", async () => {
    text = (await p.locator("body").innerText()).replace(/\s+/g, " ");
    if (await visible(p, "authorize-session")) await p.getByTestId("authorize-session").first().click().catch(() => undefined);
    return (await visible(p, "private-fallback-notice")) || /can't encrypt private folders/.test(text);
  });
  await io.snap(p, "no-prf-fallback");
  const message = ((await p.getByTestId("private-fallback-notice").textContent().catch(() => "")) || "").replace(/\s+/g, " ").trim();
  const publicOk = /public/i.test(message) && (await visible(p, "connect-full-wallet"));
  io.steps.noPrf = { ok: publicOk, message, sponsorDatasetCalls: datasetCalls.length, fallback: true };
  io.say(`no-PRF passkey fell back to public: "${message}" (sponsor /dataset calls: ${datasetCalls.length})`);
  await ctx.close();
}
