import { describe, expect, it } from "vitest";
import { resolveActivityOp, startActivityWatch, type CreditSnap } from "../src/activity-resolve.js";

const base = { id: "op-1", kind: "commit", created: 1_000, status: "sent" as const };

describe("resolveActivityOp", () => {
  it("confirms a Sent row when its tx receipt has landed", async () => {
    const out = await resolveActivityOp(
      { ...base, txHash: "0x" + "ab".repeat(32) },
      { now: () => 2_000, waitReceipt: async () => "success" },
    );
    expect(out).toEqual({ kind: "confirmed" });
  });

  it("fails a Sent row when its receipt reverted", async () => {
    const out = await resolveActivityOp(
      { ...base, txHash: "0x" + "ab".repeat(32) },
      { now: () => 2_000, waitReceipt: async () => "reverted" },
    );
    expect(out.kind).toBe("failed");
    if (out.kind === "failed") expect(out.error).toMatch(/reverted/i);
  });

  it("confirms a handover row from sponsor finality without waiting on a hung receipt", async () => {
    const out = await resolveActivityOp(
      { ...base, id: "handover:cs", kind: "handover" },
      {
        now: () => 2_000,
        waitReceipt: async () => "unknown",
        creditStatus: async () => ({ sessionId: "cs", status: "done", finality: "included", hash: "0x" + "cd".repeat(32) }),
      },
    );
    expect(out).toEqual({ kind: "confirmed" });
  });

  it("confirms a handover row when an inclusion hash receipt succeeds, even if /credits finality is still sent", async () => {
    const hash = "0x" + "ef".repeat(32);
    const out = await resolveActivityOp(
      { ...base, id: "handover:cs", kind: "handover" },
      {
        now: () => 2_000,
        waitReceipt: async (h) => (h === hash ? "success" : "unknown"),
        creditStatus: async () => ({ sessionId: "cs", status: "done", finality: "sent", inclusion: [{ kind: "assign", hash }] }),
      },
    );
    expect(out).toEqual({ kind: "confirmed" });
  });

  it("keeps polling (progress) when credit status hangs past the caller's time limit, and does not throw", async () => {
    const out = await resolveActivityOp(
      { ...base, id: "handover:cs", kind: "handover" },
      {
        now: () => 26_000,
        waitReceipt: async () => "unknown",
        creditStatus: async () => undefined, // caller timed out the fetch
      },
    );
    expect(out.kind).toBe("progress");
    if (out.kind === "progress") expect(out.detail).toMatch(/25s elapsed/);
  });

  it("does not confirm a payment row from a leftover included credit", async () => {
    const out = await resolveActivityOp(
      { id: "chain:payment", kind: "deposit", created: 1_000, status: "sent", txHash: "0x" + "ab".repeat(32) },
      {
        now: () => 2_000,
        waitReceipt: async () => "unknown",
        creditStatus: async () => ({ sessionId: "old-cs", status: "done", finality: "included" }),
      },
    );
    expect(out.kind).toBe("progress");
  });

  it("still confirms from a late receipt after 10 minutes", async () => {
    const out = await resolveActivityOp(
      { ...base, txHash: "0x" + "ab".repeat(32), created: 0 },
      { now: () => 10 * 60_000, waitReceipt: async () => "success" },
    );
    expect(out).toEqual({ kind: "confirmed" });
  });

  it("fails a payment row after 10 minutes without a receipt", async () => {
    const out = await resolveActivityOp(
      { id: "chain:payment", kind: "deposit", created: 0, status: "sent", txHash: "0x" + "ab".repeat(32) },
      { now: () => 10 * 60_000, waitReceipt: async () => "unknown" },
    );
    expect(out.kind).toBe("failed");
    if (out.kind === "failed") expect(out.error).toMatch(/10 minutes/);
  });

  it("does not mark a save or upload failed after 10 minutes without pieces/added confirmation", async () => {
    const save = await resolveActivityOp(
      { id: "save:1", kind: "commit", created: 0, status: "sent" },
      { now: () => 10 * 60_000, waitReceipt: async () => "unknown" },
    );
    expect(save.kind).toBe("progress");
    if (save.kind === "progress") expect(save.detail).toMatch(/does not mean your upload failed/i);

    const commit = await resolveActivityOp(
      { ...base, txHash: "0x" + "ab".repeat(32), created: 0 },
      { now: () => 10 * 60_000, waitReceipt: async () => "unknown" },
    );
    expect(commit.kind).toBe("progress");
    if (commit.kind === "progress") expect(commit.detail).toMatch(/does not mean your upload failed/i);
  });

  it("still fails a save when its receipt reverted, even after 10 minutes", async () => {
    const out = await resolveActivityOp(
      { ...base, txHash: "0x" + "ab".repeat(32), created: 0 },
      { now: () => 10 * 60_000, waitReceipt: async () => "reverted" },
    );
    expect(out.kind).toBe("failed");
    if (out.kind === "failed") expect(out.error).toMatch(/reverted/i);
  });
});

describe("startActivityWatch", () => {
  it("never stops ticking after a hung attempt, and confirms once the receipt lands", async () => {
    let receipt: "unknown" | "success" = "unknown";
    const ops = [{ id: "chain:payment", kind: "deposit", created: 0, status: "sent", txHash: "0x" + "aa".repeat(32) }];
    const applied: string[] = [];
    const watch = startActivityWatch({
      autostart: false,
      intervalMs: 20_000,
      load: () => ops,
      apply: (id, out) => {
        applied.push(out.kind);
        if (out.kind === "confirmed") ops[0]!.status = "done";
      },
      waitReceipt: async () => receipt,
      now: () => 1_000,
    });
    await watch.tick();
    expect(applied).toEqual(["progress"]);
    receipt = "success";
    await watch.tick();
    expect(applied).toEqual(["progress", "confirmed"]);
    watch.stop();
  });
});
