import { isAddress, type Address, type Hex } from "viem";
import { contentCid, decodeCar, encodeCar, isCar } from "./car.js";
import { asBuffer, bytesToBase64 } from "./bytes.js";
import { bytesToPieceCid, decodeUtf8, isByteStream, pieceCidToBytes, readStream, utf8, bytesToBase64Url, base64UrlToBytes } from "./bytes.js";
import { manifestBytes, parseManifest } from "./codec.js";
import { commitMetadata } from "./drive-meta.js";
import { deriveVolumeKey, decryptBytes, encryptBytes, FILE_AAD, NAME_AAD, signVolumeKey, volumeKeyInfo } from "./crypto.js";
import { retryTransient } from "./rpc-retry.js";
import { aesKey, fileKeyBytes } from "./private/file-keys.js";
import { CasRetryError, IsADirectoryError, NotFoundError, RegistryCasConflict } from "./errors.js";
import { FIL_FOLDERS_NAMESPACE, namespaceId, volumeKey } from "./ids.js";
import type { CommittedRecord } from "./registry/types.js";
import { mergeTrees, type MergeOptions } from "./merge.js";
import { normalizePath } from "./paths.js";
import type { Registry } from "./registry/types.js";
import { unpadPiece, withPiecePadding } from "./pad.js";
import { looksLikeCar, parseCar as parseUnixfsCar, readFile as readUnixfsFile, type CarBlocks } from "./unixfs.js";
import { createSynapseStorage } from "./storage/synapse.js";
import type { PutPieceOptions, Storage } from "./storage/types.js";
import {
  copy,
  emptyDir,
  find,
  fingerprint,
  list,
  mkdir,
  move,
  putFile,
  remove,
  sameTree,
  toStat,
} from "./tree.js";
import type {
  AdoptRef,
  DirNode,
  EncryptionOptions,
  FileNode,
  KeyEncryptionOptions,
  HistoryEntry,
  Manifest,
  ManifestEnc,
  ManifestEntry,
  Node,
  PutOptions,
  RmOptions,
  Stat,
  SynapseLike,
} from "./types.js";

/** Inline a subdirectory until its manifest JSON exceeds this many bytes. */
export const DEFAULT_DIR_THRESHOLD = 24 * 1024;

export interface OpenVolumeOptions {
  /** `@filoz/synapse-sdk` instance. Wrapped with {@link createSynapseStorage}. */
  synapse?: SynapseLike;
  /** Piece store. Used instead of `synapse` when both are set. */
  storage?: Storage;
  registry: Registry;
  owner: Address;
  /** Volume name. The registry key is `keccak256(utf8(name))`. */
  name: string;
  encryption?: EncryptionOptions | KeyEncryptionOptions;
  /** Spill a subdirectory into its own manifest block once its JSON is larger than this. Default 24 KiB. */
  dirThreshold?: number;
  /** Compare-and-swap attempts, including the first. Default 5. */
  maxRetries?: number;
  /** Attempts for a failed upload / add-pieces / commit before the save fails (and, if already shown, rolls back). Default 4. */
  saveAttempts?: number;
  /** First retry delay in ms; doubles each attempt, capped at 15 s. Default 2000. */
  retryDelayMs?: number;
  /**
   * Resolve a save once the piece is parked at the provider (add-pieces submitted) and the registry commit is
   * broadcast, and let the chain confirm in the background. Failures retry, then roll back visibly (`onSave`).
   */
  optimistic?: boolean;
  /** What to do with entries two writers changed differently. Default `"resolve"` (keep both / last writer). */
  onConflict?: MergeOptions["onConflict"];
  /** Progress and failure events for the UI. */
  onSave?: (event: SaveEvent) => void;
  /** Where saves not yet confirmed are kept, so a reload resumes them. */
  pending?: PendingSaveStore;
  now?: () => number;
}

/** Options for {@link Volume.tx}. */
export interface TxOptions {
  /**
   * Called once, when the transaction's root piece is parked at the provider (its add-pieces was accepted), before the
   * registry commit waits for an earlier save to land. The commit and its confirmation keep going after this.
   */
  onParked?: (pieceCid: string) => void;
}

export type SaveEvent =
  | { type: "saving"; ops: number }
  | { type: "parked"; pieceCid: string }
  | { type: "committed"; pieceCid: string }
  | { type: "confirmed"; pieceCid: string }
  | { type: "retry"; stage: "upload" | "commit" | "confirm"; attempt: number; delayMs: number; error: string }
  | { type: "failed"; error: string }
  | { type: "rolled-back"; pieceCid: string; error: string }
  | { type: "resumed"; pieceCid: string };

/** A save the chain has not confirmed yet: the exact piece (already sealed for private volumes) and where it sat. */
export interface PendingSave {
  id: string;
  pieceCid: string;
  prevPiece: string;
  car: Uint8Array;
  metadata?: Record<string, string>;
}

export interface PendingSaveStore {
  save(record: PendingSave): Promise<void>;
  remove(id: string): Promise<void>;
  list(): Promise<PendingSave[]>;
}

interface StagedRoot {
  pieceCid: string;
  id: string;
  car: Uint8Array;
  metadata?: Record<string, string>;
  confirmed?: Promise<void>;
}

interface CommitHandle {
  submitted: Promise<void>;
  done: Promise<CommittedRecord>;
  settledEarly(): Promise<CommittedRecord | undefined>;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const message = (error: unknown) => {
  const parts: string[] = [];
  for (let e: unknown = error, depth = 0; e && depth < 8; depth++) {
    parts.push(e instanceof Error ? e.message : typeof e === "string" ? e : String(e));
    e = typeof e === "object" && e && "cause" in e ? (e as { cause: unknown }).cause : undefined;
  }
  return parts.join("\n");
};
const PERMANENT = /Deposit at least|insufficient|revert|not authori[sz]ed|approved writer|registry call failed|permission|refusing|NotFound|not found|InvalidSignature|0x42d750dc|execution failed|add.?pieces failed|not yet registered on Filecoin/i;

/**
 * Open a folder volume. The registry head at
 * `(owner, keccak256("fil-folders"), keccak256(name))` is the root manifest PieceCID.
 *
 * Calls outside {@link Volume.tx} rebase on the latest head and commit immediately.
 * `tx` keeps one draft and commits it once.
 * Each commit uploads one CARv1 piece: the new manifest plus any new or changed
 * file bytes. Creating a parent directory and a file in one `tx` is still one
 * piece; the manifest entry and the file bytes are both in it. A commit with
 * no new file bytes is manifest-only. Unchanged files stay in the piece that
 * already holds them.
 * The registry head is that piece. Older heads that are raw manifest JSON,
 * and files that are their own pieces, still load.
 */
export async function openVolume(options: OpenVolumeOptions): Promise<Volume> {
  if (!options.registry) throw new Error("openVolume requires registry");
  if (!options.owner || !isAddress(options.owner)) throw new Error("openVolume requires an owner address");
  if (typeof options.name !== "string" || options.name.length === 0) throw new Error("openVolume requires a volume name");
  const raw = options.storage ?? (options.synapse ? createSynapseStorage(options.synapse) : undefined);
  if (!raw) throw new Error("openVolume requires storage or synapse");
  const storage = withPiecePadding(raw);
  const volume = new Volume(options, storage);
  await volume.init();
  return volume;
}

export class Volume {
  readonly owner: Address;
  readonly name: string;
  readonly ns: Hex;
  readonly key: Hex;
  readonly storage: Storage;
  readonly registry: Registry;
  readonly dirThreshold: number;
  readonly maxRetries: number;
  saveAttempts: number;
  retryDelayMs: number;
  optimistic: boolean;
  onConflict: MergeOptions["onConflict"];
  onSave?: (event: SaveEvent) => void;
  pending?: PendingSaveStore;

  #now: () => number;
  #encryption?: EncryptionOptions;
  #cryptoKey?: CryptoKey;
  /** Private volumes: raw volume key; each file's key is derived from it and the file IV. */
  #perFileKey?: Uint8Array;
  #basePiece = "";
  #baseVersion = 0n;
  #baseTree: DirNode = emptyDir();
  #loaded = false;
  #pending: DirNode | null = null;
  #txDepth = 0;
  /** The running `tx`'s hook for "the piece is parked at the provider" (addPieces accepted). */
  #txParked: ((pieceCid: string) => void) | undefined;
  #txBasePiece = "";
  #txBaseTree: DirNode = emptyDir();
  #cache = new Map<string, DirNode>();
  /** File bytes waiting for the next CAR. Keyed by content CID. */
  #blobs = new Map<string, Uint8Array>();
  /** Parsed CAR blocks and legacy directory pieces, keyed by content or piece CID. */
  #blockIndex = new Map<string, Uint8Array>();
  #pieceBytes = new Map<string, Uint8Array>();
  #unixfsCars = new Map<string, CarBlocks>();
  #ranges = new Map<string, Map<string, { offset: number; length: number }>>();
  /** Root manifest `prev` / `t`, keyed by root piece CID. */
  #rootMeta = new Map<string, { prev?: string; t?: number }>();

  constructor(options: OpenVolumeOptions, storage: Storage) {
    this.owner = options.owner;
    this.name = options.name;
    this.ns = namespaceId(FIL_FOLDERS_NAMESPACE);
    this.key = volumeKey(options.name);
    this.storage = storage;
    this.registry = options.registry;
    this.dirThreshold = options.dirThreshold ?? DEFAULT_DIR_THRESHOLD;
    this.maxRetries = options.maxRetries ?? 5;
    this.saveAttempts = options.saveAttempts ?? 4;
    this.retryDelayMs = options.retryDelayMs ?? 2000;
    this.optimistic = options.optimistic ?? false;
    this.onConflict = options.onConflict ?? "resolve";
    if (options.onSave) this.onSave = options.onSave;
    if (options.pending) this.pending = options.pending;
    this.#now = options.now ?? (() => Date.now());
    if (options.encryption && "key" in options.encryption) this.#perFileKey = options.encryption.key;
    else this.#encryption = options.encryption;
    if (this.dirThreshold < 0 || !Number.isFinite(this.dirThreshold)) throw new Error("dirThreshold must be >= 0");
    if (!Number.isInteger(this.maxRetries) || this.maxRetries < 1) throw new Error("maxRetries must be >= 1");
  }

  async init(): Promise<void> {
    if (this.#perFileKey) {
      if (this.#perFileKey.byteLength !== 32) throw new Error("a private volume key is 32 bytes");
      this.#cryptoKey = await aesKey(this.#perFileKey);
    } else if (this.#encryption) {
      const mode = this.#encryption.mode ?? "eip712";
      const signature = await signVolumeKey({
        mode,
        signer: this.#encryption.signer,
        chainId: this.#encryption.chainId,
        registryAddress: this.#encryption.registryAddress,
        owner: this.owner,
        volume: this.name,
      });
      this.#cryptoKey = await deriveVolumeKey(
        signature,
        volumeKeyInfo({
          mode,
          chainId: this.#encryption.chainId,
          registryAddress: this.#encryption.registryAddress,
          owner: this.owner,
          volume: this.name,
        }),
      );
    }
    await this.#reload();
  }

  async mkdir(path: string): Promise<void> {
    const now = this.#now();
    await this.#edit((tree) => mkdir(tree, path, now));
  }

  async put(path: string, data: Uint8Array | ReadableStream<Uint8Array>, opts?: PutOptions): Promise<Stat> {
    const now = this.#now();
    this.#incoming++;
    let file: Omit<FileNode, "type" | "name">;
    try {
      file = await this.#upload(data, opts, now);
    } catch (error) {
      this.#intakeDone();
      throw error;
    }
    let stat: Stat | undefined;
    const edited = this.#edit((tree) => {
      const next = putFile(tree, path, file, now);
      const norm = normalizePath(path);
      const node = find(next, norm);
      if (!node) throw new NotFoundError(norm);
      stat = toStat(node, norm, this.name);
      return next;
    });
    this.#intakeDone();
    await edited;
    if (!stat) throw new Error("put did not produce a file");
    return stat;
  }

  /**
   * Reference existing UnixFS pieces (Filecoin Pin "Filecoin Drive") at `path`s without
   * re-uploading. One compare-and-swap commit for the batch. Adopted files are plaintext.
   */
  async adopt(items: { path: string; ref: AdoptRef }[]): Promise<Stat[]> {
    const now = this.#now();
    const stats: Stat[] = [];
    await this.#edit((tree) => {
      let next = tree;
      for (const { path, ref } of items) {
        const file: Omit<FileNode, "type" | "name"> = {
          pieceCid: ref.cid,
          located: ref.piece,
          size: ref.size,
          mtime: ref.mtime ?? now,
          format: "unixfs",
        };
        if (ref.mime) file.mime = ref.mime;
        if (ref.ipfs) file.ipfs = ref.ipfs;
        if (ref.importedCar) file.importedCar = true;
        next = putFile(next, path, file, now);
      }
      for (const { path } of items) {
        const norm = normalizePath(path);
        const node = find(next, norm);
        if (node) stats.push(toStat(node, norm, this.name));
      }
      return next;
    });
    return stats;
  }

  async get(path: string): Promise<Uint8Array> {
    const norm = normalizePath(path);
    const node = find(await this.#read(), norm);
    if (!node) throw new NotFoundError(norm);
    if (node.type !== "file") throw new IsADirectoryError(norm);
    const bytes = await this.#readFile(node);
    if (!node.enc) return bytes;
    if (!this.#cryptoKey) throw new Error("volume is encrypted; pass encryption to openVolume");
    return decryptBytes(await this.#fileKey(node.enc.iv), bytes, node.enc.iv, FILE_AAD);
  }

  /** A file's bytes as of an older snapshot (a `history()` entry's pieceCid), for "Manage versions". */
  async getAt(rootPieceCid: string, path: string): Promise<Uint8Array> {
    const norm = normalizePath(path);
    const tree = rootPieceCid === "" ? emptyDir() : await this.#load(rootPieceCid);
    const node = find(tree, norm);
    if (!node) throw new NotFoundError(norm);
    if (node.type !== "file") throw new IsADirectoryError(norm);
    const bytes = await this.#readFile(node);
    if (!node.enc) return bytes;
    if (!this.#cryptoKey) throw new Error("volume is encrypted; pass encryption to openVolume");
    return decryptBytes(await this.#fileKey(node.enc.iv), bytes, node.enc.iv, FILE_AAD);
  }

  async ls(path = "/"): Promise<Stat[]> {
    return list(await this.#read(), path);
  }

  async stat(path = "/"): Promise<Stat> {
    const norm = normalizePath(path);
    const node = find(await this.#read(), norm);
    if (!node) throw new NotFoundError(norm);
    return toStat(node, norm, this.name);
  }

  async mv(from: string, to: string): Promise<void> {
    const now = this.#now();
    await this.#edit((tree) => move(tree, from, to, now));
  }

  async cp(from: string, to: string): Promise<void> {
    const now = this.#now();
    await this.#edit((tree) => copy(tree, from, to, now));
  }

  async rm(path: string, options?: RmOptions): Promise<void> {
    const now = this.#now();
    await this.#edit((tree) => remove(tree, path, options?.recursive ?? false, now));
  }

  /**
   * Versions of this volume, oldest first. Walks manifest `prev` links from the registry head on
   * Filecoin (no chain log scan). Manifests written before `prev` existed (registry v1) continue via
   * the v1 `Committed` log scan. A path limits the result to versions where that file or directory changed.
   */
  async history(path?: string, options: { limit?: number } = {}): Promise<HistoryEntry[]> {
    const events = await this.#versions(options.limit ?? 500);
    if (path === undefined) return events;
    const norm = normalizePath(path);
    const out: HistoryEntry[] = [];
    let previous: string | null = null;
    let started = false;
    for (const event of events) {
      const tree = event.pieceCid === "" ? emptyDir() : await this.#load(event.pieceCid);
      const next = fingerprint(tree, norm);
      if (!started) {
        started = true;
        if (next === null) continue;
      } else if (next === previous) {
        continue;
      }
      const change: HistoryEntry["change"] = previous === null && next !== null ? "added" : next === null ? "removed" : "updated";
      previous = next;
      out.push({ ...event, path: norm, change });
    }
    return out;
  }

  async #versions(limit: number): Promise<HistoryEntry[]> {
    const head = await this.registry.head(this.owner, this.ns, this.key);
    const newest: { pieceCid: string; prev?: string; t?: number; txHash?: Hex }[] = [];
    let cursor = bytesToPieceCid(head.pieceCid);
    const seen = new Set<string>();
    let truncated = false;
    while (cursor && !seen.has(cursor) && newest.length < limit) {
      seen.add(cursor);
      try {
        await this.#load(cursor);
      } catch (error) {
        // An older version whose piece was pruned by the retention policy ends the browsable history.
        if (!newest.length) throw error;
        truncated = true;
        break;
      }
      const meta = this.#rootMeta.get(cursor) ?? {};
      newest.push({ pieceCid: cursor, prev: meta.prev, t: meta.t });
      if (meta.prev === undefined) break;
      cursor = meta.prev;
    }
    const oldest = newest.at(-1);
    if (!truncated && oldest && oldest.prev === undefined && newest.length < limit) {
      // Pre-`prev` manifests: follow the v1 Committed events' prevPieceCid links.
      const records = await this.registry.committed({ owner: this.owner, ns: this.ns, key: this.key }).catch(() => []);
      const pick = (cid: string, below: bigint | null) =>
        records
          .filter((r) => bytesToPieceCid(r.pieceCid) === cid && r.timestamp > 0n && (below === null || r.version < below))
          .sort((a, b) => (a.version > b.version ? -1 : 1))[0];
      let record = pick(oldest.pieceCid, null);
      if (record) {
        oldest.prev = bytesToPieceCid(record.prevPieceCid);
        oldest.t ??= Number(record.timestamp);
        if (record.txHash) oldest.txHash = record.txHash;
      }
      while (record && oldest.prev !== undefined && bytesToPieceCid(record.prevPieceCid) && newest.length < limit) {
        const prevCid = bytesToPieceCid(record.prevPieceCid);
        const next = pick(prevCid, record.version);
        if (!next) {
          newest.push({ pieceCid: prevCid });
          break;
        }
        newest.push({ pieceCid: prevCid, prev: bytesToPieceCid(next.prevPieceCid), t: Number(next.timestamp), ...(next.txHash ? { txHash: next.txHash } : {}) });
        record = next;
      }
    }
    // After pruning, number down from the registry head so version numbers stay stable.
    const first = truncated && head.version >= BigInt(newest.length) ? head.version - BigInt(newest.length) + 1n : 1n;
    return newest.reverse().map((item, index) => {
      const entry: HistoryEntry = { version: first + BigInt(index), pieceCid: item.pieceCid, prevPieceCid: item.prev ?? "", timestamp: item.t ?? 0 };
      if (item.txHash) entry.txHash = item.txHash;
      return entry;
    });
  }

  /**
   * Storage piece ids the live tree still needs: the registry head, each
   * file's `located` piece, and a legacy per-file piece when it has no locator.
   * A piece absent from this set is safe to schedule for removal.
   */
  /** The root piece of the newest version this volume knows (never older than its own last commit). */
  async headPiece(): Promise<string> {
    await this.#reload();
    return this.#basePiece;
  }

  async referencedPieces(): Promise<string[]> {
    const head = await this.registry.head(this.owner, this.ns, this.key);
    const ids = new Set<string>();
    // A lagging node may still report the head from before our own commit: our newer base wins.
    const stale = this.#loaded && head.version < this.#baseVersion;
    const headCid = stale ? this.#basePiece : bytesToPieceCid(head.pieceCid);
    if ((stale || head.version > 0n) && headCid) ids.add(headCid);
    const walk = (node: Node): void => {
      if (node.type === "dir") {
        for (const child of node.entries) walk(child);
        return;
      }
      if (node.located) ids.add(node.located);
      else if (node.pieceCid) ids.add(node.pieceCid);
    };
    walk(await this.#read());
    return [...ids];
  }

  /** Apply several edits, then compare-and-swap the root once. */
  async tx<T>(fn: (volume: Volume) => Promise<T>, options: TxOptions = {}): Promise<T> {
    if (this.#txDepth > 0) return fn(this);
    await this.#reload();
    this.#txParked = options.onParked;
    this.#txBasePiece = this.#basePiece;
    this.#txBaseTree = this.#baseTree;
    this.#pending = this.#baseTree;
    this.#txDepth = 1;
    const blobsBefore = new Set(this.#blobs.keys());
    try {
      const result = await fn(this);
      const pending = this.#pending ?? this.#txBaseTree;
      if (!sameTree(this.#txBaseTree, pending)) await this.#commitTree(this.#txBasePiece, this.#txBaseTree, pending);
      return result;
    } catch (error) {
      for (const cid of this.#blobs.keys()) {
        if (!blobsBefore.has(cid)) this.#blobs.delete(cid);
      }
      throw error;
    } finally {
      this.#txDepth = 0;
      this.#pending = null;
    }
  }

  async #readFile(node: FileNode): Promise<Uint8Array> {
    if (node.format === "unixfs") return this.#readUnixfs(node);
    const staged = this.#blobs.get(node.pieceCid);
    if (staged) return staged;
    const cached = this.#blockIndex.get(node.pieceCid);
    if (cached && node.located) return cached;
    if (node.located) {
      await this.#ensurePiece(node.located);
      const block = await this.#blockFromPiece(node.located, node.pieceCid);
      if (block) return block;
    }
    const inline = this.#blockIndex.get(node.pieceCid);
    if (inline) return inline;
    return this.storage.get(node.pieceCid);
  }

  /** Adopted Filecoin Drive file: unwrap UnixFS from its CAR piece; an imported CAR is served raw. */
  async #readUnixfs(node: FileNode): Promise<Uint8Array> {
    const piece = node.located ?? node.pieceCid;
    let bytes = this.#pieceBytes.get(piece);
    if (!bytes) {
      bytes = await this.storage.get(piece);
      this.#pieceBytes.set(piece, bytes);
    }
    const raw = looksLikeCar(bytes) ? bytes : unpadPiece(bytes);
    if (node.importedCar) return raw;
    let car = this.#unixfsCars.get(piece);
    if (!car) {
      car = parseUnixfsCar(raw);
      this.#unixfsCars.set(piece, car);
    }
    return readUnixfsFile(car, node.pieceCid);
  }

  async #blockFromPiece(piece: string, cid: string): Promise<Uint8Array | undefined> {
    const cached = this.#blockIndex.get(cid);
    if (cached) return cached;
    const range = this.#ranges.get(piece)?.get(cid);
    if (range && this.storage.getRange) {
      const slice = await this.storage.getRange(piece, range.offset, range.length);
      this.#blockIndex.set(cid, slice);
      return slice;
    }
    return undefined;
  }

  async #ensurePiece(piece: string): Promise<void> {
    if (this.#pieceBytes.has(piece)) return;
    const bytes = await this.storage.get(piece);
    this.#pieceBytes.set(piece, bytes);
    if (!isCar(bytes)) return;
    const car = decodeCar(bytes);
    this.#ranges.set(piece, car.ranges);
    for (const [cid, block] of car.blocks) this.#blockIndex.set(cid, block);
  }

  async #upload(
    data: Uint8Array | ReadableStream<Uint8Array>,
    opts: PutOptions | undefined,
    mtime: number,
  ): Promise<Omit<FileNode, "type" | "name">> {
    const mime = opts?.mime;
    const plain = isByteStream(data) ? await readStream(data) : data;
    if (this.#cryptoKey) {
      const sealed = this.#perFileKey ? await this.#sealPerFile(plain) : await encryptBytes(this.#cryptoKey, plain, FILE_AAD);
      const pieceCid = await contentCid(sealed.ciphertext);
      this.#blobs.set(pieceCid, sealed.ciphertext);
      const file: Omit<FileNode, "type" | "name"> = {
        pieceCid,
        size: plain.byteLength,
        mtime,
        enc: { alg: "A256GCM", iv: sealed.iv },
      };
      if (mime) file.mime = mime;
      stampShare(file, opts);
      return file;
    }
    const pieceCid = await contentCid(plain);
    this.#blobs.set(pieceCid, plain);
    const file: Omit<FileNode, "type" | "name"> = { pieceCid, size: plain.byteLength, mtime };
    if (mime) file.mime = mime;
    stampShare(file, opts);
    return file;
  }

  /** Change the save behaviour after open (the app opens volumes inside the session helper). */
  configure(options: Pick<OpenVolumeOptions, "optimistic" | "onSave" | "pending" | "saveAttempts" | "retryDelayMs" | "onConflict">): void {
    if (options.optimistic !== undefined) this.optimistic = options.optimistic;
    if (options.onSave) this.onSave = options.onSave;
    if (options.pending) this.pending = options.pending;
    if (options.saveAttempts !== undefined) this.saveAttempts = options.saveAttempts;
    if (options.retryDelayMs !== undefined) this.retryDelayMs = options.retryDelayMs;
    if (options.onConflict) this.onConflict = options.onConflict;
  }

  /**
   * Resolves when every save so far is confirmed on chain (or has rolled back). Optimistic saves finish in the background.
   *
   * `{ pieces: false }` resolves as soon as every registry commit has landed (or been recovered / rolled back), without
   * waiting for the provider to report `pieces/added`. The provider confirmation, and its re-upload on failure, keep
   * running in the background and a failure still rolls the save back (`rolled-back` event). The app's Save indicator
   * uses this: the commit is what the user can see, and the add-pieces transaction is validated before it is broadcast.
   */
  async settled(options: { pieces?: boolean } = {}): Promise<void> {
    if (options.pieces === false) {
      while (this.#flushing || this.#queue.length || this.#commitLanding.size) {
        await Promise.all([this.#flushing, ...this.#commitLanding]);
      }
      return;
    }
    while (this.#flushing || this.#queue.length || this.#background.size) {
      await Promise.all([this.#flushing, ...this.#background]);
    }
  }

  /** True while an optimistic save's registry commit is broadcast but has not landed. */
  get commitLanding(): boolean {
    return this.#commitLanding.size > 0;
  }

  /** Background saves whose registry commit has not landed yet (a subset of `#background`). */
  #commitLanding = new Set<Promise<void>>();

  #queue: { mutate: (tree: DirNode) => DirNode; resolve: () => void; reject: (error: unknown) => void }[] = [];
  #flushing: Promise<void> | null = null;
  #background = new Set<Promise<void>>();
  /** Uploads still being prepared locally (hashing / sealing): their edit joins the next batch. */
  #incoming = 0;
  #intakeWaiters: (() => void)[] = [];

  #intakeDone(): void {
    this.#incoming = Math.max(0, this.#incoming - 1);
    if (this.#incoming === 0) for (const wake of this.#intakeWaiters.splice(0)) wake();
  }

  /**
   * Edits made outside `tx` are queued and applied, in order, onto the latest manifest in one commit: several uploads,
   * or a rename and a move, issued together become one piece and one add-pieces transaction.
   */
  #edit(mutate: (tree: DirNode) => DirNode): Promise<void> {
    if (this.#txDepth > 0) {
      const current = this.#pending ?? this.#baseTree;
      this.#pending = mutate(current);
      return Promise.resolve();
    }
    return new Promise<void>((resolve, reject) => {
      this.#queue.push({ mutate, resolve, reject });
      this.#flushing ??= this.#drain();
    });
  }

  async #drain(): Promise<void> {
    try {
      await this.#drainLoop();
    } finally {
      // Synchronously with the loop ending, so an edit issued by a resolved caller starts a new drain.
      this.#flushing = null;
    }
  }

  async #drainLoop(): Promise<void> {
    // Let edits issued in the same tick, and uploads still being prepared, join the batch.
    await Promise.resolve();
    while (this.#queue.length) {
      while (this.#incoming > 0) await new Promise<void>((resolve) => this.#intakeWaiters.push(resolve));
      const batch = this.#queue.splice(0);
      try {
        await this.#reload();
      } catch (error) {
        for (const op of batch) op.reject(error);
        continue;
      }
      const basePiece = this.#basePiece;
      const baseTree = this.#baseTree;
      let tree = baseTree;
      const applied: typeof batch = [];
      for (const op of batch) {
        try {
          tree = op.mutate(tree);
          applied.push(op);
        } catch (error) {
          op.reject(error);
        }
      }
      if (sameTree(baseTree, tree)) {
        for (const op of applied) op.resolve();
        continue;
      }
      try {
        this.#emit({ type: "saving", ops: applied.length });
        await this.#commitTree(basePiece, baseTree, tree);
        for (const op of applied) op.resolve();
      } catch (error) {
        this.#emit({ type: "failed", error: message(error) });
        for (const op of applied) op.reject(error);
      }
    }
  }

  #emit(event: SaveEvent): void {
    try {
      this.onSave?.(event);
    } catch {
      // A UI listener must never break a save.
    }
  }

  async #retrying<T>(stage: "upload" | "commit" | "confirm", run: () => Promise<T>): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await run();
      } catch (error) {
        if (error instanceof RegistryCasConflict || PERMANENT.test(message(error)) || attempt >= this.saveAttempts) throw error;
        const delayMs = Math.min(this.retryDelayMs * 2 ** (attempt - 1), 15_000);
        this.#emit({ type: "retry", stage, attempt, delayMs, error: message(error) });
        await sleep(delayMs);
      }
    }
  }

  async #read(): Promise<DirNode> {
    if (this.#txDepth > 0 && this.#pending) return this.#pending;
    await this.#reload();
    return this.#baseTree;
  }

  async #reload(): Promise<void> {
    const head = await this.registry.head(this.owner, this.ns, this.key);
    const cid = bytesToPieceCid(head.pieceCid);
    if (this.#loaded && cid === this.#basePiece && head.version === this.#baseVersion) return;
    // A lagging RPC node can still report the head from before our own commit: never step back to it
    // (Delete forever would see the deleted file's piece as live and schedule no removal).
    if (this.#loaded && head.version < this.#baseVersion) return;
    this.#basePiece = cid;
    this.#baseVersion = head.version;
    this.#baseTree = cid === "" ? emptyDir() : await this.#load(cid);
    this.#loaded = true;
  }

  async #commitTree(basePiece: string, baseTree: DirNode, next: DirNode, background = false): Promise<void> {
    // The registry's compare-and-swap needs an earlier optimistic save's commit landed (or rolled back) before this one is
    // broadcast, but not before this save's bytes go to the provider: the upload and its add-pieces overlap that wait
    // (see the wait below, after the piece is parked). The provider's pieces/added confirmation of the earlier save keeps
    // running in the background and does not hold this one up.
    let prevPiece = basePiece;
    let base = baseTree;
    let ours = next;
    const stagedIds = new Set<string>();
    const fail = async (error: unknown): Promise<never> => {
      for (const id of stagedIds) await this.#clearPending(id, "");
      throw error;
    };
    for (let attempt = 1; attempt <= this.maxRetries; attempt++) {
      const baseVersion = this.#baseVersion;
      const seenBase = this.#basePiece;
      let staged: StagedRoot;
      try {
        staged = await this.#retrying("upload", () => this.#storeRoot(ours, prevPiece, stagedIds));
      } catch (error) {
        return fail(error);
      }
      const pieceCid = staged.pieceCid;
      this.#emit({ type: "parked", pieceCid });
      if (!background && attempt === 1) {
        try {
          this.#txParked?.(pieceCid);
        } catch {
          // A UI hook must never break a save.
        }
      }
      // Chain wait, after the bytes are with the provider: build the commit on a landed head. If an earlier save rolled back
      // meanwhile, re-merge onto the head it left and store the root again.
      while (!background && this.#commitLanding.size) await Promise.all([...this.#commitLanding]);
      if (!background && this.#loaded && this.#basePiece !== seenBase) {
        const theirs = this.#baseTree;
        ours = mergeTrees(base, ours, theirs, { onConflict: this.onConflict });
        base = theirs;
        prevPiece = this.#basePiece;
        continue;
      }
      try {
        const committing = this.#startCommit(pieceCid, prevPiece);
        // Optimistic: the save is shown once the piece is parked and the commit is broadcast.
        if (this.optimistic) await Promise.race([committing.submitted, committing.done.then(() => undefined)]);
        const record = this.optimistic ? await committing.settledEarly() : await committing.done;
        const committedOn = this.#baseVersion;
        this.#basePiece = pieceCid;
        // The record's version can come from a lagging head read (no decodable event in the receipt):
        // our commit is at least one past the version we built on.
        this.#baseVersion = record ? (record.version > committedOn ? record.version : committedOn + 1n) : committedOn + 1n;
        this.#baseTree = ours;
        this.#loaded = true;
        this.#cache.set(pieceCid, ours);
        this.#emit({ type: "committed", pieceCid });
        if (this.optimistic && (!record || staged.confirmed)) this.#followUp({ staged, committing, prevPiece, base, ours, baseVersion });
        else {
          void this.#clearPending(staged.id, pieceCid);
          this.#emit({ type: "confirmed", pieceCid });
        }
        return;
      } catch (error) {
        if (!(error instanceof RegistryCasConflict)) return fail(error);
        if (attempt === this.maxRetries) return fail(new CasRetryError(this.maxRetries));
        const theirCid = bytesToPieceCid(error.currentPieceCid);
        if (theirCid === pieceCid) {
          // Our earlier attempt had landed after all.
          this.#basePiece = pieceCid;
          this.#baseVersion = error.currentVersion;
          this.#baseTree = ours;
          this.#cache.set(pieceCid, ours);
          return;
        }
        const theirs = theirCid === "" ? emptyDir() : await this.#load(theirCid);
        ours = mergeTrees(base, ours, theirs, { onConflict: this.onConflict });
        base = theirs;
        prevPiece = theirCid;
      }
    }
  }

  /** Broadcast the registry commit. `submitted` fires once it is on the wire, `done` when it is mined. */
  #startCommit(pieceCid: string, prevPiece: string): CommitHandle {
    let markSubmitted: () => void = () => undefined;
    const submitted = new Promise<void>((resolve) => (markSubmitted = resolve));
    const done = this.#retrying("commit", () =>
      retryTransient(() =>
        this.registry.commit({
          owner: this.owner,
          ns: this.ns,
          key: this.key,
          pieceCid: pieceCidToBytes(pieceCid),
          prevPieceCid: pieceCidToBytes(prevPiece),
          onSubmitted: markSubmitted,
        }),
      ),
    );
    done.catch(() => undefined);
    let result: Awaited<typeof done> | undefined;
    let failure: unknown;
    let finished = false;
    done.then(
      (record) => {
        result = record;
        finished = true;
      },
      (error: unknown) => {
        failure = error;
        finished = true;
      },
    );
    return {
      submitted,
      done,
      /** The record if already mined; `undefined` if only broadcast (it keeps going in `done`); throws if it failed. */
      async settledEarly() {
        await Promise.resolve();
        if (finished && failure !== undefined) throw failure;
        return finished ? result : undefined;
      },
    };
  }

  /** Confirm an optimistic save in the background: retry what failed, roll back if it cannot succeed. */
  #followUp(job: {
    staged: StagedRoot;
    committing: CommitHandle;
    prevPiece: string;
    base: DirNode;
    ours: DirNode;
    baseVersion: bigint;
  }): void {
    const { staged, committing } = job;
    let markLanded: () => void = () => undefined;
    const landing = new Promise<void>((resolve) => (markLanded = resolve));
    this.#commitLanding.add(landing);
    void landing.finally(() => this.#commitLanding.delete(landing));
    const run = async (): Promise<void> => {
      try {
        let failure: unknown;
        const [putOk, commitOk] = await Promise.all([
          (staged.confirmed ?? Promise.resolve()).then(() => true, (error: unknown) => ((failure = error), false)),
          committing.done.then(
            () => (markLanded(), true),
            (error: unknown) => ((failure = error), false),
          ),
        ]);
        if (!putOk) {
          // The provider's confirmation failed: upload the same piece again (same CID) and wait for it.
          await this.#retrying("confirm", async () => {
            await this.storage.put(staged.car, staged.metadata ? { metadata: staged.metadata } : undefined);
          });
        }
        if (!commitOk && !(failure instanceof RegistryCasConflict)) {
          const head = await this.registry.head(this.owner, this.ns, this.key);
          if (bytesToPieceCid(head.pieceCid) !== staged.pieceCid) {
            await this.#retrying("commit", async () => {
              await retryTransient(() =>
                this.registry.commit({
                  owner: this.owner,
                  ns: this.ns,
                  key: this.key,
                  pieceCid: pieceCidToBytes(staged.pieceCid),
                  prevPieceCid: pieceCidToBytes(job.prevPiece),
                }),
              );
            });
          }
        } else if (!commitOk) {
          // The contract's compare-and-swap lost a race after broadcast: merge onto the new head.
          await this.#recommitMerged(job.base, job.ours);
        }
        await this.#clearPending(staged.id, staged.pieceCid);
        this.#emit({ type: "confirmed", pieceCid: staged.pieceCid });
      } catch (error) {
        await this.#rollback(job, error);
      } finally {
        markLanded();
      }
    };
    const tracked = run().catch(() => undefined);
    this.#background.add(tracked);
    void tracked.finally(() => this.#background.delete(tracked));
  }

  async #recommitMerged(base: DirNode, ours: DirNode): Promise<void> {
    const head = await this.registry.head(this.owner, this.ns, this.key);
    const theirCid = bytesToPieceCid(head.pieceCid);
    const theirs = theirCid === "" ? emptyDir() : await this.#load(theirCid);
    const merged = mergeTrees(base, ours, theirs, { onConflict: this.onConflict });
    this.#basePiece = theirCid;
    this.#baseVersion = head.version;
    this.#baseTree = theirs;
    await this.#commitTreeNow(theirCid, theirs, merged);
  }

  /** A confirmed (non-optimistic) commit used by recovery paths. */
  async #commitTreeNow(basePiece: string, baseTree: DirNode, next: DirNode): Promise<void> {
    const saved = this.optimistic;
    this.optimistic = false;
    try {
      await this.#commitTree(basePiece, baseTree, next, true);
    } finally {
      this.optimistic = saved;
    }
  }

  /** The save could not be completed: take our change back out of the shown tree and tell the UI. */
  async #rollback(job: { staged: { pieceCid: string; id: string }; prevPiece: string; base: DirNode; ours: DirNode; baseVersion: bigint }, cause: unknown): Promise<void> {
    await this.#clearPending(job.staged.id, job.staged.pieceCid);
    try {
      const head = await this.registry.head(this.owner, this.ns, this.key);
      const headCid = bytesToPieceCid(head.pieceCid);
      if (headCid === job.staged.pieceCid) {
        // Nobody built on our commit: point the registry back at the manifest we started from (no upload needed).
        const record = await this.#retrying("commit", () =>
          retryTransient(() =>
            this.registry.commit({
              owner: this.owner,
              ns: this.ns,
              key: this.key,
              pieceCid: pieceCidToBytes(job.prevPiece),
              prevPieceCid: pieceCidToBytes(job.staged.pieceCid),
            }),
          ),
        );
        this.#basePiece = job.prevPiece;
        this.#baseVersion = record.version > head.version ? record.version : head.version + 1n;
        this.#baseTree = job.base;
      } else if (head.version > job.baseVersion) {
        // Our commit landed (or others built on it): commit the inverse of our change.
        const latest = headCid === "" ? emptyDir() : await this.#load(headCid);
        const target = mergeTrees(job.ours, job.base, latest, { onConflict: this.onConflict });
        this.#basePiece = headCid;
        this.#baseVersion = head.version;
        this.#baseTree = latest;
        await this.#commitTreeNow(headCid, latest, target);
      } else {
        // The commit never landed: step the local view back to what the chain has.
        this.#basePiece = bytesToPieceCid(head.pieceCid);
        this.#baseVersion = head.version;
        this.#baseTree = headCid === "" ? emptyDir() : await this.#load(headCid);
      }
    } catch {
      // The chain is unreachable: force the next read to reload from it.
      this.#loaded = false;
    }
    this.#emit({ type: "rolled-back", pieceCid: job.staged.pieceCid, error: message(cause) });
  }

  async #clearPending(id: string, _pieceCid: string): Promise<void> {
    try {
      await this.pending?.remove(id);
    } catch {
      // The record is only a reload aid.
    }
  }

  /**
   * Finish saves a previous page load left unconfirmed: upload each piece again (same CID), then make the registry
   * head include it, merging onto whatever others committed since.
   */
  async resumePending(): Promise<number> {
    if (!this.pending) return 0;
    let resumed = 0;
    for (let rec of await this.pending.list()) {
      try {
        await this.#reload();
        const put = await this.#retrying("upload", () => this.storage.put(rec.car, rec.metadata ? { metadata: rec.metadata } : undefined));
        rec = { ...rec, pieceCid: put.pieceCid };
        const head = await this.registry.head(this.owner, this.ns, this.key);
        const headCid = bytesToPieceCid(head.pieceCid);
        if (headCid !== rec.pieceCid) {
          const ours = await this.#load(rec.pieceCid);
          const base = rec.prevPiece === "" ? emptyDir() : await this.#load(rec.prevPiece);
          const theirs = headCid === "" ? emptyDir() : await this.#load(headCid);
          const merged = mergeTrees(base, ours, theirs, { onConflict: this.onConflict });
          this.#basePiece = headCid;
          this.#baseVersion = head.version;
          this.#baseTree = theirs;
          this.#loaded = true;
          await this.#commitTreeNow(headCid, theirs, merged);
        }
        await this.pending.remove(rec.id);
        this.#emit({ type: "resumed", pieceCid: rec.pieceCid });
        resumed++;
      } catch (error) {
        this.#emit({ type: "failed", error: message(error) });
      }
    }
    return resumed;
  }

  async #storeRoot(dir: DirNode, prev: string, stagedIds?: Set<string>): Promise<StagedRoot> {
    const t = Math.floor(this.#now() / 1000);
    const stored = await this.#persistDir(dir, true, { prev, t });
    if (!stored.root) throw new Error("root manifest was not stored");
    const car = encodeCar(stored.root, stored.blocks);
    const metadata = commitMetadata({
      tree: dir,
      newBlocks: new Set(stored.blocks.keys()),
      manifestRoot: stored.root,
      volumeName: this.name,
      version: this.#baseVersion + 1n,
      encrypted: Boolean(this.#encryption || this.#perFileKey),
    });
    const id = `${this.owner}:${this.name}:${stored.root}`;
    const early = this.optimistic ? { early: true } : {};
    const putOptions: PutPieceOptions = { metadata, ...early };
    stagedIds?.add(id);
    // Keep the exact piece until the chain confirms it, so a reload can finish the save.
    if (this.pending) await this.pending.save({ id, pieceCid: "", prevPiece: prev, car, metadata }).catch(() => undefined);
    const uploaded = await this.storage.put(car, putOptions);
    if (this.pending) await this.pending.save({ id, pieceCid: uploaded.pieceCid, prevPiece: prev, car, metadata }).catch(() => undefined);
    const decoded = decodeCar(car);
    this.#pieceBytes.set(uploaded.pieceCid, car);
    this.#ranges.set(uploaded.pieceCid, decoded.ranges);
    for (const [cid, block] of stored.blocks) this.#blockIndex.set(cid, block);
    stampLocated(dir, uploaded.pieceCid, stored.blocks);
    for (const cid of stored.blocks.keys()) this.#blobs.delete(cid);
    this.#rootMeta.set(uploaded.pieceCid, { prev, t });
    return { pieceCid: uploaded.pieceCid, id, car, metadata, ...(uploaded.confirmed ? { confirmed: uploaded.confirmed } : {}) };
  }

  async #persistDir(dir: DirNode, isRoot: boolean, root?: { prev: string; t: number }): Promise<{ root?: string; entries: ManifestEntry[]; size: number; blocks: Map<string, Uint8Array> }> {
    const entries: ManifestEntry[] = [];
    const blocks = new Map<string, Uint8Array>();
    let size = 0;
    const children = [...dir.entries].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const child of children) {
      const sealed = await this.#sealName(child.name);
      if (child.type === "file") {
        size += child.size;
        const blob = this.#blobs.get(child.pieceCid);
        if (blob) blocks.set(child.pieceCid, blob);
        entries.push(fileEntry(child, sealed));
      } else {
        const nested = await this.#persistDir(child, false);
        size += nested.size;
        for (const [cid, block] of nested.blocks) blocks.set(cid, block);
        const entry: ManifestEntry = {
          name: sealed.name,
          type: "dir",
          size: nested.size,
          mtime: child.mtime,
        };
        const enc = packEnc(undefined, sealed.nameIv);
        if (enc) entry.enc = enc;
        if (nested.root) entry.pieceCid = nested.root;
        else entry.entries = nested.entries;
        entries.push(entry);
      }
    }
    const located = isRoot ? locatedIndex(dir, blocks) : undefined;
    const manifest: Manifest = { v: 1, mtime: dir.mtime, entries };
    if (located && Object.keys(located).length > 0) manifest.located = located;
    if (root) {
      manifest.prev = root.prev;
      manifest.t = root.t;
    }
    const bytes = manifestBytes(manifest);
    if (isRoot || bytes.byteLength > this.dirThreshold) {
      const root = await contentCid(bytes);
      blocks.set(root, bytes);
      return { root, entries, size, blocks };
    }
    return { entries, size, blocks };
  }

  async #load(pieceCid: string, ctx?: HydrateCtx): Promise<DirNode> {
    const cached = this.#cache.get(pieceCid);
    if (cached) return cached;
    const inline = this.#blockIndex.get(pieceCid);
    if (inline && ctx) {
      const tree = await this.#hydrate(parseManifest(inline), ctx);
      this.#cache.set(pieceCid, tree);
      return tree;
    }
    const bytes = await this.#fetchPiece(pieceCid);
    if (isCar(bytes)) {
      const car = decodeCar(bytes);
      this.#ranges.set(pieceCid, car.ranges);
      for (const [cid, block] of car.blocks) this.#blockIndex.set(cid, block);
      const root = car.blocks.get(car.root);
      if (!root) throw new Error("CAR root block is missing");
      const manifest = parseManifest(root);
      this.#rootMeta.set(pieceCid, { prev: manifest.prev, t: manifest.t });
      const tree = await this.#hydrate(manifest, { piece: pieceCid, located: manifest.located });
      this.#cache.set(pieceCid, tree);
      return tree;
    }
    const manifest = parseManifest(bytes);
    if (!ctx) this.#rootMeta.set(pieceCid, { prev: manifest.prev, t: manifest.t });
    const tree = await this.#hydrate(manifest, ctx ?? { piece: pieceCid, located: manifest.located });
    this.#cache.set(pieceCid, tree);
    return tree;
  }

  async #fetchPiece(piece: string): Promise<Uint8Array> {
    const cached = this.#pieceBytes.get(piece);
    if (cached) return cached;
    const bytes = await this.storage.get(piece);
    this.#pieceBytes.set(piece, bytes);
    return bytes;
  }

  async #hydrate(manifest: Manifest, ctx?: HydrateCtx): Promise<DirNode> {
    const entries: Node[] = [];
    const seen = new Set<string>();
    const located = ctx?.located ?? manifest.located;
    const nextCtx: HydrateCtx | undefined = ctx ? { piece: ctx.piece, located } : undefined;
    for (const entry of manifest.entries) {
      const name = await this.#openName(entry.name, entry.enc?.nameIv);
      if (seen.has(name)) throw new Error(`duplicate manifest name: ${name}`);
      seen.add(name);
      if (entry.type === "file") {
        if (!entry.pieceCid) throw new Error("file entry is missing pieceCid");
        const file: FileNode = {
          type: "file",
          name,
          pieceCid: entry.pieceCid,
          size: entry.size,
          mtime: entry.mtime,
        };
        if (ctx && this.#blockIndex.has(entry.pieceCid)) file.located = ctx.piece;
        else if (located?.[entry.pieceCid]) file.located = located[entry.pieceCid];
        if (entry.mime !== undefined) file.mime = entry.mime;
        if (entry.ipfs !== undefined) file.ipfs = entry.ipfs;
        if (entry.importedCar) file.importedCar = true;
        if (entry.format === "unixfs") {
          file.format = "unixfs";
          if (entry.located) file.located = entry.located;
        }
        if (entry.enc?.iv) file.enc = { alg: "A256GCM", iv: entry.enc.iv };
        entries.push(file);
      } else if (entry.entries) {
        const child = await this.#hydrate({ v: 1, mtime: entry.mtime, entries: entry.entries }, nextCtx);
        child.name = name;
        child.mtime = entry.mtime;
        entries.push(child);
      } else if (entry.pieceCid) {
        const child = structuredClone(await this.#load(entry.pieceCid, nextCtx));
        child.name = name;
        child.mtime = entry.mtime;
        entries.push(child);
      } else {
        entries.push({ type: "dir", name, mtime: entry.mtime, entries: [] });
      }
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    return { type: "dir", name: "", mtime: manifest.mtime, entries };
  }

  /** Content key for one file: the volume key, or (private volumes) a key derived from it and the IV. */
  async #fileKey(iv: string): Promise<CryptoKey> {
    if (!this.#perFileKey) return this.#cryptoKey!;
    return aesKey(await fileKeyBytes(this.#perFileKey, iv));
  }

  async #sealPerFile(plain: Uint8Array): Promise<{ ciphertext: Uint8Array; iv: string }> {
    const ivBytes = crypto.getRandomValues(new Uint8Array(12));
    const iv = bytesToBase64(ivBytes);
    const key = await this.#fileKey(iv);
    const ciphertext = new Uint8Array(
      await crypto.subtle.encrypt({ name: "AES-GCM", iv: ivBytes, additionalData: asBuffer(utf8(FILE_AAD)) }, key, asBuffer(plain)),
    );
    return { ciphertext, iv };
  }

  /**
   * What a single-file share link needs (private volumes only): the content CID, the piece that holds
   * its block, its IV and its own key. The key opens this file and nothing else.
   */
  async fileShareInfo(path: string): Promise<{ contentCid: string; piece: string; iv: string; fileKey: Uint8Array; size: number; mime?: string }> {
    if (!this.#perFileKey) throw new Error("only private volumes have per-file keys");
    const norm = normalizePath(path);
    const node = find(await this.#read(), norm);
    if (!node) throw new NotFoundError(norm);
    if (node.type !== "file") throw new IsADirectoryError(norm);
    if (!node.enc?.iv) throw new Error("this file is not encrypted");
    const piece = node.located ?? this.#basePiece;
    if (!piece) throw new Error("this file has not been saved yet");
    const out: { contentCid: string; piece: string; iv: string; fileKey: Uint8Array; size: number; mime?: string } = {
      contentCid: node.pieceCid,
      piece,
      iv: node.enc.iv,
      fileKey: await fileKeyBytes(this.#perFileKey, node.enc.iv),
      size: node.size,
    };
    if (node.mime) out.mime = node.mime;
    return out;
  }

  async #sealName(name: string): Promise<{ name: string; nameIv?: string }> {
    if (!this.#cryptoKey) return { name };
    const sealed = await encryptBytes(this.#cryptoKey, utf8(name), NAME_AAD);
    return { name: bytesToBase64Url(sealed.ciphertext), nameIv: sealed.iv };
  }

  async #openName(name: string, nameIv: string | undefined): Promise<string> {
    if (!this.#cryptoKey) return name;
    if (!nameIv) throw new Error("encrypted volume entry is missing nameIv");
    return decodeUtf8(await decryptBytes(this.#cryptoKey, base64UrlToBytes(name), nameIv, NAME_AAD));
  }
}

interface HydrateCtx {
  piece: string;
  located?: Record<string, string>;
}

function locatedIndex(dir: DirNode, blocks: ReadonlyMap<string, Uint8Array>): Record<string, string> {
  const located: Record<string, string> = {};
  const walk = (node: DirNode): void => {
    for (const child of node.entries) {
      if (child.type === "dir") walk(child);
      else if (child.format !== "unixfs" && child.located && !blocks.has(child.pieceCid)) located[child.pieceCid] = child.located;
    }
  };
  walk(dir);
  return located;
}

function stampLocated(dir: DirNode, piece: string, blocks: ReadonlyMap<string, Uint8Array>): void {
  for (const child of dir.entries) {
    if (child.type === "dir") stampLocated(child, piece, blocks);
    else if (child.format !== "unixfs" && blocks.has(child.pieceCid)) child.located = piece;
  }
}

function fileEntry(file: FileNode, sealed: { name: string; nameIv?: string }): ManifestEntry {
  const entry: ManifestEntry = {
    name: sealed.name,
    type: "file",
    size: file.size,
    mtime: file.mtime,
    pieceCid: file.pieceCid,
  };
  if (file.mime !== undefined) entry.mime = file.mime;
  if (file.ipfs !== undefined) entry.ipfs = file.ipfs;
  if (file.importedCar) entry.importedCar = true;
  if (file.format === "unixfs") {
    entry.format = "unixfs";
    if (file.located) entry.located = file.located;
  }
  const enc = packEnc(file.enc?.iv, sealed.nameIv);
  if (enc) entry.enc = enc;
  return entry;
}

function stampShare(file: Omit<FileNode, "type" | "name">, opts: PutOptions | undefined): void {
  if (opts?.ipfs) file.ipfs = opts.ipfs;
  if (opts?.importedCar) file.importedCar = true;
}

function packEnc(iv: string | undefined, nameIv: string | undefined): ManifestEnc | undefined {
  if (!iv && !nameIv) return undefined;
  const enc: ManifestEnc = { alg: "A256GCM" };
  if (iv) enc.iv = iv;
  if (nameIv) enc.nameIv = nameIv;
  return enc;
}
