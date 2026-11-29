/** Per-piece options. `metadata` is Synapse piece metadata (Filecoin Drive reads `label`, `path`, `ipfsRootCID`). */
export interface PutPieceOptions {
  metadata?: Record<string, string>;
  /**
   * Resolve once the provider has the piece parked and the add-pieces transaction is submitted, without waiting for
   * on-chain confirmation. The result then carries `confirmed`, which settles when the chain confirms (or rejects).
   */
  early?: boolean;
  /**
   * Runs after the provider has the bytes and before the add-pieces transaction is requested. The upload to the
   * provider proceeds in parallel with whatever this waits for (e.g. a fresh session key landing on chain).
   */
  beforeAdd?: () => Promise<void>;
}

export interface PutResult {
  pieceCid: string;
  size: number;
  /** Only with `early`: settles when the add-pieces transaction is confirmed on chain; rejects if it fails. */
  confirmed?: Promise<void>;
}

/** Content-addressed piece store. The Synapse adapter is the production implementation. */
export interface Storage {
  put(data: Uint8Array | ReadableStream<Uint8Array>, options?: PutPieceOptions): Promise<PutResult>;
  get(pieceCid: string): Promise<Uint8Array>;
  /** Optional byte range inside a piece. Offsets are into the unpadded payload. */
  getRange?(pieceCid: string, offset: number, length: number): Promise<Uint8Array>;
  /** Optional: every piece CID currently in the backing dataset. */
  list?(): Promise<string[]>;
}
