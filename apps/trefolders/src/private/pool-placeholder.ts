/**
 * Well-known placeholder once written on a spare's private data set before any buyer exists.
 * ASCII "pool-placeholder" (16 bytes). This is not a user key; the sponsor never holds one.
 *
 * New data sets (117d0c4) carry only read=restricted and foc/enc=1. New pieces carry only
 * label + ipfsRootCID; foc/gkid and foc/kc live in the FEE envelope header (fee.parse /
 * readEnvelopeKey). Legacy data sets may still have a pool-placeholder or a real foc/kc on
 * chain, and #105 first-use pieces may still have real gkid/kc in piece metadata.
 *
 * Key resolution when opening: envelope header, then legacy piece metadata, then legacy
 * data-set metadata — never the pool placeholder. Adoption is client-only (localStorage);
 * nothing writes gkid/kc back onto piece or data-set metadata.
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

/** Private data set with no real on-chain foc/kc (new format, or leftover pool placeholder). */
export function needsClientAdoption(metadata: Record<string, string> | null | undefined): boolean {
  if (!metadata || metadata.read !== "restricted" || metadata["foc/enc"] !== "1") return false;
  return !commitmentFromMetadata(metadata);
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

function asList(
  value: Array<Record<string, string> | null | undefined> | Record<string, string> | null | undefined,
): Array<Record<string, string> | null | undefined> {
  if (value == null) return [];
  return Array.isArray(value) ? value : [value];
}

export interface AdoptedKey {
  gkid: string;
  commitment: string;
}

const adoptedKey = (chainId: number, datasetId: string) => `fifolders:adopted-kc:${chainId}:${datasetId}`;

/** Persist the buyer's real group-key id and commitment for a placeholder or unkeyed data set. */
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
 * The commitment to use when opening a private data set, in order:
 *   1. FEE envelope header (readEnvelopeKey / fee.parse)
 *   2. legacy piece FWSS metadata
 *   3. legacy data-set FWSS metadata
 *   4. local adoption record (client-only; empty folders / no pieces yet)
 * Never the pool placeholder.
 */
export function resolvePrivateCommitment(opts: {
  envelopeMetadata?: Array<Record<string, string> | null | undefined> | Record<string, string> | null;
  datasetMetadata?: Record<string, string> | null;
  pieceMetadata?: Array<Record<string, string> | null | undefined>;
  chainId?: number;
  datasetId?: string;
}): string | undefined {
  const fromEnvelope = commitmentFromPieces(asList(opts.envelopeMetadata));
  if (fromEnvelope) return fromEnvelope;
  const fromPieces = commitmentFromPieces(opts.pieceMetadata ?? []);
  if (fromPieces) return fromPieces;
  const fromDataset = commitmentFromMetadata(opts.datasetMetadata);
  if (fromDataset) return fromDataset;
  if (opts.chainId != null && opts.datasetId) {
    const stored = loadAdoptedKey(opts.chainId, opts.datasetId);
    if (stored) return stored.commitment;
  }
  return undefined;
}

/** Numeric data set id returned by /credits after a pool handover. */
export function datasetIdFromCredit(status: { dataSetId?: string | null }): string | undefined {
  const id = status.dataSetId ?? undefined;
  return id && /^\d+$/.test(id) ? id : undefined;
}
