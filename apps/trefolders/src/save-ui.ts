// A 2026-11-28: saves show as soon as the piece is parked and the commit is broadcast; the chain confirms in the
// background. Failed steps retry with backoff, saves unfinished at reload resume from IndexedDB, and a save that cannot
// complete is rolled back visibly (toast + the tree refreshes).
import type { PendingSave, PendingSaveStore, SaveEvent, Volume } from "fil-folders";
import { trackSponsoredOp } from "@trefolders/sponsored-client";

export const SAVE_ROLLED_BACK_EVENT = "trefolders:save-rolled-back";

const DB = "trefolders-pending-saves";
const STORE = "saves";

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: "id" });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function tx<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise<T>((resolve, reject) => {
    const request = run(db.transaction(STORE, mode).objectStore(STORE));
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/** Pieces are already sealed for private volumes (names and content), so nothing readable is kept at rest. */
export function indexedDbPendingSaves(prefix: string): PendingSaveStore {
  return {
    async save(record: PendingSave) {
      await tx("readwrite", (store) => store.put(record));
    },
    async remove(id: string) {
      await tx("readwrite", (store) => store.delete(id));
    },
    async list() {
      const all = (await tx("readonly", (store) => store.getAll())) as PendingSave[];
      return all.filter((record) => record.id.startsWith(prefix));
    },
  };
}

export function attachSaveBehaviour(volume: Volume, opts: { pending?: PendingSaveStore } = {}): void {
  const op = (id: string, state: "sent" | "retrying" | "confirmed" | "failed", detail?: string) =>
    trackSponsoredOp({ id, kind: "commit", label: "Save to Filecoin", state, ...(detail ? { detail } : {}) });
  let batch = `save:${Date.now()}`;
  let pending: PendingSaveStore | undefined = opts.pending;
  if (!pending && typeof indexedDB !== "undefined") pending = indexedDbPendingSaves(`${volume.owner}:${volume.name}:`);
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
          if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(SAVE_ROLLED_BACK_EVENT, { detail: { error: event.error } }));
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
