/**
 * Well-known placeholder written on a spare's private data set before any buyer exists.
 * ASCII "pool-placeholder" (16 bytes). This is not a user key; the sponsor never holds one.
 *
 * FWSS has no function to update data-set metadata after createDataSet, so the on-chain
 * foc/gkid and foc/kc stay as the placeholder. The client must never treat those values as a
 * real group key or commitment, and must never open the volume unencrypted. The buyer derives
 * their own group key (default id from the passkey/wallet) on first use; the real commitment is
 * stored in local adoption state and, once pieces exist, can be read back from piece metadata.
 */
export const POOL_PLACEHOLDER_GKID = "0x706f6f6c2d706c616365686f6c646572";
export const POOL_PLACEHOLDER_KC = "v2.706f6f6c2d706c616365686f6c646572";

export function isPoolPlaceholderGkid(value: string | undefined | null): boolean {
  return value === POOL_PLACEHOLDER_GKID;
}

export function isPoolPlaceholderKc(value: string | undefined | null): boolean {
  return value === POOL_PLACEHOLDER_KC;
}

export function isPoolPlaceholderMetadata(metadata: Record<string, string> | null | undefined): boolean {
  return Boolean(
    metadata &&
      metadata.read === "restricted" &&
      metadata["foc/enc"] === "1" &&
      isPoolPlaceholderGkid(metadata["foc/gkid"]) &&
      isPoolPlaceholderKc(metadata["foc/kc"]),
  );
}

/** A real foc/kc, or undefined when the value is missing or the pool placeholder (never a key). */
export function commitmentFromMetadata(metadata: Record<string, string> | null | undefined): string | undefined {
  const kc = metadata?.["foc/kc"];
  if (!kc || isPoolPlaceholderKc(kc)) return undefined;
  if (!/^v2\.[0-9a-f]{32}$/.test(kc)) return undefined;
  return kc;
}

export function commitmentFromPieces(pieces: Array<Record<string, string> | null | undefined>): string | undefined {
  for (const piece of pieces) {
    const kc = commitmentFromMetadata(piece);
    if (kc) return kc;
  }
  return undefined;
}

export interface AdoptedKey {
  gkid: string;
  commitment: string;
}

const adoptedKey = (chainId: number, datasetId: string) => `fifolders:adopted-kc:${chainId}:${datasetId}`;

/** Persist the buyer's real group-key id and commitment for a placeholder data set. */
export function rememberAdoptedKey(chainId: number, datasetId: string, key: AdoptedKey): void {
  if (isPoolPlaceholderGkid(key.gkid) || isPoolPlaceholderKc(key.commitment)) {
    throw new Error("Refusing to store the pool placeholder as a real group key.");
  }
  try {
    localStorage.setItem(adoptedKey(chainId, datasetId), JSON.stringify(key));
  } catch {
    /* private mode */
  }
}

export function loadAdoptedKey(chainId: number, datasetId: string): AdoptedKey | null {
  try {
    const raw = localStorage.getItem(adoptedKey(chainId, datasetId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AdoptedKey;
    if (!parsed?.gkid || !parsed.commitment) return null;
    if (isPoolPlaceholderGkid(parsed.gkid) || isPoolPlaceholderKc(parsed.commitment)) return null;
    return parsed;
  } catch {
    return null;
  }
}

/**
 * The commitment to use when opening a private data set: piece metadata (after first use), then the
 * local adoption record, then the data set's foc/kc — never the pool placeholder.
 */
export function resolvePrivateCommitment(opts: {
  datasetMetadata?: Record<string, string> | null;
  pieceMetadata?: Array<Record<string, string> | null | undefined>;
  chainId?: number;
  datasetId?: string;
}): string | undefined {
  const fromPieces = commitmentFromPieces(opts.pieceMetadata ?? []);
  if (fromPieces) return fromPieces;
  if (opts.chainId != null && opts.datasetId) {
    const stored = loadAdoptedKey(opts.chainId, opts.datasetId);
    if (stored) return stored.commitment;
  }
  return commitmentFromMetadata(opts.datasetMetadata);
}

/** Numeric data set id returned by /credits after a pool handover. */
export function datasetIdFromCredit(status: { dataSetId?: string | null }): string | undefined {
  const id = status.dataSetId ?? undefined;
  return id && /^\d+$/.test(id) ? id : undefined;
}
