/** Two storage copies, partial-failure checkpoints, and read-only recovery. */
import { namespacedScope, readScopedStorage, splitScopedKey } from "@provenstorage/sponsored-client";

export const DEFAULT_STORAGE_COPIES = 2;
export const CONFIRMATION_CHECK_LIMIT = 20;
export const CONFIRMATION_CHECK_INTERVAL_MS = 30_000;

export interface ProviderCandidate {
  providerId: string;
  serviceURL: string;
  endorsed?: boolean;
}

export interface CopyProvider {
  providerId: string;
  serviceURL: string;
  dataSetId?: string;
  transactionHash?: string;
  stored?: boolean;
  confirmed?: boolean;
  rejected?: boolean;
  pieceId?: string;
}

export interface UploadCheckpoint {
  phase: "waiting" | "uploading" | "confirming" | "pending" | "interrupted" | "failed" | "complete";
  expectedCopies: number;
  providers: CopyProvider[];
  error?: string;
  checks: number;
  nextCheckAt: number;
  pieceCid?: string;
}

export type PollResult = "confirmed" | "rejected" | "pending" | "timeout";

const resolveScope = (scope: string) => (splitScopedKey(scope) ? scope : namespacedScope(scope));
const checkpointKey = (scope: string) => `fifolders:replication:${resolveScope(scope)}`;

export function loadCheckpoint(scope: string): UploadCheckpoint | null {
  try {
    const raw = readScopedStorage("fifolders:replication:", resolveScope(scope)) ?? localStorage.getItem(checkpointKey(scope));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as UploadCheckpoint;
    if (!parsed || !Array.isArray(parsed.providers)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveCheckpoint(scope: string, checkpoint: UploadCheckpoint | null): void {
  if (!checkpoint) {
    localStorage.removeItem(checkpointKey(scope));
    return;
  }
  // onReplication often omits pieceCid; keep the upload head so a later confirmation
  // can still write fifolders:copies:* for that piece.
  const previous = loadCheckpoint(scope);
  const next: UploadCheckpoint = {
    ...checkpoint,
    pieceCid: checkpoint.pieceCid || previous?.pieceCid,
  };
  localStorage.setItem(checkpointKey(scope), JSON.stringify(next));
  syncCatalogFromCheckpoint(scope, next);
}

/**
 * Stamp the volume-head piece on the current upload checkpoint and persist any
 * confirmed copies. Keeps an unconfirmed head so a later delete/commit does not
 * steal the confirmation event. Never writes placeholder copies.
 */
export function rememberConfirmedCopies(scope: string, head: string): void {
  const saved = loadCheckpoint(scope);
  if (!saved) {
    const next = recordConfirmedCopies(loadCopyCatalog(scope), head, undefined);
    saveCopyCatalog(scope, next);
    return;
  }
  const catalog = loadCopyCatalog(scope);
  const pendingUnconfirmed = Boolean(
    saved.pieceCid && saved.pieceCid !== head && !realCopies(catalog[saved.pieceCid]).length,
  );
  const pieceCid = pendingUnconfirmed ? saved.pieceCid! : head;
  if (saved.pieceCid !== pieceCid) {
    saveCheckpoint(scope, { ...saved, pieceCid });
    return;
  }
  syncCatalogFromCheckpoint(scope, saved);
}

/** Update fifolders:copies:* from confirmed checkpoint providers. No-op until a pieceCid is known. */
export function syncCatalogFromCheckpoint(scope: string, checkpoint: UploadCheckpoint | null = loadCheckpoint(scope)): void {
  if (!checkpoint?.pieceCid) return;
  const next = recordConfirmedCopies(loadCopyCatalog(scope), checkpoint.pieceCid, checkpoint.providers);
  saveCopyCatalog(scope, next);
}

/**
 * Dataset IDs to remove a released piece from. Prefer confirmed catalog copies,
 * then the matching checkpoint, then the open dataset. Empty means the caller
 * must show an error — never silently no-op.
 */
export function datasetIdsForRemoval(input: {
  copies?: readonly StoredCopy[];
  pieceCid?: string;
  checkpoint?: UploadCheckpoint | null;
  openDatasetId?: string;
}): string[] {
  const ids: string[] = [];
  const add = (id?: string) => {
    const value = (id ?? "").trim();
    if (!value || isPlaceholderCopy({ datasetId: value, providerId: "" }) || ids.includes(value)) return;
    ids.push(value);
  };
  for (const copy of realCopies(input.copies)) add(copy.datasetId);
  if (ids.length) return ids;
  const checkpoint = input.checkpoint;
  if (checkpoint && (!checkpoint.pieceCid || !input.pieceCid || checkpoint.pieceCid === input.pieceCid)) {
    for (const copy of copiesFromConfirmed(checkpoint.providers)) add(copy.datasetId);
  }
  if (ids.length) return ids;
  add(input.openDatasetId);
  return ids;
}

/**
 * Pick distinct reachable providers. A brand-new primary must be endorsed when
 * any endorsed candidate exists. Fewer reachable providers than requested is
 * reduced redundancy, except zero providers for a new primary.
 */
export async function selectCopyProviders(
  candidates: readonly ProviderCandidate[],
  options: {
    copies?: number;
    existingProviderIds?: readonly string[];
    ping?: (serviceURL: string) => Promise<void>;
  } = {},
): Promise<{ providers: ProviderCandidate[]; reduced: boolean }> {
  const copies = options.copies ?? DEFAULT_STORAGE_COPIES;
  const ping = options.ping ?? (async () => undefined);
  const exclude = new Set(options.existingProviderIds ?? []);
  const selected: ProviderCandidate[] = [];
  const pool = candidates.filter((candidate) => candidate.providerId && !exclude.has(candidate.providerId));
  for (let slot = 0; slot < copies; slot += 1) {
    const endorsedOnly = slot === 0 && (options.existingProviderIds?.length ?? 0) === 0 && pool.some((candidate) => candidate.endorsed);
    let found = false;
    for (const candidate of pool) {
      if (exclude.has(candidate.providerId)) continue;
      if (endorsedOnly && !candidate.endorsed) continue;
      exclude.add(candidate.providerId);
      try {
        await ping(candidate.serviceURL);
        selected.push(candidate);
        found = true;
        break;
      } catch {
        // Unreachable providers are skipped. Try the next distinct provider.
      }
    }
    if (!found) {
      if (slot === 0 && (options.existingProviderIds?.length ?? 0) === 0) {
        throw new Error("No reachable storage providers available");
      }
      break;
    }
  }
  return { providers: selected, reduced: selected.length < copies };
}

/** Upload to each unfinished provider. A failed copy does not discard a confirmed one. */
export async function replicatePiece(
  pieceCid: string,
  providers: readonly ProviderCandidate[],
  put: (provider: ProviderCandidate) => Promise<{ transactionHash?: string; pieceId?: string } | void>,
  previous?: UploadCheckpoint,
): Promise<UploadCheckpoint> {
  const checkpoint: UploadCheckpoint = previous
    ? { ...previous, providers: previous.providers.map((provider) => ({ ...provider })), pieceCid }
    : {
        phase: "uploading",
        expectedCopies: providers.length,
        providers: providers.map((provider) => ({ providerId: provider.providerId, serviceURL: provider.serviceURL })),
        checks: 0,
        nextCheckAt: 0,
        pieceCid,
      };
  checkpoint.pieceCid = pieceCid;
  for (const provider of providers) {
    const row = checkpoint.providers.find((item) => item.providerId === provider.providerId) ?? {
      providerId: provider.providerId,
      serviceURL: provider.serviceURL,
    };
    if (!checkpoint.providers.includes(row)) checkpoint.providers.push(row);
    if (row.confirmed || row.rejected) continue;
    try {
      const result = await put(provider);
      row.stored = true;
      row.confirmed = true;
      row.transactionHash = result?.transactionHash ?? row.transactionHash;
      row.pieceId = result?.pieceId ?? row.pieceId;
    } catch (error) {
      row.rejected = true;
      console.error("ProvenStorage upload", error);
      checkpoint.error = error instanceof Error ? error.message : "Upload failed";
    }
  }
  return settle(checkpoint);
}

/**
 * Read existing submissions only. A timeout or a missing hash never resubmits.
 */
export async function recoverReplication(
  checkpoint: UploadCheckpoint,
  poll: (provider: CopyProvider) => Promise<PollResult>,
  now = Date.now(),
): Promise<UploadCheckpoint> {
  if (checkpoint.phase === "complete" || checkpoint.phase === "failed") return checkpoint;
  if (!checkpoint.pieceCid) {
    return {
      ...checkpoint,
      phase: "interrupted",
      error:
        checkpoint.phase === "waiting"
          ? "A queued upload never started (the page closed). Files already in your folders are unaffected. Select the original file to upload it, or dismiss this."
          : "An upload's progress record is incomplete (the page closed). Files already in your folders are unaffected; open your folders to check whether it landed, or select the original file to upload it again.",
    };
  }
  if (checkpoint.checks >= CONFIRMATION_CHECK_LIMIT || checkpoint.nextCheckAt > now) return checkpoint;
  const providers = await Promise.all(
    checkpoint.providers.map(async (provider): Promise<CopyProvider> => {
      if (provider.confirmed || provider.rejected || !provider.transactionHash) return provider;
      const result = await poll(provider);
      if (result === "confirmed") return { ...provider, confirmed: true, stored: true };
      if (result === "rejected") return { ...provider, rejected: true };
      return provider;
    }),
  );
  const next = settle({
    ...checkpoint,
    providers,
    checks: checkpoint.checks + 1,
    nextCheckAt: now + CONFIRMATION_CHECK_INTERVAL_MS,
  });
  if (next.phase === "pending") {
    next.error = "Storage confirmation is taking longer than expected. This does not mean your upload failed.";
  }
  return next;
}

export interface StoredCopy {
  datasetId: string;
  providerId: string;
  serviceURL: string;
}

const catalogKey = (scope: string) => `fifolders:copies:${resolveScope(scope)}`;

export function loadCopyCatalog(scope: string): Record<string, StoredCopy[]> {
  try {
    const raw = readScopedStorage("fifolders:copies:", resolveScope(scope)) ?? localStorage.getItem(catalogKey(scope));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, StoredCopy[]>;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const cleaned = withoutPlaceholderCopies(parsed);
    if (JSON.stringify(cleaned) !== JSON.stringify(parsed)) saveCopyCatalog(scope, cleaned);
    return cleaned;
  } catch {
    return {};
  }
}

export function saveCopyCatalog(scope: string, catalog: Record<string, StoredCopy[]>): void {
  localStorage.setItem(catalogKey(scope), JSON.stringify(catalog));
}

/** Mock fixtures only. Never persist these — they are not storage providers. */
export function defaultLocalCopies(): StoredCopy[] {
  return [
    { datasetId: "local-a", providerId: "provider-a", serviceURL: "https://a.example" },
    { datasetId: "local-b", providerId: "provider-b", serviceURL: "https://b.example" },
  ];
}

export function isPlaceholderCopy(copy: Pick<StoredCopy, "datasetId" | "providerId">): boolean {
  return copy.datasetId === "local-a" || copy.datasetId === "local-b" || copy.providerId === "provider-a" || copy.providerId === "provider-b";
}

export function realCopies(copies: readonly StoredCopy[] | undefined): StoredCopy[] {
  return (copies ?? []).filter((copy) => !isPlaceholderCopy(copy) && copy.datasetId && copy.providerId);
}

export function withoutPlaceholderCopies(catalog: Record<string, StoredCopy[]>): Record<string, StoredCopy[]> {
  const cleaned: Record<string, StoredCopy[]> = {};
  for (const [piece, copies] of Object.entries(catalog)) {
    const next = realCopies(copies);
    if (next.length) cleaned[piece] = next;
  }
  return cleaned;
}

export function copiesFromConfirmed(providers: readonly CopyProvider[]): StoredCopy[] {
  return realCopies(
    providers
      .filter((provider) => provider.confirmed && provider.providerId)
      .map((provider) => ({
        datasetId: provider.dataSetId || provider.providerId,
        providerId: provider.providerId,
        serviceURL: provider.serviceURL,
      })),
  );
}

/**
 * Persist only confirmed copies for a piece head. If the checkpoint has none yet,
 * skip the write (do not store defaultLocalCopies placeholders).
 */
export function recordConfirmedCopies(
  catalog: Record<string, StoredCopy[]>,
  head: string,
  providers: readonly CopyProvider[] | undefined,
): Record<string, StoredCopy[]> {
  const cleaned = withoutPlaceholderCopies(catalog);
  if (realCopies(cleaned[head]).length) return cleaned;
  const confirmed = copiesFromConfirmed(providers ?? []);
  if (!confirmed.length) {
    if (!(head in cleaned)) return cleaned;
    const next = { ...cleaned };
    delete next[head];
    return next;
  }
  return { ...cleaned, [head]: confirmed };
}

export const COPY_CATALOG_PREFIX = "fifolders:copies:";

/** Dataset IDs from confirmed catalog entries only (ignore placeholders and other "copies" keys). */
export function confirmedDatasetIdsFromStorage(items: Iterable<readonly [string, string]>): string[] {
  const ids = new Set<string>();
  for (const [key, raw] of items) {
    if (!key.startsWith(COPY_CATALOG_PREFIX)) continue;
    try {
      const parsed = JSON.parse(raw) as Record<string, StoredCopy[]>;
      if (!parsed || typeof parsed !== "object") continue;
      for (const copies of Object.values(parsed)) {
        for (const copy of realCopies(copies)) ids.add(copy.datasetId);
      }
    } catch {
      /* ignore */
    }
  }
  return [...ids];
}

function settle(checkpoint: UploadCheckpoint): UploadCheckpoint {
  const providers = checkpoint.providers;
  const confirmed = providers.filter((provider) => provider.confirmed);
  const complete = providers.length > 0 && providers.every((provider) => provider.confirmed || provider.rejected);
  const failed = !confirmed.length && providers.length > 0 && providers.every((provider) => provider.rejected);
  const missingSubmission =
    providers.length === 0 || providers.some((provider) => !provider.confirmed && !provider.rejected && !provider.transactionHash);
  const pendingSubmission = providers.some((provider) => !provider.confirmed && !provider.rejected && provider.transactionHash);
  const interrupted = !complete && missingSubmission && !pendingSubmission;
  const phase = failed ? "failed" : complete ? "complete" : interrupted ? "interrupted" : "pending";
  return {
    ...checkpoint,
    phase,
    error: failed
      ? "Storage providers rejected this upload. Select the original file to retry."
      : phase === "complete"
        ? undefined
        : phase === "interrupted"
          ? "Some storage receipts for this upload were not recorded. Files already in your folders are unaffected. Check status to find existing confirmations, or select the original file to upload it again."
          : checkpoint.error,
  };
}
