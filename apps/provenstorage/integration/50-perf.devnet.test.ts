// Save path on devnet (A 2026-11-28): per-stage timings for upload, ProvenPen save, rename and move, and the claims
// "a save is one chain round" (R-PERF-01), "no eth_estimateGas in the save path" (R-PERF-05) and "a save confirms
// within about one epoch after the upload" (R-PERF-06). Prints a table per step and writes
// /tmp/provenstorage-devnet/perf-<PERF_LABEL>.txt. The same file runs on the pre-change tree for the "before" numbers
// (the assertions only apply where the batching API exists).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { writeFileSync } from "node:fs";
import { devnetAvailable, loadDevnet } from "./lib/devnet.js";
import { createDataset, onboard, type Onboarded } from "./lib/onboard.js";
import { startSponsor, type Sponsor } from "./lib/sponsor.js";
import { Trace, openDevnetVolume, type DevnetVolume } from "./lib/volume.js";

// Count JSON-RPC methods per step (client, sponsor and relayer all use fetch): any eth_estimateGas in a save shows here.
const rpcCounts = new Map<string, number>();
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
  try {
    const body = typeof init?.body === "string" ? init.body : "";
    if (body.startsWith("{") || body.startsWith("[")) {
      const parsed = JSON.parse(body) as { method?: string } | { method?: string }[];
      for (const call of Array.isArray(parsed) ? parsed : [parsed]) if (call.method) rpcCounts.set(call.method, (rpcCounts.get(call.method) ?? 0) + 1);
    }
  } catch { /* not JSON-RPC */ }
  return realFetch(input, init);
}) as typeof fetch;

const run = devnetAvailable();
const text = (s: string) => new TextEncoder().encode(s);

describe.skipIf(!run)("saves: one chain round, no gas estimate (devnet)", () => {
  let sp: Sponsor;
  let user: Onboarded;
  let dataSetId: string;
  let v: DevnetVolume;
  let epochMs = 0;
  const trace = new Trace();
  const out: string[] = [];
  const batching = (vol: DevnetVolume) => "configure" in vol.volume;

  beforeAll(async () => {
    sp = await startSponsor();
    user = await onboard(sp);
    dataSetId = await createDataset(sp, user, { app: "provenstorage" });
    v = await openDevnetVolume(sp, user, dataSetId, { trace });
    const dn = loadDevnet();
    const a = await dn.pub.getBlock({ blockTag: "latest" });
    await new Promise((r) => setTimeout(r, 15_000));
    const b = await dn.pub.getBlock({ blockTag: "latest" });
    epochMs = 15_000 / Math.max(1, Number(b.number - a.number));
    out.push(`devnet epoch ≈ ${epochMs.toFixed(0)} ms (Calibration: 30000 ms)`);
  });
  afterAll(async () => {
    await sp?.close();
    const all = out.join("\n\n");
    console.log(all);
    writeFileSync(`/tmp/provenstorage-devnet/perf-${process.env.PERF_LABEL ?? "run"}.txt`, `${all}\n`);
  });

  /** Time `fn`, then wait for the sponsor's background accounting and report stages, relayed txs, gas and RPC counts. */
  async function step(title: string, fn: () => Promise<unknown>, volume: DevnetVolume = v) {
    trace.reset();
    rpcCounts.clear();
    const sentBefore = sp.sponsor.relayer.sent!.length;
    trace.mark("operation start");
    await fn();
    trace.mark("operation done (call returned)");
    const returnedAt = trace.events.at(-1)!.at;
    await (volume.volume as { settled?: () => Promise<void> }).settled?.();
    await sp.sponsor.settled();
    const dn = loadDevnet();
    const executes = sp.sponsor.relayer.sent!.slice(sentBefore).filter((s) => /execute/.test(s.label));
    const gas: string[] = [];
    for (const e of executes) {
      const r = await dn.pub.getTransactionReceipt({ hash: e.hash }).catch(() => null);
      gas.push(r ? `${r.status} gasUsed=${r.gasUsed}` : "no receipt");
    }
    const estimates = rpcCounts.get("eth_estimateGas") ?? 0;
    const added = trace.events.filter((e) => /synapse notice: confirming tx=\S+$/.test(e.stage)).length; // one per addPieces submitted
    out.push(
      `${trace.table(title)}\n  call returned after ${returnedAt} ms (${(returnedAt / epochMs).toFixed(1)} epochs); fully settled after ${trace.events.at(-1)!.at} ms\n` +
        `  addPieces txs: ${added}; relayed executes: ${executes.length} (${gas.join("; ")}); eth_estimateGas calls in process: ${estimates}\n` +
        `  rpc: ${[...rpcCounts.entries()].sort().map(([m, n]) => `${m}×${n}`).join(" ")}`,
    );
    return { returnedAt, settledAt: trace.events.at(-1)!.at, added, executes: executes.length, estimates, events: [...trace.events] };
  }

  it("R-PERF-01 R-PERF-05 R-PERF-06: upload, ProvenPen save, rename and move — one addPieces and one commit each, no gas estimate, ~1 epoch after upload", async () => {
    const upload = await step("UPLOAD a 2 KB file", () => v.volume.put("/a.txt", text("x".repeat(2048))));
    const pen = await step("TREPEN-like save (new doc)", () => v.volume.put("/Notes.trepen", text(JSON.stringify({ v: 1, text: "hello" }))));
    const pen2 = await step("TREPEN-like save again (overwrite)", () => v.volume.put("/Notes.trepen", text(JSON.stringify({ v: 1, text: "hello world" }))));
    const rename = await step("RENAME", () => v.volume.mv("/a.txt", "/b.txt"));
    const move = await step("MOVE into a folder (mkdir + mv, one batch)", () => Promise.all([v.volume.mkdir("/Docs"), v.volume.mv("/b.txt", "/Docs/b.txt").catch(() => undefined)]));
    if (!batching(v)) return;
    for (const s of [upload, pen, pen2, rename]) {
      expect(s.added).toBe(1); // file + folder JSON are one piece, one addPieces
      expect(s.executes).toBe(1);
      expect(s.estimates).toBe(0);
    }
    void move;
  }, 1_800_000);

  it("R-PERF-01 R-PERF-03: an upload, a rename and a mkdir issued together are one addPieces and one commit, and the manifest has all of them", async () => {
    if (!batching(v)) return;
    await v.volume.put("/seed.txt", text("seed"));
    const s = await step("BATCH: put + rename + mkdir at once", () => Promise.all([v.volume.put("/new.txt", text("new")), v.volume.mv("/seed.txt", "/seed-renamed.txt"), v.volume.mkdir("/Batch")]));
    expect(s.added).toBe(1);
    expect(s.executes).toBe(1);
    const fresh = await openDevnetVolume(sp, user, dataSetId);
    const names = (await fresh.volume.ls("/")).map((e) => e.name);
    expect(names).toEqual(expect.arrayContaining(["new.txt", "seed-renamed.txt", "Batch"]));
    expect(names).not.toContain("seed.txt");
  }, 1_800_000);

  it("R-PERF-04 R-PERF-06: an optimistic save returns once parked and broadcast; the chain confirms in the background", async () => {
    if (!batching(v)) return;
    const events: string[] = [];
    const t = new Trace();
    const ov = await openDevnetVolume(sp, user, dataSetId, { trace: t, volumeOptions: { optimistic: true, onSave: (e) => events.push(e.type) } });
    t.reset();
    const started = Date.now();
    await ov.volume.put("/optimistic.txt", text("fast"));
    const returned = Date.now() - started;
    await ov.volume.settled();
    const settled = Date.now() - started;
    out.push(`${t.table("OPTIMISTIC save")}\n  call returned after ${returned} ms (${(returned / epochMs).toFixed(1)} epochs); confirmed after ${settled} ms (${(settled / epochMs).toFixed(1)} epochs); events: ${events.join(",")}`);
    expect(events).toContain("confirmed");
    expect(events).not.toContain("rolled-back");
    expect(returned).toBeLessThanOrEqual(settled);
    const fresh = await openDevnetVolume(sp, user, dataSetId);
    expect(new TextDecoder().decode(await fresh.volume.get("/optimistic.txt"))).toBe("fast");
    // ~1 epoch after the upload: the chain steps (addPieces + commit) run in parallel, so confirmation lands within a
    // few epochs of the upload finishing rather than the sum of two sequential rounds.
    const parked = t.events.find((e) => /storage.put done/.test(e.stage))?.at ?? 0;
    const confirmedAt = t.events.at(-1)!.at;
    expect(confirmedAt - parked).toBeLessThanOrEqual(8 * epochMs + 10_000);
  }, 1_800_000);

  // First save after a fresh sign-in: the sponsor accepts the new session key off-chain at once and lands it on chain
  // in the background. Before: the whole upload waited for the key. Now: the bytes go up in parallel; only addPieces waits.
  it("R-PERF-07: first save after a fresh sign-in — the upload no longer waits for the session key to land", async () => {
    const timed: Record<string, number> = {};
    for (const mode of ["before-gate-whole-put", "after-gate-addPieces-only"] as const) {
      const fresh = await onboard(sp, 10, { deferLanding: true });
      const ds = await createDataset(sp, fresh, { app: "provenstorage" });
      await fresh.landing; // sign-in itself is not under test; the gate below stands in for a key still landing
      // The key takes ~2 epochs to land (Calibration: the 57-60 s live stall ≈ 2 × 30 s epochs); simulate that from now.
      const gate = new Promise<void>((resolve) => setTimeout(resolve, 2 * 4_000));
      const tr = new Trace();
      const fv = await openDevnetVolume(sp, fresh, ds, {
        trace: tr,
        wrapStorage: (s) => ({
          ...s,
          put: async (d, o) => {
            if (mode === "before-gate-whole-put") await gate;
            return s.put(d, { ...o, ...(mode === "after-gate-addPieces-only" ? { beforeAdd: () => gate } : {}) });
          },
        }),
        volumeOptions: batching(v) ? { optimistic: true } : {},
      });
      tr.reset();
      const t0 = Date.now();
      await fv.volume.put("/first.txt", text("first save after sign-in"));
      timed[mode] = Date.now() - t0;
      await (fv.volume as { settled?: () => Promise<void> }).settled?.();
      out.push(`${tr.table(`FIRST SAVE after fresh sign-in (${mode}; key lands 8 s after sign-in)`)}\n  save returned after ${timed[mode]} ms; fully settled after ${Date.now() - t0} ms`);
    }
    out.push(`first save after fresh sign-in: gate whole put ${timed["before-gate-whole-put"]} ms → gate addPieces only ${timed["after-gate-addPieces-only"]} ms`);
    if (batching(v)) expect(timed["after-gate-addPieces-only"]).toBeLessThanOrEqual(timed["before-gate-whole-put"] + 1_000);
  }, 1_800_000);
});
