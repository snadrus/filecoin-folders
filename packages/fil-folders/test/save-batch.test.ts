// A 2026-11-28: a save is one chain round (R-PERF-01), failed saves retry (R-PERF-02), several manifest changes merge
// into one commit (R-PERF-03), and optimistic saves confirm in the background or roll back visibly (R-PERF-04).
import { describe, expect, it } from "vitest";
import {
  MemoryRegistry,
  MemoryStorage,
  openVolume,
  type PendingSave,
  type PendingSaveStore,
  type PutPieceOptions,
  type SaveEvent,
  type Storage,
} from "../src/index.js";
import { OWNER, decode, text } from "./helpers.js";

function counting(inner = new MemoryStorage(), hooks: { failPuts?: number; failFromPut?: number; confirm?: (n: number) => Promise<void> } = {}) {
  const log: { bytes: number; metadata?: Record<string, string> }[] = [];
  let failures = hooks.failPuts ?? 0;
  const storage: Storage & { log: typeof log; inner: MemoryStorage } = {
    log,
    inner,
    async put(data, options?: PutPieceOptions) {
      if (hooks.failFromPut && log.length + 1 >= hooks.failFromPut) throw new Error("provider upload failed (503)");
      if (failures > 0) {
        failures--;
        throw new Error("provider upload failed (503)");
      }
      const out = await inner.put(data, options);
      log.push({ bytes: out.size, ...(options?.metadata ? { metadata: options.metadata } : {}) });
      const n = log.length;
      return options?.early && hooks.confirm ? { ...out, confirmed: hooks.confirm(n) } : out;
    },
    get: (cid) => inner.get(cid),
    list: () => inner.list(),
  };
  return storage;
}

async function open(storage: Storage, registry: MemoryRegistry, extra: Partial<Parameters<typeof openVolume>[0]> = {}) {
  return openVolume({ storage, registry, owner: OWNER, name: "demo", now: () => 1_700_000_000_000, saveAttempts: 4, retryDelayMs: 0, ...extra });
}

class MemoryPending implements PendingSaveStore {
  records = new Map<string, PendingSave>();
  async save(r: PendingSave) { this.records.set(r.id, r); }
  async remove(id: string) { this.records.delete(id); }
  async list() { return [...this.records.values()]; }
}

describe("R-PERF-01 R-PERF-03: one piece and one commit per batch of edits", () => {
  it("an upload issued together with a rename produces one add-pieces and one commit, and the manifest has both", async () => {
    const storage = counting();
    const registry = new MemoryRegistry(OWNER);
    const v = await open(storage, registry);
    await v.put("/a.txt", text("A"));
    const before = { puts: storage.log.length, commits: registry.commits };
    await Promise.all([v.put("/b.txt", text("B")), v.mv("/a.txt", "/renamed.txt"), v.mkdir("/Docs")]);
    expect(storage.log.length - before.puts).toBe(1);
    expect(registry.commits - before.commits).toBe(1);
    const fresh = await open(storage, registry);
    expect((await fresh.ls("/")).map((e) => e.name).sort()).toEqual(["Docs", "b.txt", "renamed.txt"]);
    expect(decode(await fresh.get("/renamed.txt"))).toBe("A");
    expect(decode(await fresh.get("/b.txt"))).toBe("B");
  });

  it("rename then move then upload into the moved folder, issued together, apply in order onto the latest manifest", async () => {
    const storage = counting();
    const registry = new MemoryRegistry(OWNER);
    const v = await open(storage, registry);
    await v.mkdir("/Old");
    await v.put("/Old/x.txt", text("x"));
    const puts = storage.log.length;
    await Promise.all([v.mv("/Old", "/New"), v.put("/New/y.txt", text("y")), v.mv("/New/x.txt", "/New/z.txt")]);
    expect(storage.log.length - puts).toBe(1);
    expect((await v.ls("/New")).map((e) => e.name).sort()).toEqual(["y.txt", "z.txt"]);
  });

  it("an edit that fails (missing path) rejects only itself", async () => {
    const storage = counting();
    const registry = new MemoryRegistry(OWNER);
    const v = await open(storage, registry);
    const results = await Promise.allSettled([v.put("/ok.txt", text("1")), v.mv("/missing", "/nowhere")]);
    expect(results.map((r) => r.status)).toEqual(["fulfilled", "rejected"]);
    expect((await v.ls("/")).map((e) => e.name)).toEqual(["ok.txt"]);
  });

  it("two devices' manifest changes merge instead of one overwriting the other", async () => {
    const storage = counting();
    const registry = new MemoryRegistry(OWNER);
    const a = await open(storage, registry);
    const b = await open(storage, registry);
    await a.put("/shared.txt", text("s"));
    await b.ls("/");
    await Promise.all([a.put("/from-a.txt", text("A")), b.mv("/shared.txt", "/from-b.txt")]);
    const fresh = await open(storage, registry);
    expect((await fresh.ls("/")).map((e) => e.name).sort()).toEqual(["from-a.txt", "from-b.txt"]);
  });
});

describe("R-PERF-02: failed saves retry with backoff", () => {
  it("a failed upload is retried and the save succeeds", async () => {
    const events: SaveEvent[] = [];
    const storage = counting(undefined, { failPuts: 2 });
    const registry = new MemoryRegistry(OWNER);
    const v = await open(storage, registry, { onSave: (e) => events.push(e) });
    await v.put("/a.txt", text("A"));
    expect(events.filter((e) => e.type === "retry")).toHaveLength(2);
    expect(decode(await v.get("/a.txt"))).toBe("A");
    expect(registry.commits).toBe(1);
  });

  it("a failed addPieces/commit is retried and the save succeeds", async () => {
    const storage = counting();
    const registry = new MemoryRegistry(OWNER);
    const real = registry.commit.bind(registry);
    let failures = 2;
    registry.commit = async (input) => {
      if (failures-- > 0) throw new Error("sponsor relay 502");
      return real(input);
    };
    const v = await open(storage, registry);
    await v.put("/a.txt", text("A"));
    expect(registry.commits).toBe(1);
    expect(decode(await v.get("/a.txt"))).toBe("A");
  });

  it("a deterministic addPieces InvalidSignature 500 is not retried", async () => {
    const events: SaveEvent[] = [];
    let puts = 0;
    const inner = new MemoryStorage();
    const storage: Storage = {
      async put() {
        puts += 1;
        const error = new Error("Failed to commit on primary provider - data is stored but not on-chain");
        error.cause = new Error(
          "chain: message execution failed (exit=[33], revert reason=[0x42d750dc000000000000000000000000fbd182dd84223d3370708e0b770d5863d2e1faaa0000000000000000000000003f148fdae68e5695c6dae91def3e571566384a28], vm error=[InvalidSignature])",
        );
        throw error;
      },
      get: (cid) => inner.get(cid),
      list: () => inner.list(),
    };
    const v = await open(storage, new MemoryRegistry(OWNER), { onSave: (e) => events.push(e), saveAttempts: 8, retryDelayMs: 50 });
    await expect(v.put("/a.txt", text("A"))).rejects.toThrow(/stored but not on-chain|0x42d750dc|InvalidSignature|execution failed/);
    expect(puts).toBe(1);
    expect(events.filter((e) => e.type === "retry")).toHaveLength(0);
  });

  it("retries transient upload errors with exponential backoff, not a flat delay", async () => {
    const events: SaveEvent[] = [];
    const storage = counting(undefined, { failPuts: 99 });
    const v = await open(storage, new MemoryRegistry(OWNER), { onSave: (e) => events.push(e), saveAttempts: 4, retryDelayMs: 100 });
    await expect(v.put("/a.txt", text("A"))).rejects.toThrow(/503/);
    expect(events.filter((e) => e.type === "retry").map((e) => (e.type === "retry" ? e.delayMs : 0))).toEqual([100, 200, 400]);
  });

  it("gives up after the attempts, reports failure, and leaves nothing pending", async () => {
    const events: SaveEvent[] = [];
    const pending = new MemoryPending();
    const storage = counting(undefined, { failPuts: 99 });
    const v = await open(storage, new MemoryRegistry(OWNER), { onSave: (e) => events.push(e), pending, saveAttempts: 3 });
    await expect(v.put("/a.txt", text("A"))).rejects.toThrow(/503/);
    expect(events.filter((e) => e.type === "retry")).toHaveLength(2);
    expect(events.some((e) => e.type === "failed")).toBe(true);
    expect(pending.records.size).toBe(0);
  });

  it("a save interrupted mid-upload resumes after a reload from the pending store", async () => {
    const pending = new MemoryPending();
    const inner = new MemoryStorage();
    const registry = new MemoryRegistry(OWNER);
    const hung: Storage = { ...counting(inner), put: () => new Promise(() => undefined) };
    const first = await open(hung, registry, { pending });
    void first.put("/draft.txt", text("unsaved work")).catch(() => undefined);
    await new Promise((r) => setTimeout(r, 20));
    expect(pending.records.size).toBe(1);
    const reopened = await open(counting(inner), registry, { pending });
    expect(await reopened.resumePending()).toBe(1);
    expect(pending.records.size).toBe(0);
    expect(decode(await (await open(counting(inner), registry)).get("/draft.txt"))).toBe("unsaved work");
  });
});

describe("R-PERF-04: optimistic saves", () => {
  it("resolve before the chain confirms, then confirm in the background", async () => {
    const events: SaveEvent[] = [];
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const storage = counting(undefined, { confirm: () => gate });
    const registry = new MemoryRegistry(OWNER);
    const v = await open(storage, registry, { optimistic: true, onSave: (e) => events.push(e) });
    await v.put("/a.txt", text("A"));
    expect(events.some((e) => e.type === "committed")).toBe(true);
    expect(events.some((e) => e.type === "confirmed")).toBe(false);
    expect(decode(await v.get("/a.txt"))).toBe("A");
    release();
    await v.settled();
    expect(events.at(-1)).toMatchObject({ type: "confirmed" });
  });

  it("settled({ pieces: false }) finishes at the registry commit; the provider confirmation completes in the background", async () => {
    const events: SaveEvent[] = [];
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const storage = counting(undefined, { confirm: () => gate });
    const v = await open(storage, new MemoryRegistry(OWNER), { optimistic: true, onSave: (e) => events.push(e) });
    await v.put("/a.txt", text("A"));
    await v.settled({ pieces: false });
    expect(events.some((e) => e.type === "committed")).toBe(true);
    expect(events.some((e) => e.type === "confirmed")).toBe(false);
    // The next save builds on the landed commit without waiting for the first save's pieces/added.
    await v.put("/b.txt", text("B"));
    await v.settled({ pieces: false });
    expect(events.filter((e) => e.type === "confirmed")).toHaveLength(0);
    release();
    await v.settled();
    expect(events.filter((e) => e.type === "confirmed")).toHaveLength(2);
    expect((await v.ls("/")).map((e) => e.name).sort()).toEqual(["a.txt", "b.txt"]);
  });

  it("a provider confirmation that fails after settled({ pieces: false }) is still re-uploaded", async () => {
    const events: SaveEvent[] = [];
    const storage = counting(undefined, { confirm: (n) => (n === 1 ? Promise.reject(new Error("tx dropped")) : Promise.resolve()) });
    const v = await open(storage, new MemoryRegistry(OWNER), { optimistic: true, onSave: (e) => events.push(e) });
    await v.put("/a.txt", text("A"));
    await v.settled({ pieces: false });
    await v.settled();
    expect(storage.log).toHaveLength(2);
    expect(events.at(-1)).toMatchObject({ type: "confirmed" });
  });

  it("a confirmation that fails is re-uploaded and then confirmed", async () => {
    const events: SaveEvent[] = [];
    const storage = counting(undefined, { confirm: (n) => (n === 1 ? Promise.reject(new Error("tx dropped")) : Promise.resolve()) });
    const v = await open(storage, new MemoryRegistry(OWNER), { optimistic: true, onSave: (e) => events.push(e) });
    await v.put("/a.txt", text("A"));
    await v.settled();
    expect(storage.log).toHaveLength(2);
    expect(events.at(-1)).toMatchObject({ type: "confirmed" });
  });

  it("rolls back visibly when the chain write cannot succeed", async () => {
    const events: SaveEvent[] = [];
    const storage = counting(undefined, { failFromPut: 2, confirm: () => Promise.reject(new Error("tx dropped")) });
    const registry = new MemoryRegistry(OWNER);
    const v = await open(storage, registry, { optimistic: true, onSave: (e) => events.push(e) });
    await v.put("/keep.txt", text("k")).catch(() => undefined);
    await v.settled();
    expect(events.some((e) => e.type === "rolled-back")).toBe(true);
    expect((await v.ls("/")).map((e) => e.name)).not.toContain("keep.txt");
    expect((await (await open(storage, registry)).ls("/")).map((e) => e.name)).not.toContain("keep.txt");
  });
});

describe("R-PERF-07: the provider upload does not wait for the session key; only addPieces does", () => {
  it("stores the bytes first, holds commit (addPieces) until beforeAdd resolves", async () => {
    const { createSynapseStorage } = await import("../src/index.js");
    const order: string[] = [];
    const ctx = {
      provider: { id: 1n },
      async store() {
        order.push("store");
        return { pieceCid: "bafk-fake", size: 4 };
      },
      async commit() {
        order.push("commit");
        return { pieceIds: [1n], dataSetId: 7n };
      },
    };
    const synapse = {
      storage: {
        async createContext() {
          return ctx;
        },
        async upload(_bytes: Uint8Array, options: { contexts: (typeof ctx)[] }) {
          const c = options.contexts[0]!;
          const stored = await c.store();
          const committed = await c.commit();
          return { pieceCid: stored.pieceCid, size: stored.size, copies: [{ providerId: 1n, dataSetId: committed.dataSetId, pieceId: committed.pieceIds[0] }] };
        },
      },
    };
    const storage = createSynapseStorage(synapse as never, { dataSetId: 7n, copies: 1 });
    let release!: () => void;
    const keyLanded = new Promise<void>((resolve) => (release = resolve));
    const putting = storage.put(new Uint8Array(4), { beforeAdd: () => keyLanded.then(() => void order.push("key-landed")) });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(order).toEqual(["store"]); // bytes are at the provider while the key is still landing
    release();
    await putting;
    expect(order).toEqual(["store", "key-landed", "commit"]);
    // The context is left as it was found.
    expect(ctx.commit.name).not.toBe("");
  });
});
