// The demo flow on a public dataset, on devnet: upload, ProvenPen/ProvenGrid documents, rename, move, share (piece served by
// the provider), delete → delete forever (provider-submitted piece removal), and terminate. Gasless: the session key
// signs, the sponsor relays registry commits, the provider submits piece txs; the user's keys never hold FIL.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { encodeFunctionData, type Address } from "viem";
import { devnetAvailable, loadDevnet } from "./lib/devnet.js";
import { createDataset, onboard, type Onboarded } from "./lib/onboard.js";
import { startSponsor, type Sponsor } from "./lib/sponsor.js";
import { openDevnetVolume, type DevnetVolume } from "./lib/volume.js";
import { mined, relay } from "./lib/relay.js";

const run = devnetAvailable();
const text = (s: string) => new TextEncoder().encode(s);
const read = (b: Uint8Array) => new TextDecoder().decode(b);

describe.skipIf(!run)("files on a public dataset (devnet)", () => {
  let sp: Sponsor;
  let user: Onboarded;
  let dataSetId: string;
  let v: DevnetVolume;
  const body = `hello from devnet ${new Date().toISOString()}\n`.repeat(40);

  beforeAll(async () => {
    sp = await startSponsor();
    user = await onboard(sp);
    dataSetId = await createDataset(sp, user, { app: "provenstorage" });
    v = await openDevnetVolume(sp, user, dataSetId);
  });
  afterAll(async () => sp?.close());

  it("R-FILE-01: an uploaded file is stored in the dataset and reads back", async () => {
    const stat = await v.volume.put("/hello.txt", text(body));
    expect(stat.size).toBe(text(body).byteLength);
    expect(read(await v.volume.get("/hello.txt"))).toBe(body);
    expect((await v.volume.ls("/")).map((e) => e.name)).toContain("hello.txt");
  });

  it("R-FILE-06: ProvenPen (.trepen) and ProvenGrid (.tregrid) documents save and reopen unchanged", async () => {
    const pen = JSON.stringify({ v: 1, title: "Notes", text: "ProvenPen on devnet" });
    const grid = JSON.stringify({ v: 1, cells: { A1: "42", A2: "=A1*2" } });
    await v.volume.tx(async (tx) => {
      await tx.mkdir("/TrePen");
      await tx.put("/TrePen/Notes.trepen", text(pen));
      await tx.put("/Budget.tregrid", text(grid));
    });
    const reopened = await openDevnetVolume(sp, user, dataSetId);
    expect(read(await reopened.volume.get("/TrePen/Notes.trepen"))).toBe(pen);
    expect(read(await reopened.volume.get("/Budget.tregrid"))).toBe(grid);
  });

  it("R-FILE-02 R-FILE-03: rename and move keep the content and survive a fresh open from chain (R-FILE-08)", async () => {
    await v.volume.mv("/hello.txt", "/greeting.txt");
    await v.volume.mkdir("/Docs");
    await v.volume.mv("/greeting.txt", "/Docs/greeting.txt");
    const fresh = await openDevnetVolume(sp, user, dataSetId);
    expect((await fresh.volume.ls("/")).map((e) => e.name)).not.toContain("hello.txt");
    expect(read(await fresh.volume.get("/Docs/greeting.txt"))).toBe(body);
  });

  it("R-FILE-04: a public share points at a piece the provider serves to anyone", async () => {
    // Public volumes share by piece: the tree's head piece (a CAR holding the folder and file blocks).
    const info = { piece: await v.volume.headPiece() };
    expect(info.piece).toMatch(/^bafk/);
    let served = 0;
    for (const base of v.providers) {
      const response = await fetch(`${base.replace(/\/+$/, "")}/piece/${info.piece}`).catch(() => undefined);
      if (response?.ok) served = (await response.arrayBuffer()).byteLength;
      if (served) break;
    }
    expect(served).toBeGreaterThan(0);
  });

  it("R-FILE-05: delete moves to trash (restorable), delete forever schedules the piece removal on chain", async () => {
    const before = await v.volume.history();
    await v.volume.rm("/Budget.tregrid");
    expect((await v.volume.ls("/")).map((e) => e.name)).not.toContain("Budget.tregrid");
    // Older versions still hold the file (Undo / Manage versions read history).
    const older = before.at(-1)!;
    expect(read(await v.volume.getAt(older.pieceCid, "/Budget.tregrid"))).toContain("A1");
    // Delete forever: the session key signs SchedulePieceRemovals; the provider submits it.
    const ctx = await v.synapse.storage.createContext({ dataSetId: BigInt(dataSetId), withCDN: false } as never);
    const pieces: { pieceId: bigint; pieceCid: { toString(): string } }[] = [];
    for await (const p of (ctx as unknown as { getPieces(): AsyncIterable<{ pieceId: bigint; pieceCid: { toString(): string } }> }).getPieces()) pieces.push(p);
    expect(pieces.length).toBeGreaterThan(0);
    const victim = pieces[0]!;
    const hash = await (ctx as unknown as { deletePiece(o: { piece: bigint }): Promise<`0x${string}`> }).deletePiece({ piece: victim.pieceId });
    expect((await mined(hash)).status).toBe("success");
    // The provider submits the removal itself: poll until it is on chain.
    let scheduled: readonly bigint[] = [];
    for (let i = 0; i < 40 && !scheduled.map(String).includes(victim.pieceId.toString()); i++) {
      scheduled = await (ctx as unknown as { getScheduledRemovals(): Promise<readonly bigint[]> }).getScheduledRemovals();
      if (!scheduled.map(String).includes(victim.pieceId.toString())) await new Promise((resolve) => setTimeout(resolve, 3_000));
    }
    expect(scheduled.map(String)).toContain(victim.pieceId.toString());
  });

  it("R-DS-09 R-SEC-07: terminate ends the dataset through a session-key Execute the sponsor relays; the user's keys hold no FIL", async () => {
    const dn = loadDevnet();
    const data = encodeFunctionData({ abi: [{ type: "function", name: "terminateService", stateMutability: "nonpayable", inputs: [{ name: "dataSetId", type: "uint256" }], outputs: [] }], functionName: "terminateService", args: [BigInt(dataSetId)] });
    const out = await relay(sp, user.account, user.session, { target: dn.contracts.fwss as Address, data });
    expect(out.status, JSON.stringify(out.json)).toBe(200);
    expect((await mined(out.json.hash!)).status).toBe("success");
    expect(await dn.pub.getBalance({ address: user.session.address })).toBe(0n);
    expect(await dn.pub.getTransactionCount({ address: user.session.address })).toBe(0);
  });
});
