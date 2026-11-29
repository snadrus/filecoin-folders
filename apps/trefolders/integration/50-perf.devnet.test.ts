// Save-path profile on devnet: per-stage timestamps for upload, TrePen save, rename and move.
// Prints a table per operation and writes /tmp/trefolders-devnet/perf-<label>.txt (label from PERF_LABEL).
import { afterAll, beforeAll, describe, it } from "vitest";
import { writeFileSync } from "node:fs";
import { devnetAvailable, loadDevnet } from "./lib/devnet.js";
import { createDataset, onboard, type Onboarded } from "./lib/onboard.js";
import { startSponsor, type Sponsor } from "./lib/sponsor.js";
import { Trace, openDevnetVolume, type DevnetVolume } from "./lib/volume.js";

const run = devnetAvailable() && process.env.PERF_PROFILE === "1";
const text = (s: string) => new TextEncoder().encode(s);

describe.skipIf(!run)("save path profile (devnet)", () => {
  let sp: Sponsor;
  let user: Onboarded;
  let v: DevnetVolume;
  const trace = new Trace();
  const out: string[] = [];

  beforeAll(async () => {
    sp = await startSponsor();
    user = await onboard(sp);
    const id = await createDataset(sp, user, { app: "trefolders" });
    v = await openDevnetVolume(sp, user, id, { trace });
    const dn = loadDevnet();
    const a = await dn.pub.getBlock({ blockTag: "latest" });
    await new Promise((r) => setTimeout(r, 12_000));
    const b = await dn.pub.getBlock({ blockTag: "latest" });
    out.push(`devnet epoch time ≈ ${(12_000 / Math.max(1, Number(b.number - a.number))).toFixed(0)} ms (${b.number - a.number} epochs in 12 s)`);
  });
  afterAll(async () => {
    await sp?.close();
    const text = out.join("\n\n");
    console.log(text);
    writeFileSync(`/tmp/trefolders-devnet/perf-${process.env.PERF_LABEL ?? "run"}.txt`, text + "\n");
  });

  const step = async (title: string, fn: () => Promise<unknown>) => {
    trace.reset();
    trace.mark("operation start");
    await fn();
    trace.mark("operation done (volume call returned)");
    const dn = loadDevnet();
    const sent = sp.sponsor.relayer.sent!.filter((s) => /execute/.test(s.label)).length;
    out.push(`${trace.table(title)}\n  relayed executes so far: ${sent}; chain head ${await dn.pub.getBlockNumber()}`);
  };

  it("profile", async () => {
    await step("UPLOAD a 2 KB file", () => v.volume.put("/a.txt", text("x".repeat(2048))));
    await step("TREPEN-like save (small doc, new version)", () => v.volume.put("/Notes.trepen", text(JSON.stringify({ v: 1, text: "hello" }))));
    await step("TREPEN-like save again (overwrite)", () => v.volume.put("/Notes.trepen", text(JSON.stringify({ v: 1, text: "hello world" }))));
    await step("RENAME", () => v.volume.mv("/a.txt", "/b.txt"));
    await step("MKDIR + MOVE", async () => { await v.volume.mkdir("/Docs"); await v.volume.mv("/b.txt", "/Docs/b.txt"); });
  }, 1_800_000);
});
