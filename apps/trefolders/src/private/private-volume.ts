/**
 * Opening a TreFolders volume in a private (read-restricted) data set, wallet sign-in only.
 *
 * - Credential: the wallet signs Keysmith's GroupKey (once; twice for a brand-new key) and one ReadGrant naming
 *   this browser's session key. Only the resulting Delivery is stored (next to the session key), so later loads
 *   and every gated read happen without wallet prompts until the session key expires.
 * - Storage: each commit piece is FEE-encrypted (outer CAR `encrypted.fee`) and read back through Curio's
 *   `/download/` with a FOC-Grant signed by the session key. One copy (Curio cannot replicate private pieces yet).
 * - Files: per-file keys under the volume key, so one file can be shared by link.
 */
import type { Address, Hex } from "viem";
import type { Storage, Volume } from "fil-folders";
import {
  Keysmith,
  createCredential,
  createPrivateStorage,
  defaultGroupKeyId,
  describeStatuses,
  fetchGated,
  openCredential,
  parseCredential,
  privateDataSetMetadata,
  volumeGroup,
  volumeKeyFromGroupKey,
  type PrivateCredential,
} from "fil-folders/private";
import { isPoolPlaceholderGkid, isPoolPlaceholderKc } from "./pool-placeholder.js";
import { setPrivateFolderShareMaker, setPrivateShareMaker } from "./share-hook.js";
import { makeVolumeFileShare, makeVolumeGroupShare } from "./share-link.js";

export interface WalletSigner {
  address: Address;
  signTypedData: (args: any) => Promise<Hex>;
}

const credKey = (chainId: number, owner: string) => `fifolders:private-cred:${chainId}:${owner.toLowerCase()}`;

export const PRIVATE_INTENTS = {
  groupKey: { title: "Unlock private folders", purpose: "derive your Filecoin encryption key (same as filecoin-pin and Filecoin Drive)", cost: "free (signature only)" },
  readGrant: { title: "Allow this browser to read private folders", purpose: "lets this browser's session key fetch your private pieces until it expires", cost: "free (signature only)" },
} as const;

/** Volume name used in the registry for the private volume of a private data set (kept apart from public ones). */
export function privateVolumeName(volumeName: string): string {
  return `${volumeName} (private)`;
}

/** Metadata for a new private data set. Asks the wallet for the GroupKey signature (twice for a new key). */
export async function privateCreateMetadata(wallet: WalletSigner, chainId: number, base: Record<string, string>, prompt: <T>(intent: object, run: () => Promise<T>) => Promise<T>) {
  const groupKeyId = defaultGroupKeyId(wallet.address);
  const derived = await prompt(PRIVATE_INTENTS.groupKey, () => Keysmith.deriveGroupKey(wallet as never, { owner: wallet.address, groupKeyId }));
  void chainId;
  return { ...base, ...privateDataSetMetadata({ owner: wallet.address, groupKeyId, commitment: derived.commitment }) };
}

/** The stored (or a new) read credential for this session key. */
export async function privateCredential(input: {
  chainId: number;
  wallet: WalletSigner;
  session: { privateKey: Hex; expiry: number };
  commitment?: string;
  prompt: <T>(intent: object, run: () => Promise<T>) => Promise<T>;
}) {
  const owner = input.wallet.address;
  const stored = parseCredential(localStorage.getItem(credKey(input.chainId, owner)));
  const now = Math.floor(Date.now() / 1000);
  if (stored && stored.expires > now + 60 && (!input.commitment || stored.commitment === input.commitment)) {
    try {
      return await openCredential(input.session.privateKey, stored);
    } catch {
      /* another session key: make a new one */
    }
  }
  const groupKeyId = defaultGroupKeyId(owner);
  let made: { credential: PrivateCredential };
  // Two prompts: GroupKey (wrapped inside createCredential) and the ReadGrant.
  made = await input.prompt(PRIVATE_INTENTS.readGrant, () =>
    createCredential({
      wallet: input.wallet,
      sessionPrivateKey: input.session.privateKey,
      chainId: input.chainId,
      groupKeyId,
      ...(input.commitment ? { commitment: input.commitment } : {}),
      expires: input.session.expiry,
    }),
  );
  localStorage.setItem(credKey(input.chainId, owner), JSON.stringify(made.credential));
  return openCredential(input.session.privateKey, made.credential);
}

export function forgetPrivateCredential(chainId: number, owner: string): void {
  localStorage.removeItem(credKey(chainId, owner));
}

/** Real group key id and commitment last stored for this owner (never a pool placeholder). */
export function storedPrivateKey(chainId: number, owner: string): { gkid: string; commitment: string } | null {
  const stored = parseCredential(localStorage.getItem(credKey(chainId, owner)));
  if (!stored) return null;
  if (isPoolPlaceholderGkid(stored.groupKeyId) || isPoolPlaceholderKc(stored.commitment)) return null;
  return { gkid: stored.groupKeyId, commitment: stored.commitment };
}


/** Write the real foc/gkid and foc/kc on first-use pieces. Dataset metadata cannot be updated after create. */
export function withAdoptedPieceMetadata(inner: Storage, key: { gkid: string; commitment: string }): Storage {
  if (isPoolPlaceholderGkid(key.gkid) || isPoolPlaceholderKc(key.commitment)) {
    throw new Error("Refusing to write the pool placeholder as a real group key.");
  }
  return {
    ...inner,
    async put(data, options) {
      const metadata: Record<string, string> = { ...(options?.metadata ?? {}), "foc/gkid": key.gkid, "foc/kc": key.commitment };
      // Calibration FWSS v1.6.0 (proxy 0x0292…17CA0, VERSION() = "1.6.0", 2026-11-28) has MAX_KEYS_PER_PIECE = 3
      // (FilOzone/filecoin-services v1.6.0 FWSSConstants.sol). The envelope already uses label + ipfsRootCID, so
      // adding gkid/kc would be 4 keys and revert TooManyMetadataKeys — breaking every private first save on an
      // adopted pool-placeholder dataset. Keep label (marks encrypted.fee) and the two key fields; drop
      // ipfsRootCID (it is already inside the CAR).
      if (Object.keys(metadata).length > 3 && "ipfsRootCID" in metadata) delete metadata.ipfsRootCID;
      return inner.put(data, { ...options, metadata });
    },
  };
}

/** Wrap a data set's Synapse storage for a private volume, and the matching volume encryption options. */
export async function privateVolumeParts(input: {
  inner: Storage;
  providers: string[];
  credential: Awaited<ReturnType<typeof openCredential>>;
  volumeName: string;
  /**
   * Write the real foc/gkid + foc/kc into each piece's metadata (#105: an adopted pool-placeholder dataset's own
   * metadata is immutable). Default true. FWSS caps piece metadata at 3 keys on newer deployments (devnet v1.5): the
   * envelope already uses label + ipfsRootCID, so a dataset created with its real key can pass false.
   */
  adopt?: boolean;
}) {
  const { credential } = input;
  const gkid = credential.ref.groupKeyId;
  const commitment = Keysmith.commitment(credential.groupKey);
  const inner = input.adopt === false ? input.inner : withAdoptedPieceMetadata(input.inner, { gkid, commitment });
  const target = Keysmith.writeTarget(Keysmith.grantDescriptor(credential.ref, "groupKey"), credential.groupKey, volumeGroup(input.volumeName));
  const storage = createPrivateStorage(inner, {
    target,
    readKey: credential.groupKey,
    fetchPiece: async (cid) => {
      try {
        return await fetchGated({ providers: input.providers, cid, signer: credential.bearer, chain: credential.chain });
      } catch (error) {
        console.warn("TreFolders private read failed", cid, input.providers.join(","), error instanceof Error ? error.message : error, describeStatuses(error));
        // Pieces from before the volume went private (or plain pieces) still read publicly.
        return input.inner.get(cid).catch(() => {
          throw error;
        });
      }
    },
  });
  const encryption = { key: await volumeKeyFromGroupKey(credential.groupKey), perFileKeys: true as const };
  return { storage, encryption, labels: storage.labels };
}

/** After the volume opens: let Details make fragment share links for files in it (no wallet prompt). */
export function installPrivateShares(input: {
  volume: Volume;
  credential: Awaited<ReturnType<typeof openCredential>>;
  labels: Map<string, Keysmith.PieceLabels>;
  storage: Storage;
  providers: string[];
  chain: "calibration" | "mainnet";
  chainId: number;
  volumeName: string;
}): void {
  setPrivateShareMaker((path, base) => makeVolumeFileShare({ ...input, path, base }));
  setPrivateFolderShareMaker((base, path) =>
    makeVolumeGroupShare({
      credential: input.credential,
      providers: input.providers,
      chain: input.chain,
      chainId: input.chainId,
      volumeName: input.volumeName,
      base,
      ...(path ? { path } : {}),
    }),
  );
}
