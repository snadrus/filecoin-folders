import { walletWithPublicReads } from "../split-transport.js";
import { withTransientRetry } from "fil-folders";
import { calibration, mainnet } from "@filoz/synapse-core/chains";
import { createSynapseStorage, createViemRegistry } from "fil-folders";
import { assertStorageReady, IDENTITY_INTENTS_SPONSORED, saveIdentity, type IdentityV1 } from "treperson/edit";
import { createPublicClient, createWalletClient, custom, getAddress, http, type Address, type Chain, type PublicClient } from "viem";
import {
  createPasskey,
  findExistingPasskey,
  findPasskeyAccount,
  findPasskeyByCredential,
  isSponsored,
  loadPasskey,
  loadSession,
  passkeyRpId,
  restore,
  savePasskey,
  settleReturnedCheckout,
  signIn,
  type ChainChoice,
  type Identity,
} from "@trefolders/sponsored-client";
import { discoverWallets } from "../eip6963.js";
import { readNetworkPreference } from "../network.js";
import { CALIBRATION_FROM_BLOCK, CALIBRATION_REGISTRY, CALIBRATION_RPC, MAINNET_RPC, ensureChain } from "../session.js";
import { INTENTS, watchWalletPrompts, withWalletIntent, labelMigration } from "../wallet-prompts.js";
import { IdentityBlocked, type IdentityIO } from "./io.js";
import { resolvePerson } from "../person.js";
import { CALIBRATION_TRECLUB, findMyClubs, rpcEthCall } from "treperson/clubs";
import { identityStorageFor } from "./private-seal.js";
import { PASSKEY_UNLOCK_INTENT, passkeyPrivateSigner } from "../private/key-source.js";
import type { WalletSigner } from "../private/private-volume.js";

type Provider = { request(args: { method: string; params?: unknown }): Promise<unknown> };

function chainOf(choice: ChainChoice): Chain {
  return (choice === "mainnet" ? mainnet : calibration) as Chain;
}

function registryOf(choice: ChainChoice): { address: Address; fromBlock: bigint } {
  if (choice === "mainnet") {
    const address = import.meta.env.VITE_FOLDER_REGISTRY_MAINNET;
    if (!address) throw new IdentityBlocked("FolderRegistry is coming soon on Filecoin mainnet.");
    return { address: getAddress(address), fromBlock: BigInt(import.meta.env.VITE_REGISTRY_FROM_BLOCK_MAINNET || "0") };
  }
  return { address: CALIBRATION_REGISTRY, fromBlock: CALIBRATION_FROM_BLOCK };
}

function passkeyAvailable(): boolean {
  return typeof navigator !== "undefined" && Boolean(navigator.credentials) && typeof globalThis.PublicKeyCredential !== "undefined";
}

/** Same chain + storage TreFolders uses: FolderRegistry pointer, Synapse piece in the sponsored (or wallet) dataset. */
export function createLiveIdentityIO(choice: ChainChoice = readNetworkPreference()): IdentityIO {
  let provider: Provider | null = null;
  const chain = chainOf(choice);
  const rpc = choice === "mainnet" ? MAINNET_RPC : CALIBRATION_RPC;
  const client = createPublicClient({ chain, transport: withTransientRetry(http(rpc)) }) as PublicClient;
  const publicTransport = custom({ request: (args: { method: string; params?: unknown }) => client.request(args as never) });

  async function getProvider(): Promise<Provider> {
    if (provider) return provider;
    const wallets = await discoverWallets();
    const raw = wallets[0]?.provider ?? (window as unknown as { ethereum?: Provider }).ethereum;
    if (!raw) throw new Error("No browser wallet found. Install one such as MetaMask.");
    provider = watchWalletPrompts(raw);
    return provider;
  }

  function walletIdentity(address: Address, p: Provider): Identity {
    return {
      kind: "wallet",
      address,
      sign: (typed) =>
        withWalletIntent(INTENTS.sponsoredRequest, () =>
          createWalletClient({ account: address, chain, transport: walletWithPublicReads(p, rpc) }).signTypedData(typed as never),
        ),
    };
  }

  async function finishSignIn(identity: Identity): Promise<string> {
    await settleReturnedCheckout({ chain: choice });
    const result = await signIn({ chain: choice, identity });
    if ("checkoutUrl" in result) {
      window.location.assign(result.checkoutUrl);
      throw new IdentityBlocked("Finish payment to set up your storage account, then return here to save.", result.checkoutUrl);
    }
    return result.payer;
  }

  return {
    authMode: () => ({
      sponsored: isSponsored(choice),
      passkeyAvailable: passkeyAvailable(),
      hasSavedPasskey: Boolean(loadPasskey()),
    }),
    async peek() {
      try {
        if (isSponsored(choice)) {
          await settleReturnedCheckout({ chain: choice });
          const session = await restore(choice);
          if (session) return session.payer.toLowerCase();
        }
        const accounts = (await (await getProvider()).request({ method: "eth_accounts" })) as string[];
        return accounts?.[0]?.toLowerCase() || null;
      } catch {
        return null;
      }
    },
    async connect() {
      if (isSponsored(choice) && passkeyAvailable()) return this.connectPasskey!(loadPasskey() ? "saved" : "new");
      return this.connectWallet!();
    },
    async connectPasskey(kind) {
      if (!passkeyAvailable()) throw new Error("This browser does not support passkeys.");
      let key = kind === "saved" ? loadPasskey() : null;
      if (kind === "existing" || (!key && kind !== "new" && kind !== "saved")) {
        key = await findExistingPasskey({
          byCredential: (id) => findPasskeyByCredential(id, choice),
          hasAccount: async (pub) => Boolean(await findPasskeyAccount(pub, choice)),
        });
      }
      if (kind === "new" || !key) key = await createPasskey("TreFolders");
      if (!key) throw new Error("No passkey was created.");
      savePasskey(key);
      return finishSignIn({ kind: "passkey", key });
    },
    async connectWallet() {
      const p = await getProvider();
      const accounts = (await withWalletIntent(INTENTS.connect, () => p.request({ method: "eth_requestAccounts" }))) as string[];
      const address = accounts?.[0];
      if (!address) throw new Error("The wallet returned no account.");
      if (isSponsored(choice)) return finishSignIn(walletIdentity(getAddress(address), p));
      return address.toLowerCase();
    },
    load: (address) => resolvePerson(address, choice, true),
    clubsAvailable: () => choice !== "mainnet" || Boolean(import.meta.env.VITE_TRECLUB_ADDRESS_MAINNET),
    async findClubs(address) {
      if (choice === "mainnet" && !import.meta.env.VITE_TRECLUB_ADDRESS_MAINNET) {
        throw new IdentityBlocked("TreClub is coming soon on Filecoin mainnet.");
      }
      const contract = choice === "mainnet"
        ? import.meta.env.VITE_TRECLUB_ADDRESS_MAINNET
        : (import.meta.env.VITE_TRECLUB_ADDRESS_CALIBRATION || CALIBRATION_TRECLUB);
      const rpc = choice === "mainnet" ? MAINNET_RPC : CALIBRATION_RPC;
      const found = await findMyClubs(address, { call: rpcEthCall(rpc), contract });
      await Promise.all(found.coworkers.map((a) => resolvePerson(a, choice).catch(() => null)));
      return found;
    },
    async save(address, identity: IdentityV1, onStep) {
      const owner = getAddress(address);
      if (isSponsored(choice)) {
        await settleReturnedCheckout({ chain: choice });
        let session = await restore(choice);
        if (!session || session.payer.toLowerCase() !== owner.toLowerCase()) {
          const passkey = loadPasskey();
          const p = passkey ? null : await getProvider();
          const ident: Identity = passkey
            ? { kind: "passkey", key: passkey }
            : walletIdentity(owner, p!);
          const result = await signIn({ chain: choice, identity: ident });
          if ("checkoutUrl" in result) {
            window.location.assign(result.checkoutUrl);
            throw new IdentityBlocked("Finish payment to set up your storage account, then save again.", result.checkoutUrl);
          }
          session = result;
        }
        if (session.payer.toLowerCase() !== owner.toLowerCase()) {
          throw new IdentityBlocked("This identity is for a different storage account. Sign in again, then save.");
        }
        const doc = { ...identity, address: session.payer };
        // A private (read=restricted) data set only accepts FEE-sealed pieces: seal the profile in FiPerson/identity.
        const passkey = loadPasskey();
        const keysmithSigner = async (): Promise<WalletSigner> => {
          if (passkey) {
            const rpId = passkeyRpId();
            return passkeyPrivateSigner({ credentialId: passkey.credentialId, ...(rpId ? { rpId } : {}), prompt: (run) => withWalletIntent(PASSKEY_UNLOCK_INTENT as never, run) });
          }
          const p = await getProvider();
          const accounts = (await p.request({ method: "eth_accounts" })) as string[];
          if (!accounts?.[0]) throw new Error("Connect the wallet that owns this storage account, then save again.");
          const eoa = getAddress(accounts[0]);
          return { address: eoa, signTypedData: (args) => createWalletClient({ account: eoa, chain, transport: walletWithPublicReads(p, rpc) }).signTypedData(args as never) };
        };
        const storage = await identityStorageFor({
          storage: session.storage,
          synapse: session.synapse as never,
          datasetId: session.datasetId,
          chainId: chain.id,
          wallet: keysmithSigner,
          session: loadSession(chain.id, session.payer),
          prompt: (intent, run) => withWalletIntent(intent as never, run),
        });
        return saveIdentity(doc, {
          storage,
          registry: session.registry,
          onStep,
          intents: IDENTITY_INTENTS_SPONSORED,
          withIntent: (intent, fn) => withWalletIntent(intent, fn),
        });
      }

      const p = await getProvider();
      onStep("Checking your storage setup…");
      await ensureChain(p as never, choice);
      const { Synapse } = await import("@filoz/synapse-sdk");
      const reader = new Synapse({ client: createWalletClient({ account: owner, chain, transport: publicTransport }) as never, source: "fifolders" } as never);
      const info = (await reader.payments.accountInfo()) as { funds?: bigint; availableFunds?: bigint };
      const approval = (await reader.payments.serviceApproval()) as unknown;
      const approved = Array.isArray(approval) ? Boolean(approval[0]) : Boolean((approval as { isApproved?: boolean } | null)?.isApproved);
      const found = await reader.storage.findDataSets({ address: owner });
      const live = found.filter((d: { isLive?: boolean }) => d.isLive !== false);
      const last = localStorage.getItem(`fifolders:dataset:${chain.id}:${owner.toLowerCase()}`);
      const dataset = live.find((d: { dataSetId: bigint }) => d.dataSetId.toString() === last) ?? live[live.length - 1];
      // Never approves, deposits or creates a dataset: those are TreFolders' cost-labeled steps.
      assertStorageReady({ funds: info.availableFunds ?? info.funds ?? 0n, approved, datasetId: dataset ? BigInt(dataset.dataSetId) : null });
      const synapse = Synapse.create({ account: owner, chain, transport: walletWithPublicReads(p, rpc), source: "fifolders" } as never);
      const storage = await identityStorageFor({
        storage: createSynapseStorage(synapse as never, { dataSetId: BigInt(dataset!.dataSetId), copies: 1, resolveOnAdded: true }),
        synapse: synapse as never,
        datasetId: BigInt(dataset!.dataSetId),
        chainId: chain.id,
        wallet: async () => ({ address: owner, signTypedData: (args) => createWalletClient({ account: owner, chain, transport: walletWithPublicReads(p, rpc) }).signTypedData(args as never) }),
        session: loadSession(chain.id, owner),
        prompt: (intent, run) => withWalletIntent(intent as never, run),
      });
      const registry = createViemRegistry({
        wrapMigration: labelMigration,
        ...registryOf(choice),
        publicClient: client,
        walletClient: createWalletClient({ account: owner, chain, transport: walletWithPublicReads(p, rpc) }),
        signer: "auto",
        scanCache: null,
      });
      return saveIdentity(identity as IdentityV1, { storage, registry, onStep, withIntent: (intent, fn) => withWalletIntent(intent, fn) });
    },
  };
}
