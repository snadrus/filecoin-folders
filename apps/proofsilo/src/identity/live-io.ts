import { walletWithPublicReads } from "../split-transport.js";
import { withTransientRetry } from "fil-folders";
import { calibration, mainnet } from "@filoz/synapse-core/chains";
import { createSynapseStorage, createViemRegistry } from "fil-folders";
import { assertStorageReady, IDENTITY_INTENTS_SPONSORED, saveIdentity, type IdentityV1 } from "proofperson/edit";
import { createPublicClient, createWalletClient, custom, getAddress, hexToBytes, http, type Address, type Chain, type PublicClient } from "viem";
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
} from "@proofsilo/sponsored-client";
import { discoverWallets } from "../eip6963.js";
import { readNetworkPreference } from "../network.js";
import { CALIBRATION_FROM_BLOCK, CALIBRATION_REGISTRY, CALIBRATION_RPC, MAINNET_RPC, ensureChain } from "../session.js";
import { INTENTS, watchWalletPrompts, withWalletIntent, labelMigration } from "../wallet-prompts.js";
import { IdentityBlocked, type IdentityIO } from "./io.js";
import { resolvePerson } from "../person.js";
import { CALIBRATION_TRECLUB, findMyClubs, rpcEthCall } from "proofperson/clubs";
import { identityStorageFor, privateIdentityCredential } from "./private-seal.js";
import { clubLinkUrl, openClubProfiles, ownerIdentityShareFragment, readClubFolder, rememberClubProfileLinks } from "proofperson/private";
import { CALIBRATION_TRECLUB_VAULT, findMyGroups } from "proofperson/groups";
import { deriveMemberKey } from "fil-folders/private";
import { CLUB_INTENTS } from "./club-intents.js";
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

/** Same chain + storage ProofSilo uses: FolderRegistry pointer, Synapse piece in the sponsored (or wallet) dataset. */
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

  /** Keysmith owner (`foc/own`): the passkey-derived key, else the connected wallet. Deterministic signer. */
  async function keysmithSigner(): Promise<WalletSigner> {
    const passkey = isSponsored(choice) ? loadPasskey() : null;
    if (passkey) {
      const rpId = passkeyRpId();
      return passkeyPrivateSigner({ credentialId: passkey.credentialId, ...(rpId ? { rpId } : {}), prompt: (run) => withWalletIntent(PASSKEY_UNLOCK_INTENT as never, run) });
    }
    const p = await getProvider();
    const accounts = (await p.request({ method: "eth_accounts" })) as string[];
    if (!accounts?.[0]) throw new Error("Connect the wallet that owns this storage account, then try again.");
    const eoa = getAddress(accounts[0]);
    return { address: eoa, signTypedData: (args) => createWalletClient({ account: eoa, chain, transport: walletWithPublicReads(p, rpc) }).signTypedData(args as never) };
  }

  /** The signed-in sponsored session for `owner`, or a clear "sign in again". */
  async function sessionFor(owner: Address) {
    await settleReturnedCheckout({ chain: choice });
    const session = await restore(choice);
    if (!session || session.payer.toLowerCase() !== owner.toLowerCase()) throw new IdentityBlocked("Sign in to ProofSilo with this account, then try again.");
    return session;
  }

  function clubContracts() {
    return {
      call: rpcEthCall(rpc),
      contract: choice === "mainnet" ? (import.meta.env.VITE_PROOFCLUB_ADDRESS_MAINNET || import.meta.env.VITE_TRECLUB_ADDRESS_MAINNET) : (import.meta.env.VITE_PROOFCLUB_ADDRESS_CALIBRATION || import.meta.env.VITE_TRECLUB_ADDRESS_CALIBRATION) || CALIBRATION_TRECLUB,
      vault: choice === "mainnet" ? (import.meta.env.VITE_PROOFCLUB_VAULT_ADDRESS_MAINNET || import.meta.env.VITE_TRECLUB_VAULT_ADDRESS_MAINNET) : (import.meta.env.VITE_PROOFCLUB_VAULT_ADDRESS_CALIBRATION || import.meta.env.VITE_TRECLUB_VAULT_ADDRESS_CALIBRATION) || CALIBRATION_TRECLUB_VAULT,
    };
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
      if (kind === "new" || !key) key = await createPasskey("ProofSilo");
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
    clubsAvailable: () => choice !== "mainnet" || Boolean((import.meta.env.VITE_PROOFCLUB_ADDRESS_MAINNET || import.meta.env.VITE_TRECLUB_ADDRESS_MAINNET)),
    async findClubs(address) {
      if (choice === "mainnet" && !(import.meta.env.VITE_PROOFCLUB_ADDRESS_MAINNET || import.meta.env.VITE_TRECLUB_ADDRESS_MAINNET)) {
        throw new IdentityBlocked("ProofClub is coming soon on Filecoin mainnet.");
      }
      const contract = choice === "mainnet"
        ? (import.meta.env.VITE_PROOFCLUB_ADDRESS_MAINNET || import.meta.env.VITE_TRECLUB_ADDRESS_MAINNET)
        : ((import.meta.env.VITE_PROOFCLUB_ADDRESS_CALIBRATION || import.meta.env.VITE_TRECLUB_ADDRESS_CALIBRATION) || CALIBRATION_TRECLUB);
      const rpc = choice === "mainnet" ? MAINNET_RPC : CALIBRATION_RPC;
      const found = await findMyClubs(address, { call: rpcEthCall(rpc), contract });
      await Promise.all(found.coworkers.map((a) => resolvePerson(a, choice).catch(() => null)));
      return found;
    },
    async clubLink(address) {
      const owner = getAddress(address);
      const signer = await keysmithSigner();
      const memberKey = await withWalletIntent(CLUB_INTENTS.memberKey as never, () => deriveMemberKey(signer, chain.id));
      let identityFragment = "";
      if (isSponsored(choice)) {
        const session = await sessionFor(owner);
        const opened = await privateIdentityCredential({
          synapse: session.synapse as never,
          datasetId: session.datasetId,
          chainId: chain.id,
          wallet: async () => signer,
          session: loadSession(chain.id, session.payer),
          prompt: (intent, run) => withWalletIntent(intent as never, run),
        });
        if (opened) {
          identityFragment = await withWalletIntent(CLUB_INTENTS.link as never, () =>
            ownerIdentityShareFragment({ credential: opened.credential, owner: signer, chainId: chain.id, network: choice, providers: opened.providers }),
          );
        }
      }
      return clubLinkUrl(new URL("../", location.href).href, { account: owner, memberKey: { address: memberKey.address, wrapKey: memberKey.wrapKey }, identityFragment });
    },
    async openClubProfiles(address) {
      const me = getAddress(address);
      const groups = await findMyGroups(me, { ...clubContracts(), cache: undefined });
      const shared = groups.filter((g) => g.folder && readClubFolder(hexToBytes(g.folder.descriptor), g.club.id));
      const ready = shared.filter((g) => g.grant);
      const result = { opened: [] as string[], waiting: shared.filter((g) => !g.grant).map((g) => g.club.name || `Club #${g.club.id}`), off: groups.filter((g) => !shared.includes(g)).map((g) => g.club.name || `Club #${g.club.id}`) };
      if (!ready.length) return result;
      const signer = await keysmithSigner();
      const memberKey = await withWalletIntent(CLUB_INTENTS.memberKey as never, () => deriveMemberKey(signer, chain.id));
      const people = new Set<string>();
      for (const g of ready) {
        const name = g.club.name || `Club #${g.club.id}`;
        try {
          const links = await openClubProfiles({ memberPrivateKey: memberKey.privateKey, me, folder: readClubFolder(hexToBytes(g.folder!.descriptor), g.club.id)!, directory: g.directory });
          rememberClubProfileLinks(name, links);
          for (const [a, v] of links) if (v.identityLink && a.toLowerCase() !== me.toLowerCase()) people.add(a.toLowerCase());
          result.opened.push(name);
        } catch {
          result.waiting.push(name);
        }
      }
      await Promise.all([...people].map((a) => resolvePerson(a, choice, true).catch(() => null)));
      return result;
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
      // Never approves, deposits or creates a dataset: those are ProofSilo' cost-labeled steps.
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
