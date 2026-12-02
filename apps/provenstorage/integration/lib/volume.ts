// A ProvenStorage volume on devnet built the way packages/sponsored-client openSponsoredVolume builds it: Synapse with
// the account as payer and the browser session key (SessionKeyRegistry scopes), registry commits relayed by the
// sponsor as session-key-signed Executes. Nothing here holds FIL.
import { Synapse } from "@filoz/synapse-sdk";
import { AddPiecesPermission, CreateDataSetPermission, DeleteDataSetPermission, SchedulePieceRemovalsPermission, fromSecp256k1 } from "@filoz/synapse-core/session-key";
import { createSynapseStorage, createViemRegistry, openVolume, type OpenVolumeOptions, type Storage, type Volume } from "fil-folders";
import { createWalletClient, custom, http, numberToHex, type Address, type Hex } from "viem";
import { readState } from "./deploy.js";
import { loadDevnet } from "./devnet.js";
import type { Onboarded } from "./onboard.js";
import { relay } from "./relay.js";
import type { Sponsor } from "./sponsor.js";

/** Per-stage timestamps (ms since the trace was created) for profiling the save path. */
export class Trace {
  readonly t0 = Date.now();
  readonly events: { at: number; stage: string }[] = [];
  mark(stage: string) {
    this.events.push({ at: Date.now() - this.t0, stage });
  }
  reset() {
    this.events.length = 0;
    (this as { t0: number }).t0 = Date.now();
  }
  table(title: string): string {
    const rows = this.events.map((e, i) => `  +${String(e.at).padStart(7)} ms  (Δ${String(i ? e.at - this.events[i - 1]!.at : e.at).padStart(7)})  ${e.stage}`);
    return `${title}\n${rows.join("\n")}`;
  }
}

export interface DevnetVolume {
  synapse: Synapse;
  storage: Storage;
  volume: Volume;
  providers: string[];
}

export function devnetSynapse(user: Onboarded): Synapse {
  const dn = loadDevnet();
  const sessionKey = fromSecp256k1({
    privateKey: user.session.key,
    root: user.account,
    chain: dn.chain as never,
    transport: http(dn.rpc),
    expirations: {
      [CreateDataSetPermission]: user.sessionExpiry,
      [AddPiecesPermission]: user.sessionExpiry,
      [SchedulePieceRemovalsPermission]: user.sessionExpiry,
      [DeleteDataSetPermission]: user.sessionExpiry,
    },
  } as never);
  // Same shape as sponsored-client publicTransport: a custom transport over the public RPC (the account is json-rpc).
  const reads = http(dn.rpc)({ chain: dn.chain as never });
  const transport = custom({ request: (args: { method: string; params?: unknown }) => reads.request(args as never) });
  return Synapse.create({ account: user.account, chain: dn.chain as never, transport, source: "fifolders", sessionKey } as never) as unknown as Synapse;
}

/** Wallet client whose sends become session-key Executes relayed by the sponsor (sponsoredTransport, devnet edition). */
export function relayedWallet(sp: Sponsor, user: Onboarded, trace?: Trace) {
  const dn = loadDevnet();
  const reads = http(dn.rpc)({ chain: dn.chain as never });
  return createWalletClient({
    account: user.account,
    chain: dn.chain as never,
    transport: custom({
      async request({ method, params }: { method: string; params?: unknown }) {
        if (method === "eth_sendTransaction") {
          const [tx] = params as [{ to?: Address; data?: Hex; input?: Hex }];
          trace?.mark("sponsor /execute start");
          const out = await relay(sp, user.account, user.session, { target: tx.to!, data: (tx.data ?? tx.input)! });
          trace?.mark(`sponsor /execute answered ${out.status} (tx broadcast)`);
          if (out.status !== 200) throw new Error(`relay ${out.status}: ${out.json.error}`);
          return out.json.hash;
        }
        if (method === "eth_accounts" || method === "eth_requestAccounts") return [user.account];
        if (method === "eth_chainId") return numberToHex(dn.chainId);
        return reads.request({ method, params } as never);
      },
    }),
  });
}

export async function openDevnetVolume(
  sp: Sponsor,
  user: Onboarded,
  dataSetId: string,
  opts: { name?: string; encryption?: OpenVolumeOptions["encryption"]; wrapStorage?: (s: Storage, synapse: Synapse) => Promise<Storage> | Storage; trace?: Trace; volumeOptions?: Partial<OpenVolumeOptions> } = {},
): Promise<DevnetVolume> {
  const dn = loadDevnet();
  const st = readState();
  const synapse = devnetSynapse(user);
  const trace = opts.trace;
  let storage: Storage = createSynapseStorage(synapse as never, {
    dataSetId: BigInt(dataSetId),
    copies: 1,
    ...(trace
      ? {
          onReplication: (n) => {
            const row = n.providers[0];
            trace.mark(`synapse notice: ${n.phase}${row?.transactionHash ? " tx=" + row.transactionHash.slice(0, 10) : ""}${row?.confirmed ? " confirmed" : ""}`);
          },
        }
      : {}),
  });
  if (trace) {
    const inner = storage;
    storage = { ...inner, put: async (data, o) => { trace.mark(`storage.put start (${(data as Uint8Array).byteLength ?? "stream"} B)`); const r = await inner.put(data, o); trace.mark(`storage.put done ${r.pieceCid.slice(0, 14)}`); (r as { confirmed?: Promise<void> }).confirmed?.then(() => trace.mark("addPieces confirmed on chain"), () => trace.mark("addPieces confirmation FAILED")); return r; } };
  }
  storage = withRetrievalRetry(storage, dn.providers.map((p) => p.serviceURL));
  if (opts.wrapStorage) storage = await opts.wrapStorage(storage, synapse);
  let registry = createViemRegistry({ address: st.registry, publicClient: dn.pub as never, walletClient: relayedWallet(sp, user, trace) as never, fromBlock: 0n, signer: "auto", abiVersion: 2, maxBlockRange: 5_000n, scanCache: null });
  if (trace) {
    const inner = registry;
    registry = Object.assign(Object.create(inner), { commit: async (input: Parameters<typeof inner.commit>[0]) => { trace.mark("registry.commit start"); const r = await inner.commit({ ...input, onSubmitted: (h) => { trace.mark("registry.commit broadcast"); input.onSubmitted?.(h); } }); trace.mark("registry.commit done (receipt)"); return r; } }) as typeof inner;
  }
  const volume = await openVolume({ storage, registry, owner: user.account, name: opts.name ?? "My Drive", ...(opts.volumeOptions ?? {}), ...(opts.encryption ? { encryption: opts.encryption } : {}) });
  return { synapse, storage, volume, providers: dn.providers.map((p) => p.serviceURL) };
}

/** Curio serves a freshly added piece only after it has indexed it (tens of seconds on devnet); the app covers that
 *  window with its piece fallback. Retry reads for up to 3 minutes so tests check content, not indexing latency. */
function withRetrievalRetry(storage: Storage, providers: string[]): Storage {
  // synapse-core 0.4.1's chainResolver (getPdpDataSets) reverts with DataSetNotLive against the newer FWSS/PDPVerifier
  // on foc-devnet, so StorageManager.download finds no provider. Fall back to the provider's /piece/<cid> like the
  // app's piece fallback does; fil-folders still verifies every block against its CID.
  const direct = async (piece: string): Promise<Uint8Array> => {
    for (const base of providers) {
      const response = await fetch(`${base.replace(/\/+$/, "")}/piece/${piece}`).catch(() => undefined);
      if (response?.ok) return new Uint8Array(await response.arrayBuffer());
    }
    throw new Error(`piece ${piece} not retrievable from any provider`);
  };
  const retry = async <T>(read: () => Promise<T>, fallback?: () => Promise<T>): Promise<T> => {
    const end = Date.now() + 180_000;
    for (;;) {
      try {
        return await read();
      } catch (error) {
        if (fallback) {
          const viaProvider = await fallback().catch(() => undefined);
          if (viaProvider !== undefined) return viaProvider;
        }
        if (Date.now() > end || !/retriev|download|fetch|404/i.test(String((error as Error).message))) throw error;
        await new Promise((resolve) => setTimeout(resolve, 3_000));
      }
    }
  };
  return {
    ...storage,
    put: (data, options) => storage.put(data, options),
    get: (piece) => retry(() => storage.get(piece), () => direct(piece)),
    ...(storage.getRange ? { getRange: (piece: string, offset: number, length: number) => retry(() => storage.getRange!(piece, offset, length)) } : {}),
    ...(storage.list ? { list: () => storage.list!() } : {}),
  };
}
