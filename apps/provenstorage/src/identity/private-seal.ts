/**
 * ProvenPerson saves into a private (read=restricted) data set: seal the identity piece as a FEE envelope.
 *
 * Curio rejects addPieces on a restricted data set unless every piece is a CAR whose single file is a
 * Filecoin Encryption Envelope with Keysmith labels in its protected app_metadata
 * ("Piece is missing a valid encryption envelope"). The identity page used the plain session storage, so the
 * profile JSON went up as plaintext. This wraps that storage with `provenperson/private`'s `identityStorage`
 * (filecoin-encryption-envelope + @filoz/keysmith, group FiPerson/identity). Key id and key check stay in the
 * FEE header; piece metadata stays `label: "encrypted.fee"` + `ipfsRootCID`.
 */
import type { Address, Hex } from "viem";
import type { Storage } from "fil-folders";
import { identityStorage } from "provenperson/private";
import type { OpenedCredential } from "fil-folders/private";
import { collectOpenKeyHints } from "../private/enter.js";
import { resolvePrivateCommitment } from "../private/pool-placeholder.js";
import { privateCredential, type WalletSigner } from "../private/private-volume.js";
import { knownVisibility, rememberVisibility, visibilityOf } from "../private/visibility.js";

type Prompt = <T>(intent: object, run: () => Promise<T>) => Promise<T>;

interface ContextLike {
  dataSetMetadata?: Record<string, string>;
  provider?: { pdp?: { serviceURL?: string } };
  getPieces?: () => AsyncIterable<{ pieceId: bigint; pieceCid: { toString(): string }; metadata?: Record<string, string> }>;
}

export interface SealIdentityInput {
  storage: Storage;
  synapse: { storage: { createContext(options: unknown): Promise<unknown> } };
  datasetId: string | bigint;
  chainId: number;
  /** Keysmith owner (`foc/own`): the wallet, or the passkey-derived key. Called only when the data set is private. */
  wallet: () => Promise<WalletSigner>;
  session: { privateKey: Hex; expiry: string | number } | null;
  prompt: Prompt;
}

/** The opened Keysmith credential for a private data set (and its provider URL), or null when the data set is public. */
export async function privateIdentityCredential(input: Omit<SealIdentityInput, "storage">): Promise<{ credential: OpenedCredential; providers: string[] } | null> {
  const id = String(input.datasetId);
  if (!/^\d+$/.test(id)) return null;
  const known = knownVisibility(input.chainId, id);
  if (known && known !== "private") return null;
  const context = (await input.synapse.storage.createContext({ dataSetId: BigInt(id), withCDN: false })) as ContextLike;
  const metadata = context.dataSetMetadata ?? {};
  const visibility = visibilityOf(metadata);
  rememberVisibility(input.chainId, id, visibility);
  if (visibility !== "private") return null;
  if (!input.session) throw new Error("This storage account is private. Open ProvenStorage once to unlock it, then save again.");
  const wallet = await input.wallet();
  const hints = await collectOpenKeyHints(context);
  const commitment = resolvePrivateCommitment({
    envelopeMetadata: hints.envelopeMetadata,
    pieceMetadata: hints.pieceMetadata,
    datasetMetadata: metadata,
    chainId: input.chainId,
    datasetId: id,
  });
  const credential = await privateCredential({
    chainId: input.chainId,
    wallet,
    session: { privateKey: input.session.privateKey, expiry: Number(input.session.expiry) },
    ...(commitment ? { commitment } : {}),
    prompt: input.prompt,
  });
  const url = context.provider?.pdp?.serviceURL;
  return { credential: credential as unknown as OpenedCredential, providers: url ? [url] : [] };
}

/** `storage` unchanged for a public data set; for a private one, storage that FEE-seals each identity piece. */
export async function identityStorageFor(input: SealIdentityInput): Promise<Storage> {
  const opened = await privateIdentityCredential(input);
  return opened ? identityStorage(input.storage, opened.credential as never) : input.storage;
}

export type { Address };
