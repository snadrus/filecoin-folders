/** A file kept in this browser so a preview still opens while offline. */
export interface OfflineCopy {
  path: string;
  name: string;
  mime: string;
  bytes: Uint8Array;
  savedAt: number;
}

const DB_NAME = "fifolders-offline";
const STORE = "files";

function openDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") return Promise.reject(new Error("Offline storage is unavailable"));
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE, { keyPath: "path" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function requestOf<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function listOffline(): Promise<OfflineCopy[]> {
  if (typeof indexedDB === "undefined") return [];
  const database = await openDb();
  const rows = await requestOf(database.transaction(STORE, "readonly").objectStore(STORE).getAll());
  database.close();
  return rows as OfflineCopy[];
}

export async function loadOffline(path: string): Promise<OfflineCopy | null> {
  if (typeof indexedDB === "undefined") return null;
  const database = await openDb();
  const row = await requestOf(database.transaction(STORE, "readonly").objectStore(STORE).get(path));
  database.close();
  return (row as OfflineCopy | undefined) ?? null;
}

export async function saveOffline(copy: OfflineCopy): Promise<void> {
  const database = await openDb();
  await requestOf(database.transaction(STORE, "readwrite").objectStore(STORE).put(copy));
  database.close();
}

export async function dropOffline(path: string): Promise<void> {
  const database = await openDb();
  await requestOf(database.transaction(STORE, "readwrite").objectStore(STORE).delete(path));
  database.close();
}
