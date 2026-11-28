// A TreFolders volume on devnet built the way packages/sponsored-client openSponsoredVolume builds it: Synapse with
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
export function relayedWallet(sp: Sponsor, user: Onboarded) {
  const dn = loadDevnet();
  const reads = http(dn.rpc)({ chain: dn.chain as never });
  return createWalletClient({
    account: user.account,
    chain: dn.chain as never,
    transport: custom({
      async request({ method, params }: { method: string; params?: unknown }) {
        if (method === "eth_sendTransaction") {
          const [tx] = params as [{ to?: Address; data?: Hex; input?: Hex }];
          const out = await relay(sp, user.account, user.session, { target: tx.to!, data: (tx.data ?? tx.input)! });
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
  opts: { name?: string; encryption?: OpenVolumeOptions["encryption"]; wrapStorage?: (s: Storage, synapse: Synapse) => Promise<Storage> | Storage } = {},
): Promise<DevnetVolume> {
  const dn = loadDevnet();
  const st = readState();
  const synapse = devnetSynapse(user);
  let storage: Storage = createSynapseStorage(synapse as never, { dataSetId: BigInt(dataSetId), copies: 1 });
  if (opts.wrapStorage) storage = await opts.wrapStorage(storage, synapse);
  const registry = createViemRegistry({ address: st.registry, publicClient: dn.pub as never, walletClient: relayedWallet(sp, user) as never, fromBlock: 0n, signer: "auto", abiVersion: 2, maxBlockRange: 5_000n, scanCache: null });
  const volume = await openVolume({ storage, registry, owner: user.account, name: opts.name ?? "My Drive", ...(opts.encryption ? { encryption: opts.encryption } : {}) });
  return { synapse, storage, volume, providers: dn.providers.map((p) => p.serviceURL) };
}
