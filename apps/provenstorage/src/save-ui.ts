// The tree may update once a piece is parked and the commit is broadcast, but the upload row and activity stay
// "saving" until the registry commit lands on chain (`volume.settled({ pieces: false })`; the provider's pieces/added confirmation continues in the background). Failed steps retry with backoff,
// saves unfinished at reload resume from IndexedDB, and a save that cannot complete is rolled back visibly.
import type { PendingSave, PendingSaveStore, SaveEvent, Volume } from "fil-folders";
import { configuredNetwork, namespacedStorageKey, trackSponsoredOp, type ChainChoice } from "@provenstorage/sponsored-client";

export const SAVE_ROLLED_BACK_EVENT = "trefolders:save-rolled-back";

const LEGACY_DB = "trefolders-pending-saves";
const STORE = "saves";

function saveDbName(chain: ChainChoice): string {
  return namespacedStorageKey(LEGACY_DB, chain);
}

function openDb(name: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE, { keyPath: "id" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/** Calibration may adopt untagged pre-split saves; mainnet never does. */
async function adoptLegacySaves(chain: ChainChoice, destName: string): Promise<void> {
  if (chain === "mainnet" || typeof indexedDB === "undefined") return;
  const dest = await openDb(destName);
  const existing = await new Promise<unknown[]>((resolve, reject) => {
    const request = dest.transaction(STORE, "readonly").objectStore(STORE).getAll();
    request.onsuccess = () => resolve(request.result as unknown[]);
    request.onerror = () => reject(request.error);
  });
  if (existing.length) {
    dest.close();
    return;
  }
  const srcName = LEGACY_DB;
  const hasLegacy = await new Promise<boolean>((resolve) => {
    const request = indexedDB.open(srcName);
    request.onsuccess = () => {
      const db = request.result;
      const ok = db.objectStoreNames.contains(STORE);
      db.close();
      resolve(ok);
    };
    request.onerror = () => resolve(false);
  });
  if (!hasLegacy) {
    dest.close();
    return;
  }
  const src = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(srcName);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  if (!src.objectStoreNames.contains(STORE)) {
    src.close();
    dest.close();
    return;
  }
  const records = await new Promise<PendingSave[]>((resolve, reject) => {
    const request = src.transaction(STORE, "readonly").objectStore(STORE).getAll();
    request.onsuccess = () => resolve(request.result as PendingSave[]);
    request.onerror = () => reject(request.error);
  });
  src.close();
  await new Promise<void>((resolve, reject) => {
    const tx = dest.transaction(STORE, "readwrite");
    const store = tx.objectStore(STORE);
    for (const record of records) store.put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  dest.close();
}

function open(chain: ChainChoice): Promise<IDBDatabase> {
  const name = saveDbName(chain);
  return adoptLegacySaves(chain, name).catch(() => undefined).then(() => openDb(name));
}

async function tx<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>, chain: ChainChoice): Promise<T> {
  const db = await open(chain);
  return new Promise<T>((resolve, reject) => {
    const request = run(db.transaction(STORE, mode).objectStore(STORE));
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/** Pieces are already sealed for private volumes (names and content), so nothing readable is kept at rest. */
export function indexedDbPendingSaves(prefix: string, chain: ChainChoice = configuredNetwork() ?? "calibration"): PendingSaveStore {
  return {
    async save(record: PendingSave) {
      await tx("readwrite", (store) => store.put(record), chain);
    },
    async remove(id: string) {
      await tx("readwrite", (store) => store.delete(id), chain);
    },
    async list() {
      const all = (await tx("readonly", (store) => store.getAll(), chain)) as PendingSave[];
      return all.filter((record) => record.id.startsWith(prefix));
    },
  };
}

export function attachSaveBehaviour(volume: Volume, opts: { pending?: PendingSaveStore; chain?: ChainChoice } = {}): void {
  const chain = opts.chain ?? configuredNetwork() ?? "calibration";
  const op = (id: string, state: "sent" | "retrying" | "confirmed" | "failed", detail?: string) =>
    trackSponsoredOp({ id, kind: "commit", label: "Save to Filecoin", state, ...(detail ? { detail } : {}) });
  let batch = `save:${Date.now()}`;
  let pending: PendingSaveStore | undefined = opts.pending;
  if (!pending && typeof indexedDB !== "undefined") pending = indexedDbPendingSaves(`${volume.owner}:${volume.name}:`, chain);
  volume.configure({
    optimistic: true,
    ...(pending ? { pending } : {}),
    onSave: (event: SaveEvent) => {
      switch (event.type) {
        case "saving":
          batch = `save:${Date.now()}`;
          op(batch, "sent", "Saving…");
          break;
        case "committed":
          op(batch, "sent", "Saved. Confirming on Filecoin in the background…");
          break;
        case "retry":
          op(batch, "retrying", `Retrying ${event.stage} (attempt ${event.attempt}): ${event.error}`);
          break;
        case "confirmed":
          op(batch, "confirmed");
          break;
        case "failed":
          op(batch, "failed", event.error);
          break;
        case "rolled-back":
          op(batch, "failed", `Rolled back: ${event.error}`);
          if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(SAVE_ROLLED_BACK_EVENT, { detail: { error: event.error, pieceCid: event.pieceCid } }));
          break;
        case "resumed":
          op(`save:resumed:${event.pieceCid}`, "confirmed", "Finished a save from your last visit");
          break;
        default:
          break;
      }
    },
  });
  if (pending) void volume.resumePending().catch(() => undefined);
}
