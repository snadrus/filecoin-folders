import { attachSaveBehaviour } from "./save-ui.js";
import { ipfsSha256, withPieceFallback } from "./piece-fallback.js";
import { createWithAdoption } from "./create-recovery.js";
import { reportLoadStep } from "./load-steps.js";
import { walletWithPublicReads } from "./split-transport.js";
import { retryTransient, withTransientRetry } from "fil-folders";
import { INTENTS, intentText, sessionIntent, watchWalletPrompts, withWalletIntent, labelMigration } from "./wallet-prompts.js";
import { calibration, mainnet, type Chain } from "@filoz/synapse-core/chains";
import {
  AddPiecesPermission,
  CreateDataSetPermission,
  DeleteDataSetPermission,
  SchedulePieceRemovalsPermission,
  fromSecp256k1,
  getExpirations,
} from "@filoz/synapse-core/session-key";
import { bytesToPieceCid, createSynapseStorage, createViemRegistry, folderCommitPermission, folderRegistryAbi, namespaceId, openVolume, volumeKey } from "fil-folders";
import {
  createPublicClient,
  createWalletClient,
  custom,
  encodeFunctionData,
  getAddress,
  http,
  type Address,
  type Hex,
  type PublicClient,
  type WalletClient,
  hashTypedData,
} from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import {
  addSessionKeyData,
  buySponsoredCredits,
  createSponsoredDataset,
  findPasskeyAccount,
  findPasskeyByCredential,
  findSponsoredAccount,
  passkeySponsorSigner,
  passkeyRpId,
  waitForCredit,
  sponsoredCreditStatus,
  creditLooksReady,
  claimSponsoredSessionKey,
  creditReturnedToPending,
  creditHandoverConfirmed,
  trackSponsoredOp,
  CHECKOUT_SESSION_KEY,
  rememberCheckoutSession,
  rememberedCheckoutSession,
  isSponsored,
  sessionSponsorSigner,
  DEFAULT_SPONSOR_LIMITS,
  sponsoredPurchaseUsd,
  stripeModeNote,
  walletSponsorSigner,
  type SponsorSigner,
  liveRemovalAdapters,
  openSponsoredVolume,
  relayExecute,
  sponsoredTransport,
  ExecuteSubmittedError,
  sessionSignerExpiry,
  assertActiveNetwork,
  readNamespacedStorage,
  writeNamespacedStorage,
  removeNamespacedStorage,
  sponsorUrl,
  lockedAccountAbi,
} from "./sponsored.js";
import { discoverWallets, safeOn, type AnnouncedWallet } from "./eip6963.js";
import { createPasskey, findExistingPasskey, encodeContractAssertion, passkeyAssert, type PasskeyPublicKey } from "./passkey.js";
import { activeProviderUrls } from "./filecoin-api.js";
import { createDatasetMetadata, noteVisibility, privateEnter, savePendingPrivate } from "./private/enter.js";
import { datasetIdFromCredit } from "./private/pool-placeholder.js";
import { privateCreateMetadata, type WalletSigner } from "./private/private-volume.js";
import { PASSKEY_UNLOCK_INTENT, lockPasskeyOwners, passkeyOwnerUnlocked, passkeyPrivateSigner, prfForPasskey, requestPrfCapture, takeCapturedPrf } from "./private/key-source.js";
import { leaveTo } from "./intentional-nav.js";
import { warmPricing } from "./first-visit-warm.js";
import { embeddedCheckoutKey, preloadEmbeddedCheckout, runEmbeddedCheckout } from "./embedded-checkout.js";
import { knownVisibility } from "./private/visibility.js";
import { FILECOIN_DRIVE_SOURCE, isDriveSource, loadPieceDetails, setPieceDetailSource, type PieceDetail } from "./drive-pieces.js";
import { REGISTRY_NOT_DEPLOYED, registryReady, readNetworkPreference } from "./network.js";
import { addressAfterResolve, isUsableAccountAddress } from "./boot-owner.js";
import { WALLETCONNECT_RDNS, connectWalletConnect, walletChoices, walletConnectConfig, type WalletConnectLike } from "./wallets.js";
import { saveCheckpoint, type UploadCheckpoint } from "./copies.js";
import type { ChainReporter, OnboardingIO } from "./onboarding-io.js";
import { receiptRpcUrls, waitForReceipt } from "./receipt.js";
import { saveTrace } from "./save-trace.js";
import { buildControllerBundle, capControllerExpiry, derivePrivateMaterial, ownerMaterialFromPrf, type ControllerOwnerMaterial, type ControllerPrivateMaterial } from "./limited-controller.js";
import { storedPrivateKey } from "./private/private-volume.js";
import {
  PAYMENT_DEPOSIT,
  SESSION_FUND_WEI,
  SESSION_ORIGIN,
  SESSION_TTL_SEC,
  SIGNATURES,
  chooseDataset,
  provenstoragePermissions,
  sponsoredPermissions,
  formatExpiry,
  formatToken,
  loadLastDataset,
  loadSession,
  loadPendingSession,
  savePendingSession,
  bindPendingSession,
  clearSession,
  markFreshLogin,
  isFreshLogin,
  clearFreshLogin,
  paymentsReady,
  saveLastDataset,
  loadDriveMark,
  saveDriveMark,
  markDrives,
  type DriveMark,
  wasAutoPicked,
  saveSession,
  sessionGateFromExpiries,
  sessionUsable,
  SESSION_PERMISSION_ERROR,
  waitForSessionLogin,
  sessionKeyNeedsRefresh,
  isLegacyRegistry,
  walletStorageKey,
  type DatasetRecord,
  type SessionGate,
  type StoredSession,
  type WalletPanel,
} from "./onboarding-logic.js";
import {
  CALIBRATION_FROM_BLOCK,
  CALIBRATION_REGISTRY,
  CALIBRATION_RPC,
  MAINNET_RPC,
  ensureChain,
  observeRegistry,
  pickOpenVolumeName,
  type ChainChoice,
  type Session,
} from "./session.js";

const erc20BalanceAbi = [
  {
    type: "function",
    name: "balanceOf",
    stateMutability: "view",
    inputs: [{ name: "account", type: "address" }],
    outputs: [{ name: "", type: "uint256" }],
  },
] as const;

interface StoredWallet {
  rdns: string;
  address: Address;
  chain: ChainChoice;
}

/**
 * Real wallet path. Session-key login is `loginAndFund` (one signature) and
 * funds the key with {@link SESSION_FUND_WEI} so later registry commits and
 * Synapse uploads sign locally. The payment fix is one guided action:
 * permit + `depositWithPermitAndApproveOperator` (two signatures).
 */
const FRESH_LOGIN_MS = 10 * 60 * 1000;

/** Gasless mode's default sign-in: a passkey owns the storage account (no wallet app). */
export const PASSKEY_RDNS = "passkey";
/** Sign-in choices (rdns values): saved passkey on this device, a new passkey, or an existing one from any device. */
export const PASSKEY_NEW = "passkey:new";
export const PASSKEY_EXISTING = "passkey:existing";
export const isPasskeyChoice = (rdns: string | null | undefined): boolean => rdns === PASSKEY_RDNS || Boolean(rdns?.startsWith(`${PASSKEY_RDNS}:`));
const PASSKEY_KEY = "fifolders:passkey";
/** Credential id of a passkey made by "Create a new storage folder" that has not paid yet. */
const UNPAID_PASSKEY_KEY = "fifolders:passkey-unpaid";
const PERMITTED_KEY = "fifolders:wallet-permitted";
/** Set once this browser opens or creates a drive (any sign-in); never cleared by sign-out. A first-time browser has none. */
const KNOWN_DRIVE_KEY = "fifolders:known-drive";

/** This browser has opened or created a drive before (saved passkey, or the known-drive flag). */
export function hasDriveRecord(): boolean {
  try {
    return hasSavedPasskey() || readNamespacedStorage(KNOWN_DRIVE_KEY) === "1";
  } catch {
    return true; // storage unreadable: do not hide sign-in from someone who may already have a drive
  }
}
function rememberKnownDrive(): void {
  try {
    writeNamespacedStorage(KNOWN_DRIVE_KEY, "1");
  } catch {
    /* private mode: the saved passkey still marks this browser */
  }
}

function loadPasskey(): PasskeyPublicKey | null {
  try {
    const parsed = JSON.parse(readNamespacedStorage(PASSKEY_KEY) ?? "null") as PasskeyPublicKey | null;
    return parsed?.credentialId && parsed.x && parsed.y ? parsed : null;
  } catch {
    return null;
  }
}

/** A passkey already saved in this browser (a returning visitor); a first-time visitor has none. */
export function hasSavedPasskey(): boolean {
  return loadPasskey() !== null;
}

function passkeyAvailable(): boolean {
  return typeof navigator !== "undefined" && Boolean(navigator.credentials) && typeof globalThis.PublicKeyCredential !== "undefined";
}

export interface LiveOnboardingOptions {
  /** Gasless mode: open the Stripe Checkout page (default: navigate the tab there). */
  openCheckout?: (url: string) => void | Promise<void>;
}

export function createLiveOnboarding(options: LiveOnboardingOptions = {}): OnboardingIO {
  const confirmedLogins = new Map<string, number>();
  function rememberLogin(stored: { chainId: number; root: string; sessionAddress: string }): void {
    confirmedLogins.set(stored.sessionAddress.toLowerCase(), Date.now());
    rememberKnownDrive();
    markFreshLogin(stored.chainId, stored.root);
  }
  function forgetLogin(stored: { chainId: number; root: string; sessionAddress: string }): void {
    confirmedLogins.delete(stored.sessionAddress.toLowerCase());
    clearFreshLogin(stored.chainId, stored.root);
  }
  /** Session keys whose addSessionKey is still landing on chain (background), by address. */
  const sessionLanding = new Map<string, Promise<void>>();
  let wallets: AnnouncedWallet[] = [];
  let provider: Eip1193Provider | null = null;
  let root: Address | null = null;
  /** Gasless mode: the sponsor-created LockedSignerAccount that pays and owns the volume. `root` only signs. */
  let payer: Address | null = null;
  let checkoutSessionId: string | null = rememberedCheckoutSession();
  /** Set while this page created the passkey itself and it has no account yet. */
  let freshPasskey = false;
  let sponsoredCreditReady = false;

  function handoverProgress(status: { account?: string | null; finality?: string | null; status?: string } | undefined, elapsedSec = 0): string {
    const wait = elapsedSec > 0 ? ` ${elapsedSec}s elapsed (Filecoin is about 30s per block).` : "";
    if (!status?.account) return `Binding your storage account…${wait}`;
    if (status.finality === "sent") return `Waiting for Filecoin to confirm your account…${wait}`;
    if (creditReturnedToPending(status)) return `Resubmitting account setup…${wait}`;
    return `Registering this browser on Filecoin…${wait}`;
  }

  function followHandover(sessionId: string, account?: string | null, finality?: string | null): void {
    const handoverId = `handover:${sessionId}`;
    const sessionOpId = `session-key:${sessionId}`;
    const started = Date.now();
    const mark = (state: "sent" | "retrying" | "confirmed" | "failed", detail?: string) => {
      trackSponsoredOp({ id: handoverId, kind: "handover", label: "Set up storage account", state, detail });
      trackSponsoredOp({ id: sessionOpId, kind: "session", label: "Register session key", state, detail });
      if (detail && state !== "confirmed" && state !== "failed") reportLoadStep(detail);
    };
    if (creditHandoverConfirmed({ finality })) {
      mark("confirmed");
      return;
    }
    mark("sent", handoverProgress({ account, finality }));
    const tick = async () => {
      const status = await Promise.race([
        sponsoredCreditStatus(sessionId).catch(() => undefined),
        new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), 8_000)),
      ]);
      const elapsedSec = Math.round((Date.now() - started) / 1000);
      if (!status) {
        mark("sent", handoverProgress({ account, finality }, elapsedSec));
        setTimeout(() => void tick(), 2000);
        return;
      }
      if (creditHandoverConfirmed(status)) {
        mark("confirmed");
        return;
      }
      if (status.status === "failed") {
        mark("failed", "Account setup failed");
        return;
      }
      if (creditReturnedToPending(status)) mark("retrying", handoverProgress(status, elapsedSec));
      else mark(status.finality === "sent" ? "sent" : "retrying", handoverProgress(status, elapsedSec));
      setTimeout(() => void tick(), 2000);
    };
    void tick();
  }

  async function refreshSponsoredCredit(): Promise<void> {
    if (!checkoutSessionId) return;
    const status = await sponsoredCreditStatus(checkoutSessionId).catch(() => undefined);
    if (!status) return;
    if (creditLooksReady(status) && status.account) {
      sponsoredCreditReady = true;
      payer = getAddress(status.account);
      adoptPoolDataset(status, readNetworkPreference());
    } else if (creditReturnedToPending(status)) {
      sponsoredCreditReady = false;
    }
  }

  /** Gasless mode, passkey sign-in: the P-256 owner (no wallet, `root` stays null). */
  let passkey: PasskeyPublicKey | null = null;
  let signatures = 0;
  let connectPrompts = 0;
  let selectedDataset = "";

  /** Bind the pool's pre-made private data set as the user's first folder (R-UX-10). */
  function adoptPoolDataset(status: { account?: string | null; dataSetId?: string | null }, choice: ChainChoice): void {
    const id = datasetIdFromCredit(status);
    if (!id || !status.account) return;
    const account = getAddress(status.account);
    const chainId = chainOf(choice).id;
    saveLastDataset(chainId, account, id);
    selectedDataset = id;
    noteVisibility(chainId, id, {
      read: "restricted",
      "foc/enc": "1",
    });
    savePending(choice, account, {
      id,
      provider: "assigned",
      providerId: "",
      pieceCount: "0",
      size: "—",
      created: "—",
      visibility: "private",
    });
  }

  function chainOf(choice: ChainChoice): Chain {
    return choice === "mainnet" ? mainnet : calibration;
  }

  function rpcOf(choice: ChainChoice): string {
    return choice === "mainnet" ? MAINNET_RPC : CALIBRATION_RPC;
  }

  /** Multi-RPC receipt waiter so a registry commit does not sit a full epoch on a lagging Glif node. */
  function waitCommitReceipt(choice: ChainChoice, client: PublicClient) {
    return (hash: Hex) => waitForReceipt(client, hash, { pollMs: 1_000, rpcUrls: receiptRpcUrls(choice, rpcOf(choice)) });
  }

  function requireRoot(): Address {
    if (!root) throw new Error("Connect a wallet first.");
    return root;
  }

  /** Payer and volume owner: the sponsored account in gasless mode, else the wallet. */
  function owner(): Address {
    return payer ?? requireRoot();
  }

  /** Keysmith signer for private folders: the wallet, or (passkey sign-in) a key derived from the passkey's PRF. */
  async function privateSigner(choice: ChainChoice): Promise<WalletSigner> {
    if (passkey) {
      const credentialId = passkey.credentialId;
      return passkeyPrivateSigner({ credentialId, ...(passkeyRpId() ? { rpId: passkeyRpId()! } : {}), prompt: (run) => withWalletIntent(PASSKEY_UNLOCK_INTENT as never, run) });
    }
    const address = requireRoot();
    return { address, signTypedData: async (args) => (await walletClient(choice)).signTypedData({ account: address, ...args }) };
  }

  /**
   * Back from Stripe (`?checkout=success&session_id=…`): wait for the sponsor to apply the payment, once per page.
   * A rejected settle is not memoized, so the next Sign in retries instead of replaying the failure.
   */
  let checkoutSettle: Promise<void> | undefined;
  function settleReturnedCheckout(): Promise<void> {
    if (checkoutSettle) return checkoutSettle;
    const run = settleReturnedCheckoutOnce();
    checkoutSettle = run;
    run.catch(() => {
      if (checkoutSettle === run) checkoutSettle = undefined;
    });
    return run;
  }
  async function settleReturnedCheckoutOnce(): Promise<void> {
    if (typeof window === "undefined" || !window.location?.search) return;
    const params = new URLSearchParams(window.location.search);
    const sessionId = params.get("session_id");
    if (params.get("checkout") !== "success" || !sessionId) return;
    await settleCheckout(sessionId);
    params.delete("checkout");
    params.delete("session_id");
    const query = params.toString();
    window.history?.replaceState?.(null, "", `${window.location.pathname ?? "/"}${query ? `?${query}` : ""}${window.location.hash ?? ""}`);
  }

  /**
   * Claim the pool session key for a paid checkout. The browser key named in the passkey-signed /checkout signs the
   * claim (no passkey prompt); an older sponsor that does not accept it falls back to the owner's signature.
   */
  async function claimPoolKey(choice: ChainChoice, account: Address, sessionId: string) {
    const chain = chainOf(choice);
    const pending = loadPendingSession(chain.id);
    if (pending?.privateKey) {
      try {
        return await claimSponsoredSessionKey(sessionSponsorSigner(account, pending.privateKey as Hex), chain.id, sessionId, choice);
      } catch (error) {
        if (!/401|session key not authorized|not found|404/i.test(error instanceof Error ? error.message : String(error))) throw error;
      }
    }
    return claimSponsoredSessionKey(await sponsorSigner(choice, false), chain.id, sessionId, choice);
  }

  /** A paid checkout (hosted-page return or embedded onComplete): wait for the sponsor to apply it, then bind the session. */
  async function settleCheckout(sessionId: string): Promise<void> {
    checkoutSessionId = sessionId;
    rememberCheckoutSession(sessionId);
    reportLoadStep("Applying your payment…");
    const status = await waitForCredit(sessionId, {
      onProgress: (current, elapsedSec) => reportLoadStep(handoverProgress(current, elapsedSec)),
    }).catch(() => undefined);
    if (status && creditLooksReady(status) && status.account) {
      // The pre-Stripe "Allow storage payments" row has no tx hash and never gets a "done" report.
      trackSponsoredOp({ id: "chain:payment", kind: "deposit", label: "Allow storage payments", state: "confirmed" });
      removeNamespacedStorage(UNPAID_PASSKEY_KEY);
      // Capture the account: a Sign in click during the awaits below runs connect()/silent(), which reset `payer`.
      const account = getAddress(status.account);
      sponsoredCreditReady = true;
      payer = account;
      adoptPoolDataset(status, readNetworkPreference());
      const choice = readNetworkPreference();
      const chain = chainOf(choice);
      let claimed = false;
      try {
        const poolKey = await claimPoolKey(choice, account, sessionId);
        if (poolKey?.privateKey) {
          saveSession({ v: 1, chainId: chain.id, root: account, privateKey: poolKey.privateKey as Hex, sessionAddress: poolKey.address, expiry: poolKey.expiry || String(Math.floor(Date.now() / 1000) + SESSION_TTL_SEC) });
          rememberLogin({ chainId: chain.id, root: account, sessionAddress: poolKey.address });
          claimed = true;
        }
      } catch (error) {
        console.warn("ProvenStorage claim pool session", error instanceof Error ? error.message : error);
      }
      if (!claimed) {
        for (const chainId of [calibration.id, mainnet.id]) {
          if (loadPendingSession(chainId)) {
            const stored = bindPendingSession(chainId, account);
            if (stored) rememberLogin(stored);
          }
        }
      }
      // connect()/silent() may have cleared it while the claim was in flight; this checkout's account still owns it.
      if (!payer) payer = account;
      followHandover(sessionId, status.account, status.finality);
    } else if (status && creditReturnedToPending(status)) {
      sponsoredCreditReady = false;
      followHandover(sessionId, null, status.finality);
    }
  }

  async function resolvePayer(): Promise<Address | null> {
    if (!isSponsored()) return null;
    await settleReturnedCheckout();
    // A passkey created a moment ago in this page has no account: skip the on-chain lookup on the way to Checkout.
    if (!payer && !(freshPasskey && passkey)) payer = passkey ? await findPasskeyAccount(passkey) : await findSponsoredAccount(requireRoot());
    return payer;
  }

  function passkeySigner(key: PasskeyPublicKey) {
    // The same prompt also evaluates PRF, so the private-folder key needs no prompt of its own later in this page.
    return passkeySponsorSigner(key, (challenge) => withWalletIntent(INTENTS.sponsoredRequest, () => passkeyAssert(key.credentialId, challenge, prfForPasskey())));
  }

  /** Sponsor request signer: the account's live session key (no prompt) if there is one, else the owner wallet. */
  async function sponsorSigner(choice: ChainChoice, preferSession = true): Promise<SponsorSigner> {
    const chain = chainOf(choice);
    const stored = payer && preferSession ? loadSession(chain.id, payer) : null;
    if (payer && stored && BigInt(stored.expiry) > BigInt(Math.floor(Date.now() / 1000) + 300)) return sessionSponsorSigner(payer, stored.privateKey as Hex);
    if (passkey) return passkeySigner(passkey);
    const client = await walletClient(choice);
    return walletSponsorSigner(requireRoot(), (typed) => withWalletIntent(INTENTS.sponsoredRequest, () => client.signTypedData({ account: requireRoot(), ...typed })));
  }

  /** This browser's in-flight session-key registration (authorize), if any. */
  let authorizing: Promise<void> | null = null;
  /** Longest a drive open waits for that registration: one passkey prompt plus a sponsored /execute. */
  const SESSION_OPEN_WAIT_MS = 90_000;

  /**
   * New device / cleared site data: the drive opens while authorize is still registering this browser's key.
   * Wait (bounded) for it instead of failing with "Authorize the session key first". Returns at once when the key
   * is already stored (same-browser Stripe return: the claimed pool key is saved before the drive opens).
   */
  async function awaitLocalSession(chainId: number, address: Address): Promise<void> {
    if (loadSession(chainId, address)) return;
    const pending = authorizing;
    if (!pending) return;
    reportLoadStep("Registering this browser…");
    let timer: ReturnType<typeof setTimeout> | undefined;
    let failure: unknown;
    await Promise.race([
      pending.then(
        () => undefined,
        (error: unknown) => {
          failure = error;
        },
      ),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, SESSION_OPEN_WAIT_MS);
      }),
    ]);
    if (timer) clearTimeout(timer);
    // Show why registration failed (e.g. the sponsor's gas cap), not a generic "Authorize the session key first".
    if (failure && !loadSession(chainId, address)) throw failure;
  }

  async function authorizeNow(choice: ChainChoice, force: boolean, report?: ChainReporter): Promise<void> {
    if (isSponsored()) await ensurePayer();
    const address = owner();
    const chain = chainOf(choice);
    const now = BigInt(Math.floor(Date.now() / 1000));
    const existing = loadSession(chain.id, address);
    if (!force && existing && (await gateFor(choice)) !== "expired") return;
    if (payer) return authorizeSponsored(choice, payer, existing?.privateKey ?? generatePrivateKey(), now + BigInt(SESSION_TTL_SEC), report);
    const privateKey = existing?.privateKey ?? generatePrivateKey();
    const sessionKey = fromSecp256k1({
      privateKey,
      root: address,
      chain,
      transport: withTransientRetry(http(rpcOf(choice))),
    });
    const expiresAt = now + BigInt(SESSION_TTL_SEC);
    const permissions = provenstoragePermissions();
    const client = await walletClient(choice);
    const intent = sessionIntent();
    report?.({ flow: "session", phase: "signing", label: intentText(intent) });
    // Same browser, key still holds gas from an earlier login: re-authorize it without sending more tFIL.
    const leftover = existing ? await publicClient(choice).getBalance({ address: sessionKey.address }).catch(() => 0n) : 0n;
    const reuse = leftover >= SESSION_FUND_WEI / 2n;
    const hash = await withWalletIntent(intent, () => reuse
      ? client.writeContract({
          address: chain.contracts.sessionKeyRegistry.address,
          abi: chain.contracts.sessionKeyRegistry.abi,
          functionName: "login",
          args: [sessionKey.address, expiresAt, permissions, SESSION_ORIGIN],
          account: address,
          chain,
        })
      : client.writeContract({
          address: chain.contracts.sessionKeyRegistry.address,
          abi: chain.contracts.sessionKeyRegistry.abi,
          functionName: "loginAndFund",
          args: [sessionKey.address, expiresAt, permissions, SESSION_ORIGIN],
          value: SESSION_FUND_WEI,
          account: address,
          chain,
        }));
    signatures += SIGNATURES.sessionLogin;
    const receipt = await watchReceipt(choice, hash, "session", report);
    if (receipt.status !== "success") throw new Error("Session key login failed.");
    report?.({ flow: "session", phase: "done", hash });
    await sessionKey.syncExpirations(permissions);
    const stored: StoredSession = {
      v: 1,
      chainId: chain.id,
      root: address,
      privateKey,
      sessionAddress: sessionKey.address,
      expiry: expiresAt.toString(),
    };
    saveSession(stored);
    rememberLogin(stored);
  }

  /** Gasless: the caller's account. The first card purchase creates it (warm-pool handover or a fresh account). */
  async function ensurePayer(): Promise<Address> {
    const account = await resolvePayer();
    if (!account) throw new Error("Add credits first: your first purchase sets up your storage account.");
    return account;
  }

  function permissions(): Hex[] {
    return isSponsored() ? sponsoredPermissions() : provenstoragePermissions();
  }

  function requireProvider(): Eip1193Provider {
    if (!provider) throw new Error("No injected wallet found. Install a browser wallet such as MetaMask.");
    return provider;
  }

  async function walletClient(choice: ChainChoice): Promise<WalletClient> {
    return createWalletClient({
      account: requireRoot(),
      chain: chainOf(choice),
      transport: walletWithPublicReads(requireProvider(), rpcOf(choice)),
    });
  }

  function publicClient(choice: ChainChoice): PublicClient {
    return createPublicClient({ chain: chainOf(choice), transport: withTransientRetry(http(rpcOf(choice))) });
  }

  function registryConfig(choice: ChainChoice): { address: Address; fromBlock: bigint } {
    const env = import.meta.env;
    if (choice === "mainnet") {
      const address = env.VITE_FOLDER_REGISTRY_MAINNET;
      if (!address) throw new Error(REGISTRY_NOT_DEPLOYED);
      const from = env.VITE_REGISTRY_FROM_BLOCK_MAINNET;
      if (!from) throw new Error("Set VITE_REGISTRY_FROM_BLOCK_MAINNET to the deployment block.");
      return { address: getAddress(address), fromBlock: BigInt(from) };
    }
    const address = getAddress(env.VITE_FOLDER_REGISTRY || CALIBRATION_REGISTRY);
    if (env.VITE_REGISTRY_FROM_BLOCK) return { address, fromBlock: BigInt(env.VITE_REGISTRY_FROM_BLOCK) };
    if (address.toLowerCase() === CALIBRATION_REGISTRY.toLowerCase()) {
      return { address, fromBlock: CALIBRATION_FROM_BLOCK };
    }
    throw new Error("Set VITE_REGISTRY_FROM_BLOCK to the deployment block of VITE_FOLDER_REGISTRY.");
  }

  async function legacyRegistry(choice: ChainChoice, client: PublicClient): Promise<boolean> {
    const config = registryConfig(choice);
    return isLegacyRegistry(
      async () => String(await client.readContract({ address: config.address, abi: folderRegistryAbi, functionName: "PERMISSION_COMMIT" })),
      folderCommitPermission(),
    );
  }

  function rememberWallet(choice: ChainChoice, rdns: string): void {
    const stored: StoredWallet = { rdns, address: requireRoot(), chain: choice };
    localStorage.setItem(walletStorageKey(choice), JSON.stringify(stored));
    writeNamespacedStorage(PERMITTED_KEY, "1", choice);
  }

  const followed = new WeakSet<object>();

  async function bindProvider(rdns: string | null): Promise<void> {
    wallets = await discoverWallets();
    const match = rdns ? wallets.find((wallet) => wallet.rdns === rdns) : undefined;
    const stored = readStoredWallet();
    const remembered = stored ? wallets.find((wallet) => wallet.rdns === stored.rdns) : undefined;
    const chosen = match ?? remembered ?? wallets[0];
    const picked = chosen?.provider ?? window.ethereum ?? null;
    provider = picked ? watchWalletPrompts(picked) : null;
    if (!provider) throw new Error("No injected wallet found. Install a browser wallet such as MetaMask.");
    if (picked) followWallet(picked as Eip1193Provider & { on?: (event: string, fn: (value: unknown) => void) => void });
  }

  /** A different account or chain in the wallet: tell the controller, which restarts the session in place. */
  let walletChange: (change: { account?: string; chainId?: string }) => void = () => undefined;
  function followWallet(source: { on?: (event: string, fn: (value: unknown) => void) => void }): void {
    if (followed.has(source)) return;
    followed.add(source);
    safeOn(source, "accountsChanged", (value) => {
      const next = Array.isArray(value) && typeof value[0] === "string" ? value[0] : "";
      if (!root || next.toLowerCase() === root.toLowerCase()) return;
      const stored = readStoredWallet();
      if (next && stored) localStorage.setItem(walletStorageKey(stored.chain), JSON.stringify({ ...stored, address: getAddress(next) }));
      walletChange({ account: next });
    });
    safeOn(source, "chainChanged", (value) => {
      if (root) walletChange({ chainId: String(value) });
    });
  }


  async function onchainExpiries(choice: ChainChoice, sessionAddress: Address): Promise<bigint[]> {
    const wanted = permissions();
    // viem types the public client's chain as optional; this client was created with one.
    const expirations = await getExpirations(publicClient(choice) as never, {
      address: owner(),
      sessionKeyAddress: sessionAddress,
      permissions: wanted,
    });
    return wanted.map((permission) => expirations[permission] ?? 0n);
  }

  function rememberSoonest(stored: StoredSession, expiries: readonly bigint[]): void {
    if (!expiries.length) return;
    const soonest = expiries.reduce((min, value) => (value < min ? value : min));
    if (soonest <= 0n || stored.expiry === soonest.toString()) return;
    saveSession({ ...stored, expiry: soonest.toString() });
  }

  async function gateFor(choice: ChainChoice): Promise<SessionGate> {
    const chain = chainOf(choice);
    const stored = loadSession(chain.id, owner());
    if (!stored) return "expired";
    const now = BigInt(Math.floor(Date.now() / 1000));
    try {
      const expiries = await onchainExpiries(choice, stored.sessionAddress);
      rememberSoonest(stored, expiries);
      const gate = sessionGateFromExpiries(expiries, now);
      return gate === "expired" && justAuthorized(stored, now) ? "ok" : gate;
    } catch {
      return sessionUsable(stored, now) ? "ok" : "expired";
    }
  }

  let providerUrls: Promise<string[]> | null = null;
  /**
   * The SDK only retrieves from providers it can tie to the piece on chain. When that fails
   * (piece added under another dataset, or an upload whose receipt was never recorded),
   * ask every active PDP provider directly so a readable head never looks like an empty drive.
   */
  function withProviderFallback<T extends { get(pieceCid: string): Promise<Uint8Array> }>(storage: T, choice: ChainChoice): T {
    const sdkGet = storage.get.bind(storage);
    const urls = () =>
      (providerUrls ??= activeProviderUrls({
        network: choice,
        chainFallback: () =>
          import("@filoz/synapse-core/sp-registry")
            .then(({ getPDPProviders }) => getPDPProviders(publicClient(choice) as never, { onlyActive: true, limit: 200n } as never))
            .then((out) => out.providers.map((provider) => provider.pdp?.serviceURL ?? (provider as unknown as { serviceURL?: string }).serviceURL ?? "").filter(Boolean)),
      })
        .then((urls) => {
          if (!urls.length) providerUrls = null;
          return urls;
        })
        .catch(() => {
          providerUrls = null;
          return [] as string[];
        }));
    const fallback = withPieceFallback(sdkGet, {
      providerUrls: urls,
      // Some hosts answer 200 with an HTML page: only accept bytes that hash to this piece.
      verify: async (bytes, pieceCid) => {
        const digest = ipfsSha256(pieceCid);
        if (digest) {
          const got = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as BufferSource));
          return got.length === digest.length && got.every((v, i) => v === digest[i]);
        }
        return (await import("@filoz/synapse-core/piece")).calculate(bytes).toString() === pieceCid;
      },
    });
    storage.get = (pieceCid: string) => fallback.get(pieceCid);
    return storage;
  }

  /** Synapse wants a custom transport; back it with the public RPC so reads never touch the wallet. */
  function publicTransport(choice: ChainChoice) {
    const client = publicClient(choice);
    return custom({ request: (args: { method: string; params?: unknown }) => client.request(args as never) });
  }

  async function listDatasets(choice: ChainChoice, account?: string): Promise<DatasetRecord[]> {
    assertActiveNetwork(choice, "dataset list");
    const address = getAddress(addressAfterResolve(account, payer, root) ?? owner());
    const { Synapse } = await import("@filoz/synapse-sdk");
    const synapse = Synapse.create({
      account: address,
      chain: chainOf(choice),
      // Reads go to public RPC, never through the wallet.
      transport: publicTransport(choice),
      source: "fifolders",
    });
    const found = await retryTransient(() => synapse.storage.findDataSets({ address }));
    // Terminated (pdpEndEpoch set) data sets are on their way out: not offered any more.
    const remote = found.filter((dataset) => dataset.isLive !== false && !((dataset as { pdpEndEpoch?: bigint }).pdpEndEpoch ?? 0n)).map((dataset) => toDataset(choice, dataset));
    const pending = loadPending(choice, address);
    const ids = new Set(remote.map((dataset) => dataset.id));
    return [...remote, ...pending.filter((dataset) => !ids.has(dataset.id))];
  }

  /**
   * Which datasets hold ProvenStorage manifests: every manifest piece the wallet committed to the
   * FolderRegistry (chunked, cached log scan) plus the current head, matched against each
   * dataset's piece list. Results cache per dataset+piece count; best effort, never blocks long.
   */
  /** Loose pieces view reads Filecoin Drive per-piece metadata for the open dataset. */
  function installPieceDetails(choice: ChainChoice, datasetId: string, synapse: { storage: unknown }): void {
    if (!/^\d+$/.test(datasetId)) {
      setPieceDetailSource(null);
      return;
    }
    const chain = chainOf(choice);
    setPieceDetailSource(() =>
      loadPieceDetails({
        network: choice,
        dataSetId: datasetId,
        genesisTimestamp: (chain as unknown as { genesisTimestamp?: number }).genesisTimestamp ?? 0,
        chainFallback: async () => {
          const storage = synapse.storage as {
            createContext?: (o: unknown) => Promise<{ getPieces?: () => AsyncIterable<{ pieceId: bigint; pieceCid: { toString(): string } }> }>;
          };
          const context = await storage.createContext?.({ dataSetId: BigInt(datasetId), withCDN: false });
          if (!context?.getPieces) return [];
          const { getAllPieceMetadata } = await import("@filoz/synapse-core/warm-storage");
          const out: PieceDetail[] = [];
          for await (const piece of context.getPieces()) {
            const metadata = (await getAllPieceMetadata(publicClient(choice) as never, { dataSetId: BigInt(datasetId), pieceId: piece.pieceId }).catch(() => ({}))) as Record<string, string>;
            out.push({ pieceCid: piece.pieceCid.toString(), pieceId: piece.pieceId.toString(), metadata });
          }
          return out;
        },
      }),
    );
  }

  async function detectDrives(choice: ChainChoice, volumeName: string, datasets: DatasetRecord[], owner?: Address): Promise<DatasetRecord[]> {
    const found = addressAfterResolve(owner, payer, root);
    if (!found) return datasets;
    const address = getAddress(found);
    const chainId = chainOf(choice).id;
    const cached = datasets.map((dataset) => loadDriveMark(chainId, address, dataset.id, dataset.pieceCount));
    const missing = datasets.filter((dataset, index) => !cached[index] && /^\d+$/.test(dataset.id) && dataset.pieceCount !== "0");
    let fresh = new Map<string, DriveMark>();
    if (missing.length && registryReady(choice)) {
      const work = (async () => {
        const config = registryConfig(choice);
        const client = publicClient(choice);
        const registry = createViemRegistry({
      wrapMigration: labelMigration,
          address: config.address,
          publicClient: client,
          waitForReceipt: waitCommitReceipt(choice, client),
          walletClient: createWalletClient({ account: address, chain: chainOf(choice), transport: withTransientRetry(http(rpcOf(choice))) }),
          fromBlock: config.fromBlock,
          signer: "session-key",
        });
        const ns = namespaceId();
        const currentKey = volumeKey(volumeName);
        const manifests = new Map<string, string>();
        const records = await registry.committed({ owner: address, ns }).catch(() => []);
        for (const record of records) {
          const cid = safeCid(record.pieceCid);
          if (cid) manifests.set(cid, record.key === currentKey ? volumeName : manifests.get(cid) ?? "");
        }
        const head = await registry.head(address, ns, currentKey).catch(() => null);
        const headCid = head ? safeCid(head.pieceCid) : "";
        if (headCid) manifests.set(headCid, volumeName);
        const { Synapse } = await import("@filoz/synapse-sdk");
        const synapse = Synapse.create({ account: address, chain: chainOf(choice), transport: publicTransport(choice), source: "fifolders" });
        const pieces = new Map<string, string[]>();
        await Promise.all(
          missing.map(async (dataset) => {
            try {
              pieces.set(dataset.id, (await createSynapseStorage(synapse, { dataSetId: BigInt(dataset.id) }).list?.()) ?? []);
            } catch {
              // Unknown stays unmarked and uncached so the next snapshot retries.
            }
          }),
        );
        const out = new Map<string, DriveMark>();
        for (const marked of markDrives(missing.filter((dataset) => pieces.has(dataset.id)), pieces, manifests)) {
          const mark: DriveMark = { pieces: marked.pieceCount, drive: marked.drive, ...(marked.driveName ? { driveName: marked.driveName } : {}) };
          saveDriveMark(chainId, address, marked.id, mark);
          out.set(marked.id, mark);
        }
        return out;
      })();
      const timeout = new Promise<Map<string, DriveMark>>((resolve) => setTimeout(() => resolve(new Map()), 12_000));
      fresh = await Promise.race([work.catch(() => new Map<string, DriveMark>()), timeout]);
    }
    return datasets.map((dataset, index) => {
      const mark = cached[index] ?? fresh.get(dataset.id);
      if (!mark) return dataset;
      return { ...dataset, drive: mark.drive, ...(mark.driveName ? { driveName: mark.driveName } : {}) };
    });
  }

  return {
    knownVisitor: hasDriveRecord,
    async discover() {
      wallets = await discoverWallets();
      const choices = walletChoices(wallets.map((wallet) => ({ rdns: wallet.rdns, name: wallet.name })));
      // Gasless mode: passkey first (default), wallets second.
      if (!isSponsored() || !passkeyAvailable()) return choices;
      const saved = loadPasskey();
      return [
        ...(saved ? [{ rdns: PASSKEY_RDNS, name: "Connect limited wallet" }] : []),
        { rdns: PASSKEY_NEW, name: "Connect limited wallet" },
        { rdns: PASSKEY_EXISTING, name: "Use an existing passkey" },
        ...choices,
      ];
    },
    async connect(input) {
      if (!registryReady(input.chain)) throw new Error(REGISTRY_NOT_DEPLOYED);
      if (isPasskeyChoice(input.rdns)) {
        if (!isSponsored()) throw new Error("Passkeys need the ProvenStorage sponsor (VITE_SPONSOR_URL).");
        const existing = () =>
          findExistingPasskey({
            byCredential: findPasskeyByCredential,
            hasAccount: async (key) => Boolean(await findPasskeyAccount(key)),
          });
        // A passkey made for "Create a new storage folder" whose Checkout was cancelled has no account yet: reuse it, no orphans.
        const saved = loadPasskey();
        const unpaid = Boolean(saved && readNamespacedStorage(UNPAID_PASSKEY_KEY) === saved.credentialId);
        freshPasskey = false;
        passkey =
          input.rdns === PASSKEY_NEW
            ? unpaid && saved
              ? saved
              : await createPasskey(`ProvenStorage ${new Date().toISOString().slice(0, 10)}`, prfForPasskey())
            : input.rdns === PASSKEY_EXISTING
              ? await existing()
              : (loadPasskey() ?? (await existing()));
        writeNamespacedStorage(PASSKEY_KEY, JSON.stringify(passkey));
        rememberKnownDrive();
        if (input.rdns === PASSKEY_NEW) {
          writeNamespacedStorage(UNPAID_PASSKEY_KEY, passkey.credentialId);
          freshPasskey = !(unpaid && saved);
        }
        root = null;
        payer = null;
        provider = null;
        connectPrompts += 1;
        localStorage.setItem(walletStorageKey(input.chain), JSON.stringify({ rdns: PASSKEY_RDNS, address: `0x${"0".repeat(40)}`, chain: input.chain }));
        writeNamespacedStorage(PERMITTED_KEY, "1", input.chain);
        return;
      }
      passkey = null;
      if (input.rdns === WALLETCONNECT_RDNS) {
        const connected = await connectWalletConnect({
          network: input.chain,
          origin: window.location.origin,
          init: initWalletConnect,
        });
        provider = watchWalletPrompts(connected.provider as Eip1193Provider);
        root = getAddress(connected.address);
        payer = null;
        await ensureChain(provider, input.chain);
        rememberWallet(input.chain, WALLETCONNECT_RDNS);
        return;
      }
      await bindProvider(input.rdns);
      const ethereum = requireProvider();
      const accounts = (await ethereum.request({ method: "eth_requestAccounts" })) as string[];
      connectPrompts += 1;
      const account = accounts[0];
      if (!account) throw new Error("The wallet did not return an account.");
      root = getAddress(account);
      payer = null;
      await ensureChain(ethereum, input.chain);
      rememberWallet(input.chain, input.rdns || readStoredWallet()?.rdns || wallets[0]?.rdns || "window.ethereum");
      registryConfig(input.chain);
    },
    onWalletChange(fn) {
      walletChange = fn;
    },
    async silent(chain) {
      if (readNamespacedStorage(PERMITTED_KEY, chain) !== "1") return false;
      const stored = readStoredWallet();
      if (!stored || stored.chain !== chain) return false;
      if (isPasskeyChoice(stored.rdns)) {
        passkey = isSponsored() ? loadPasskey() : null;
        root = null;
        payer = null;
        return Boolean(passkey);
      }
      await bindProvider(stored.rdns);
      const accounts = (await requireProvider().request({ method: "eth_accounts" })) as string[];
      const match = accounts.find((account) => account.toLowerCase() === stored.address.toLowerCase());
      if (!match) return false;
      root = getAddress(match);
      payer = null;
      const ethereum = requireProvider();
      const current = (await ethereum.request({ method: "eth_chainId" })) as string;
      const want = inputChainId(chain);
      if (current.toLowerCase() !== want.toLowerCase()) await ensureChain(ethereum, chain);
      return true;
    },
    async snapshot(input) {
      const resolved = isSponsored() ? await resolvePayer() : null;
      const found = addressAfterResolve(resolved, payer, root);
      if (!found) {
        if (isSponsored()) return sponsorPending(input.chain);
        throw new Error("Connect a wallet first.");
      }
      const address = getAddress(found);
      const client = publicClient(input.chain);
      const chain = chainOf(input.chain);
      const [fil, usdfc, legacy, datasets] = await Promise.all([
        client.getBalance({ address }),
        client.readContract({
          address: chain.contracts.usdfc.address,
          abi: erc20BalanceAbi,
          functionName: "balanceOf",
          args: [address],
        }) as Promise<bigint>,
        legacyRegistry(input.chain, client),
        listDatasets(input.chain, address).then((list) => detectDrives(input.chain, input.volumeName, list, address)),
      ]);
      const stored = loadSession(chain.id, address);
      const now = BigInt(Math.floor(Date.now() / 1000));
      let gate: SessionGate = "expired";
      let soonest = stored ? BigInt(stored.expiry) : 0n;
      if (stored) {
        try {
          const expiries = await onchainExpiries(input.chain, stored.sessionAddress);
          rememberSoonest(stored, expiries);
          gate = sessionGateFromExpiries(expiries, now);
          // RPC nodes can lag the block that confirmed loginAndFund; trust our own fresh receipt.
          if (gate === "expired" && justAuthorized(stored, now)) gate = "ok";
          if (expiries.length) soonest = expiries.reduce((min, value) => (value < min ? value : min));
        } catch {
          gate = sessionUsable(stored, now) ? "ok" : "expired";
        }
      }
      const sessionReady = Boolean(stored && (gate !== "expired" || (isSponsored() && sessionUsable(stored, now))));
      const remembered = selectedDataset || loadLastDataset(chain.id, address);
      const chosen = chooseDataset(datasets, remembered);
      const autoPicked = wasAutoPicked(datasets, remembered, chosen.selectedId);
      selectedDataset = chosen.selectedId ?? "";
      const pay = await readPayments(input.chain, address);
      if (isSponsored()) await refreshSponsoredCredit();
      return {
        address,
        fil: formatToken(fil),
        usdfc: formatToken(usdfc),
        deposit: formatToken(pay.deposited),
        availableFunds: pay.availableFunds.toString(),
        lockupRate: pay.lockupRate.toString(),
        paymentsReady: paymentsReady(pay.deposited, pay.approved) || (isSponsored() && sponsoredCreditReady),
        sessionReady,
        sessionPending: !sessionReady && authorizing !== null,
        sessionExpiry: sessionReady ? formatExpiry(soonest) : "",
        datasets,
        selectedDatasetId: selectedDataset,
        createPrimary: datasets.length === 0,
        autoPicked,
        legacyRegistry: legacy,
        signatures,
        connectPrompts,
      };
    },
    authorize(choice, force = false, report?: ChainReporter) {
      // One registration at a time: Retry, the first save or a second Sign in join the in-flight one
      // instead of minting (and paying /execute for) another session key.
      if (authorizing && !force) return authorizing;
      const run = authorizeNow(choice, force, report);
      authorizing = run;
      const done = () => {
        if (authorizing === run) authorizing = null;
      };
      run.then(done, done);
      return run;
    },
    /**
     * Export LimitedController: a FRESH key (never the browser's session key) authorized on the account through the
     * same owner-signed addSessionKey the sponsor relays. The key and any private material live only in the returned
     * bundle object; nothing is saved to storage or logged.
     */
    async exportController(choice, input, report) {
      if (!isSponsored()) throw new Error("Export LimitedController needs a sponsored (limited) wallet account.");
      const account = await ensurePayer();
      const chain = chainOf(choice);
      const panel = await this.snapshot({ chain: choice, volumeName: input.volumeName });
      const datasetId = panel.selectedDatasetId;
      const record = panel.datasets.find((item) => item.id === datasetId);
      if (!datasetId || !/^\d+$/.test(datasetId) || !record) throw new Error("Pick the main dataset first (Datasets menu); it must be created on chain.");
      const reader = publicClient(choice);
      const now = Math.floor(Date.now() / 1000);
      const accountExpiry = await reader.readContract({ address: account, abi: lockedAccountAbi, functionName: "sessionExpiry" }).catch(() => null) as bigint | null;
      const expiry = capControllerExpiry(now, input.expirySeconds, accountExpiry);
      const isPrivate = record.visibility === "private" || knownVisibility(chain.id, datasetId) === "private";
      const controllerKey = generatePrivateKey();
      const controllerAddress = privateKeyToAccount(controllerKey).address;

      const tryPrivateMaterial = async (): Promise<ControllerPrivateMaterial | null> => {
        const signer = await privateSigner(choice);
        const stored = storedPrivateKey(chain.id, signer.address);
        if (!stored && !(passkey && passkeyOwnerUnlocked(passkey.credentialId))) return null;
        return derivePrivateMaterial({
          signer,
          controllerPrivateKey: controllerKey,
          chainId: chain.id,
          ...(stored?.commitment ? { commitment: stored.commitment } : {}),
          expires: Number(expiry),
          volumeName: input.volumeName,
        });
      };

      // Prefer deriving private material before the on-chain authorization when this tab already holds the owner.
      let privateMaterial: ControllerPrivateMaterial | null = null;
      if (!passkey || passkeyOwnerUnlocked(passkey.credentialId)) {
        report?.("Unlocking private folder key");
        privateMaterial = await tryPrivateMaterial();
      }

      if (input.includeOwner) {
        if (!passkey) throw new Error("Include owner key is only available for a passkey sign-in (a connected wallet holds that key itself).");
        requestPrfCapture();
      } else if (!privateMaterial) {
        requestPrfCapture();
      }

      try {
      report?.("Waiting for your passkey signature");
      const owner = passkey;
      const client = owner ? null : await walletClient(choice);
      const signExecute = async (typed: Parameters<Parameters<typeof relayExecute>[0]["sign"]>[0]) =>
        owner ? encodeContractAssertion(await passkeyAssert(owner.credentialId, hashTypedData(typed), prfForPasskey())) : client!.signTypedData({ account: requireRoot(), ...typed });
      let hash: Hex | undefined;
      try {
        hash = await withWalletIntent(INTENTS.sponsoredSession, () =>
          relayExecute({ client: reader, chainId: chain.id, account, target: account, data: addSessionKeyData(controllerAddress, expiry), sign: signExecute }),
        );
      } catch (error) {
        if (error instanceof ExecuteSubmittedError && !error.nonceAdvanced) throw error;
        const landed = await sessionSignerExpiry(reader, account, controllerAddress).catch(() => 0n);
        if (landed <= 0n) throw error;
        hash = error instanceof ExecuteSubmittedError ? error.hash : undefined;
      }
      report?.("Waiting for the chain to confirm the key", hash);
      const confirmed = async () => (await sessionSignerExpiry(reader, account, controllerAddress).catch(() => 0n)) > 0n;
      if (hash) {
        try {
          const receipt = await waitForReceipt(reader, hash, { pollMs: 1_000, rpcUrls: receiptRpcUrls(choice, rpcOf(choice)) });
          if (receipt.status !== "success" && !(await confirmed())) throw new Error("The controller key was not registered on chain.");
        } catch (error) {
          if (!(await confirmed())) throw error;
        }
      } else {
        const deadline = Date.now() + 180_000;
        while (!(await confirmed())) {
          if (Date.now() > deadline) throw new Error("The controller key did not land on chain in time.");
          await new Promise((resolve) => setTimeout(resolve, 2_000));
        }
      }
      // The contract clamps addSessionKey to the account window; report what actually landed.
      const onChain = await sessionSignerExpiry(reader, account, controllerAddress).catch(() => expiry);
      const providerId = record.providerId;
      let serviceUrl = "";
      if (/^\d+$/.test(providerId)) {
        try {
          const { getPDPProvider } = await import("@filoz/synapse-core/sp-registry");
          const provider = await getPDPProvider(reader as never, { providerId: BigInt(providerId) });
          serviceUrl = provider?.pdp?.serviceURL ?? "";
        } catch {
          serviceUrl = "";
        }
      }
      let ownerMaterial: ControllerOwnerMaterial | null = null;
      let captured: ReturnType<typeof takeCapturedPrf> = null;
      try {
        captured = takeCapturedPrf();
        if (!privateMaterial) {
          report?.("Deriving private folder key");
          privateMaterial = await tryPrivateMaterial();
        }
        if (input.includeOwner) {
          if (!passkey) throw new Error("Include owner key is only available for a passkey sign-in (a connected wallet holds that key itself).");
          if (!captured || captured.output.length < 32) {
            throw new Error("This passkey didn't return an encryption key, so the owner key can't be included. Try again, or export without the owner key.");
          }
          ownerMaterial = ownerMaterialFromPrf(captured.output);
        }
      } finally {
        takeCapturedPrf();
      }

      if (!privateMaterial && isPrivate) {
        throw new Error("Open your private folder once in this browser first, then export again.");
      }
      const privateUnavailableNote = privateMaterial
        ? undefined
        : "Private folder keys are not in this bundle: this browser has no stored private-folder credential, and the passkey prompt did not yield one. Open your private folder once in this browser, then export again. The main dataset is public.";

      return buildControllerBundle({
        network: choice,
        chainId: chain.id,
        rpcUrl: rpcOf(choice),
        sponsorUrl: sponsorUrl(choice),
        account,
        dataset: { id: datasetId, providerId, serviceUrl, visibility: isPrivate ? "private" : "public" },
        volumeName: input.volumeName,
        contracts: {
          folderRegistry: registryConfig(choice).address,
          warmStorage: chain.contracts.fwss.address,
          sessionKeyRegistry: chain.contracts.sessionKeyRegistry?.address ?? "",
          usdfc: chain.contracts.usdfc.address,
          payments: chain.contracts.filecoinPay.address,
        },
        controllerPrivateKey: controllerKey,
        expiry: onChain > 0n && onChain < expiry ? onChain : expiry,
        privateMaterial,
        privateUnavailableNote,
        ownerMaterial,
      });
      } finally {
        takeCapturedPrf();
      }
    },
    sessionGate(choice) {
      return gateFor(choice);
    },
    async refundSession(choice, report?: ChainReporter) {
      const address = owner();
      const chain = chainOf(choice);
      const stored = loadSession(chain.id, address);
      if (!stored) return { refunded: 0n };
      const account = privateKeyToAccount(stored.privateKey as Hex);
      const reader = publicClient(choice);
      const balance = await reader.getBalance({ address: account.address });
      let refunded = 0n;
      // Gasless mode: the session key never holds FIL, so there is nothing to refund; just forget it.
      if (balance > 0n && !payer) {
        const fees = await reader.estimateFeesPerGas();
        const maxFee = fees.maxFeePerGas ?? (await reader.getGasPrice());
        const gas = await reader.estimateGas({ account, to: address, value: 1n }).catch(() => 3_000_000n);
        // FEVM gas estimates are loose; keep a 30% margin so the sweep never underfunds itself.
        const reserve = ((gas * 13n) / 10n) * maxFee;
        if (balance > reserve) {
          const sender = createWalletClient({ account, chain, transport: withTransientRetry(http(rpcOf(choice))) });
          refunded = balance - reserve;
          const hash = await sender.sendTransaction({ account, chain, to: address, value: refunded, gas: (gas * 13n) / 10n, maxFeePerGas: maxFee });
          const receipt = await watchReceipt(choice, hash, "session", report);
          if (receipt.status !== "success") throw new Error("Refund transaction failed.");
          report?.({ flow: "session", phase: "done", hash });
        }
      }
      clearSession(chain.id, address);
      forgetLogin(stored);
      return { refunded };
    },
    async fixPayments(choice, report?: ChainReporter, force = false) {
      if (isSponsored()) {
        // Card payment: Stripe Checkout; the sponsor deposits USDFC after the signed webhook (FWSS is approved at init).
        const account = await resolvePayer();
        if (account && !force) {
          const before = await readPayments(choice, account);
          if (paymentsReady(before.deposited, before.approved)) return;
        }
        stripeModeNote(choice);
        // Minimums (charge − Stripe fee ≥ $2.00, + $1.50 creation fee on the first purchase) are enforced by the sponsor too.
        const limits = await warmPricing(choice).catch(() => DEFAULT_SPONSOR_LIMITS);
        const requestedUsd = Number(typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("usd") ?? "" : "");
        const usd = Number.isFinite(requestedUsd) && requestedUsd > 0
          ? sponsoredPurchaseUsd(limits, !account, requestedUsd)
          : sponsoredPurchaseUsd(limits, !account);
        report?.({ flow: "payment", phase: "signing", label: intentText(INTENTS.sponsoredCredits(usd)) });
        const here = typeof window !== "undefined" && window.location ? `${window.location.origin}${window.location.pathname ?? "/"}` : "http://localhost/";
        const chain = chainOf(choice);
        const nowSec = BigInt(Math.floor(Date.now() / 1000));
        const expiresAt = nowSec + BigInt(SESSION_TTL_SEC);
        const pending = loadPendingSession(chain.id);
        const privateKey = (pending && sessionUsable(pending, nowSec) ? pending.privateKey : generatePrivateKey()) as Hex;
        const sessionAddress = privateKeyToAccount(privateKey).address;
        savePendingSession({ v: 1, chainId: chain.id, root: "0x0000000000000000000000000000000000000000", privateKey, sessionAddress, expiry: expiresAt.toString() });
        // Embedded Checkout (in-page) when this build has the network's publishable key; else the hosted page.
        const embedKey = options.openCheckout ? null : embeddedCheckoutKey(choice);
        if (embedKey) preloadEmbeddedCheckout(choice);
        const checkoutInput = {
          usd,
          successUrl: `${here}?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
          cancelUrl: `${here}?checkout=cancel`,
          sessionKey: sessionAddress,
          sessionExpiry: expiresAt.toString(),
        };
        let checkout: Awaited<ReturnType<typeof buySponsoredCredits>>;
        try {
          checkout = await buySponsoredCredits(await sponsorSigner(choice), chain.id, { ...checkoutInput, ...(embedKey ? { embedded: true } : {}) });
        } catch (error) {
          // A sponsor that cannot make an embedded session must never block Create: retry once as the hosted page.
          if (!embedKey || !/internal error|50\d|Stripe/i.test(error instanceof Error ? error.message : String(error))) throw error;
          console.warn("ProvenStorage embedded checkout unavailable; using the hosted page", error);
          checkout = await buySponsoredCredits(await sponsorSigner(choice), chain.id, checkoutInput);
        }
        if (embedKey && checkout.clientSecret) {
          // latency-ack: onComplete starts the same /credits wait the hosted return did, minus the page reload.
          rememberCheckoutSession(checkout.id);
          const outcome = await runEmbeddedCheckout(embedKey, checkout.clientSecret);
          if (outcome !== "complete") throw new Error("Payment was cancelled.");
          await settleCheckout(checkout.id);
          return;
        }
        if (!checkout.url) throw new Error("Stripe did not return a checkout page. Try again.");
        await (options.openCheckout ?? leaveTo)(checkout.url);
        return;
      }
      const address = requireRoot();
      const { Synapse } = await import("@filoz/synapse-sdk");
      const synapse = new Synapse({
        client: (await walletClient(choice)) as never,
        source: "fifolders",
      });
      const before = await readPayments(choice, address);
      if (!force && paymentsReady(before.deposited, before.approved)) return;
      // Funded but not max-approved (what uploads need): approve only, no second deposit.
      const approveOnly = before.deposited > 0n && !before.approved;
      const intent = approveOnly ? INTENTS.approvePayments : INTENTS.depositAndApprove(formatToken(PAYMENT_DEPOSIT));
      report?.({ flow: "payment", phase: "signing", label: intentText(intent) });
      const hash = await withWalletIntent(intent, () =>
        approveOnly
          ? synapse.payments.approveService()
          : synapse.payments.depositWithPermitAndApproveOperator({ amount: PAYMENT_DEPOSIT }),
      );
      if (!paymentsReady(before.deposited, before.approved)) signatures += SIGNATURES.paymentFix;
      await watchReceipt(choice, hash, "payment", report);
      report?.({ flow: "payment", phase: "done", hash });
    },
    async createDataset(input) {
      if (isSponsored()) {
        const account = await ensurePayer();
        const createdAt = new Date().toISOString();
        const chainId = chainOf(input.chain).id;
        const base = { app: "fifolders", volume: input.volumeName, created: createdAt };
        // Private: the Keysmith owner (wallet, or a passkey-PRF key) signs the group key here; the sponsor only sees
        // read=restricted and the key's id and commitment.
        const privateMetadata = input.visibility === "private"
          ? await privateCreateMetadata(await privateSigner(input.chain), chainId, base, (intent, run) => withWalletIntent(intent as never, run))
          : null;
        const metadata = privateMetadata ?? base;
        // A dropped fetch after the sponsor already created the dataset must not leave the user stuck
        // or immediately POST /dataset again (that would open a second dataset).
        const made = await createWithAdoption({
          listIds: async () => (await listDatasets(input.chain)).map((dataset) => dataset.id),
          create: async () => {
            try {
              return await createSponsoredDataset(await sponsorSigner(input.chain), chainId, metadata);
            } catch (error: unknown) {
              // Right after a handover the new session key may not be on chain yet: sign this one request as the owner.
              if (!/session key not authorized/i.test(error instanceof Error ? error.message : String(error))) throw error;
              return createSponsoredDataset(await sponsorSigner(input.chain, false), chainId, metadata);
            }
          },
        });
        if (privateMetadata) noteVisibility(chainId, made.dataSetId, privateMetadata);
        saveLastDataset(chainId, account, made.dataSetId);
        selectedDataset = made.dataSetId;
        return;
      }
      const address = requireRoot();
      const session = await sessionFor(input.chain, address);
      const { Synapse } = await import("@filoz/synapse-sdk");
      const synapse = Synapse.create({
        account: address,
        chain: chainOf(input.chain),
        transport: walletWithPublicReads(requireProvider(), rpcOf(input.chain)),
        source: "fifolders",
        sessionKey: session,
      });
      const createdAt = new Date().toISOString();
      const baseMetadata = { app: "fifolders", volume: input.volumeName, created: createdAt };
      const wallet = await walletClient(input.chain);
      const privateMetadata = await createDatasetMetadata({
        visibility: input.visibility,
        wallet: { address, signTypedData: (args) => wallet.signTypedData({ account: address, ...args }) },
        chainId: chainOf(input.chain).id,
        base: baseMetadata,
        prompt: (intent, run) => withWalletIntent(intent as never, run),
      });
      const context = await synapse.storage.createContext({
        withCDN: false,
        metadata: privateMetadata ?? baseMetadata,
      });
      const providerId = context.provider.id.toString();
      const id = context.dataSetId != null ? context.dataSetId.toString() : `provider:${providerId}`;
      const record: DatasetRecord = {
        id,
        provider: shorten(context.serviceProvider),
        providerId,
        pieceCount: "0",
        size: "—",
        created: createdAt.slice(0, 10),
      };
      if (privateMetadata) {
        record.visibility = "private";
        if (id.startsWith("provider:")) savePendingPrivate(chainOf(input.chain).id, address, providerId, privateMetadata);
        else noteVisibility(chainOf(input.chain).id, id, privateMetadata);
      }
      if (id.startsWith("provider:")) savePending(input.chain, address, record);
      saveLastDataset(chainOf(input.chain).id, address, id);
      selectedDataset = id;
    },
    selectDataset(id, choice) {
      selectedDataset = id;
      if (root) saveLastDataset(chainOf(choice).id, owner(), id);
    },
    async enter(input) {
      reportLoadStep("Finding your folders…");
      if (isSponsored()) await resolvePayer();
      if (payer) {
        // Passkey sign-in has no secp256k1 wallet for the EIP-712 volume key; encryption stays wallet-only.
        if (passkey && input.encrypt) throw new Error("Encrypted Folders need a wallet signature. Sign in with a wallet to encrypt, or turn encryption off.");
        const address = payer;
        const chain = chainOf(input.chain);
        await awaitLocalSession(chain.id, address);
        const config = registryConfig(input.chain);
        const datasetId = selectedDataset || loadLastDataset(chain.id, address) || "";
        if (datasetId) saveLastDataset(chain.id, address, datasetId);
        reportLoadStep("Checking this browser's wallet session…");
        reportLoadStep("Connecting to storage…");
        const wallet = passkey ? null : await walletClient(input.chain);
        const cacheKey = `fifolders:volume-sig:${chain.id}:${address.toLowerCase()}:${config.address.toLowerCase()}:${input.volumeName}`;
        let cas: Session["cas"] | undefined;
        // Upload checkpoints also feed the copy catalog that Delete forever uses to remove pieces.
        const onReplication = (notice: { phase: UploadCheckpoint["phase"]; expectedCopies: number; providers: UploadCheckpoint["providers"]; error?: string }) => {
          const checkpoint: UploadCheckpoint = {
            phase: notice.phase,
            expectedCopies: notice.expectedCopies,
            providers: notice.providers,
            checks: 0,
            nextCheckAt: 0,
            ...(notice.error ? { error: notice.error } : {}),
          };
          saveCheckpoint(`${address.toLowerCase()}:${input.volumeName}`, checkpoint);
        };
        reportLoadStep("Reading your folders from Filecoin…");
        const opened = await openSponsoredVolume({
          pickVolumeName: ({ registry, owner, volumeName, privateName }) =>
            pickOpenVolumeName({ registry, owner, volumeName, privateName }),
          chain: input.chain,
          waitForReceipt: waitCommitReceipt(input.chain, publicClient(input.chain)),
          volumeName: input.volumeName,
          datasetId: datasetId || undefined,
          payer,
          wrapStorage: (storage) => gateWrites(input.chain, withProviderFallback(storage, input.chain)),
          wrapRegistry: (registry) => {
            const observed = observeRegistry(registry);
            cas = observed.cas;
            return observed.registry;
          },
          wrapMigration: labelMigration,
          onReplication,
          // Private (read=restricted) data sets: encrypted pieces read through the provider's gate.
          privateVolume: async ({ synapse, datasetId: id }) =>
            privateEnter({
              synapse: synapse as never,
              datasetId: id,
              chain: input.chain,
              chainId: chain.id,
              owner: address,
              wallet: () => privateSigner(input.chain),
              session: loadSession(chain.id, address),
              volumeName: input.volumeName,
              storageOptions: { dataSetId: BigInt(id), onReplication: onReplication as never },
              wrap: (inner) => gateWrites(input.chain, inner),
              prompt: (intent, run) => withWalletIntent(intent as never, run),
            }),
          encryption: input.encrypt
            ? {
                signer: {
                  signTypedData: async (parameters) => {
                    const cached = localStorage.getItem(cacheKey) as Hex | null;
                    if (cached) return cached;
                    const signature = await withWalletIntent(INTENTS.unlock, () => wallet!.signTypedData(parameters as never));
                    localStorage.setItem(cacheKey, signature);
                    signatures += SIGNATURES.encryptSign;
                    return signature;
                  },
                },
                mode: "eip712",
                chainId: chain.id,
                registryAddress: config.address,
              }
            : undefined,
        });
        installPieceDetails(input.chain, opened.datasetId, opened.synapse);
        attachSaveBehaviour(opened.volume, { chain: input.chain });
        return {
          volume: opened.volume,
          owner: address,
          chain: input.chain,
          encrypted: input.encrypt,
          volumeName: input.volumeName,
          cas: cas!,
          datasetId: opened.datasetId,
          removalAdapters: opened.removals,
        };
      }
      const address = owner();
      const chain = chainOf(input.chain);
      const config = registryConfig(input.chain);
      const client = publicClient(input.chain);
      const legacy = await legacyRegistry(input.chain, client);
      reportLoadStep("Checking this browser's wallet session…");
      const session = await sessionFor(input.chain, address);
      reportLoadStep("Connecting to storage…");
      const { Synapse } = await import("@filoz/synapse-sdk");
      const synapse = Synapse.create({
        account: address,
        chain,
        // Gasless: the payer is a contract, so nothing may go through the wallet; the session key signs.
        transport: payer ? publicTransport(input.chain) : walletWithPublicReads(requireProvider(), rpcOf(input.chain)),
        source: "fifolders",
        sessionKey: session,
      });
      const datasetId = selectedDataset || loadLastDataset(chain.id, address) || "";
      // Cache the preferred dataset so the next visit can render it before the wallet connects.
      if (datasetId) saveLastDataset(chain.id, address, datasetId);
      const storageOptions = datasetId.startsWith("provider:")
        ? { providerId: BigInt(datasetId.slice("provider:".length) || "0") }
        : datasetId
          ? { dataSetId: BigInt(datasetId) }
          : {};
      installPieceDetails(input.chain, datasetId, synapse);
      const privateParts = payer || passkey
        ? null
        : await privateEnter({
            synapse: synapse as never,
            datasetId,
            chain: input.chain,
            chainId: chain.id,
            owner: address,
            wallet: { address, signTypedData: async (args) => (await walletClient(input.chain)).signTypedData({ account: address, ...args }) },
            session: loadSession(chain.id, address),
            volumeName: input.volumeName,
            storageOptions,
            // Private pieces are only served through the gate: no public-provider fallback.
            wrap: (inner) => inner,
            prompt: (intent, run) => withWalletIntent(intent as never, run),
          });
      const storage = privateParts?.storage ?? withProviderFallback(createSynapseStorage(synapse, {
        ...storageOptions,
        // Gasless: the sponsor opened one dataset; a second copy would need a second sponsored dataset.
        copies: payer ? 1 : 2,
        onReplication: (notice) => {
          const checkpoint: UploadCheckpoint = {
            phase: notice.phase,
            expectedCopies: notice.expectedCopies,
            providers: notice.providers,
            checks: 0,
            nextCheckAt: 0,
            ...(notice.error ? { error: notice.error } : {}),
          };
          saveCheckpoint(`${address.toLowerCase()}:${input.volumeName}`, checkpoint);
        },
      }), input.chain);
      const stored = loadSession(chain.id, address);
      const registryWallet = payer && stored
        ? createWalletClient({ account: payer, chain, transport: sponsoredTransport({ rpc: rpcOf(input.chain), chainId: chain.id, account: payer, sessionKey: stored.privateKey }) })
        : legacy
        ? await walletClient(input.chain)
        : createWalletClient({
            account: privateKeyToAccount(loadSession(chain.id, address)!.privateKey),
            chain,
            transport: withTransientRetry(http(rpcOf(input.chain))),
          });
      const observed = observeRegistry(
        createViemRegistry({
      wrapMigration: labelMigration,
          address: config.address,
          publicClient: client,
          waitForReceipt: waitCommitReceipt(input.chain, client),
          walletClient: registryWallet,
          fromBlock: config.fromBlock,
          // Gasless: the account itself is the owner, so commits go to `commit` (allowlisted), not `commitFor`.
          signer: legacy || payer ? "auto" : "session-key",
        }),
      );
      const cacheKey = `fifolders:volume-sig:${chain.id}:${address.toLowerCase()}:${config.address.toLowerCase()}:${input.volumeName}`;
      // Passkey sign-in has no secp256k1 wallet for the EIP-712 volume key; encryption stays wallet-only for now.
      if (passkey && input.encrypt) throw new Error("Encrypted Folders need a wallet signature. Sign in with a wallet to encrypt, or turn encryption off.");
      const wallet = passkey ? null : await walletClient(input.chain);
      reportLoadStep("Reading your folders from Filecoin…");
      const volume = await openVolume({
        storage,
        registry: observed.registry,
        owner: address,
        name: await pickOpenVolumeName({
          registry: observed.registry,
          owner: address,
          volumeName: input.volumeName,
          privateName: privateParts?.name ?? null,
        }),
        encryption: privateParts
          ? privateParts.encryption
          : input.encrypt
          ? {
              signer: {
                signTypedData: async (parameters) => {
                  const cached = localStorage.getItem(cacheKey) as Hex | null;
                  if (cached) return cached;
                  const signature = await withWalletIntent(INTENTS.unlock, () => wallet!.signTypedData(parameters as never));
                  localStorage.setItem(cacheKey, signature);
                  signatures += SIGNATURES.encryptSign;
                  return signature;
                },
              },
              mode: "eip712",
              chainId: chain.id,
              registryAddress: config.address,
            }
          : undefined,
      });
      privateParts?.opened(volume);
      const opened: Session = {
        volume,
        owner: address,
        chain: input.chain,
        encrypted: input.encrypt || Boolean(privateParts),
        volumeName: input.volumeName,
        cas: observed.cas,
        datasetId,
        ...(payer
          ? {
              removalAdapters: liveRemovalAdapters({
                client,
                context: (id) => synapse.storage.createContext({ dataSetId: BigInt(id), withCDN: false }) as never,
              }),
            }
          : {}),
      };
      return opened;
    },
    async peek(input) {
      reportLoadStep("Finding your folders…");
      const owner = input.owner ?? payer ?? root ?? readStoredWallet()?.address;
      // Passkey sign-in stores 0x000… here; findDataSets on that address can hang the load step.
      if (!isUsableAccountAddress(owner)) return null;
      const address = getAddress(owner);
      const chain = chainOf(input.chain);
      const config = registryConfig(input.chain);
      const client = publicClient(input.chain);
      const { Synapse } = await import("@filoz/synapse-sdk");
      // Public reads only: no wallet transport, so nothing here can prompt or sign.
      const synapse = Synapse.create({ account: address, chain, transport: publicTransport(input.chain), source: "fifolders" });
      let datasetId = selectedDataset || loadLastDataset(chain.id, address) || "";
      if (!datasetId || datasetId.startsWith("provider:")) {
        // New origin or cleared storage: find the owner's datasets on chain instead of showing nothing.
        const found = await synapse.storage.findDataSets({ address });
        const live = found.filter((dataset) => dataset.isLive !== false).map((dataset) => toDataset(input.chain, dataset));
        datasetId = chooseDataset(await detectDrives(input.chain, input.volumeName, live, address), null).selectedId ?? "";
      }
      if (!datasetId || datasetId.startsWith("provider:")) return null;
      if (knownVisibility(chain.id, datasetId) === "private") return null;
      if (!knownVisibility(chain.id, datasetId)) {
        // Unknown yet (fresh browser): private data sets cannot be browsed without a key.
        const ctx = (await synapse.storage.createContext({ dataSetId: BigInt(datasetId), withCDN: false }).catch(() => null)) as { dataSetMetadata?: Record<string, string> } | null;
        if (ctx && noteVisibility(chain.id, datasetId, ctx.dataSetMetadata) === "private") return null;
      }
      installPieceDetails(input.chain, datasetId, synapse);
      const storage = withProviderFallback(createSynapseStorage(synapse, { dataSetId: BigInt(datasetId), copies: 2 }), input.chain);
      const observed = observeRegistry(
        createViemRegistry({
      wrapMigration: labelMigration,
          address: config.address,
          publicClient: client,
          waitForReceipt: waitCommitReceipt(input.chain, client),
          walletClient: createWalletClient({ account: address, chain, transport: withTransientRetry(http(rpcOf(input.chain))) }),
          fromBlock: config.fromBlock,
          signer: "session-key",
        }),
      );
      const volume = await openVolume({ storage, registry: observed.registry, owner: address, name: input.volumeName });
      return { volume, owner: address, chain: input.chain, encrypted: false, volumeName: input.volumeName, cas: observed.cas, datasetId };
    },
    async reopen(input) {
      return this.enter(input);
    },
    async terminateDataset(choice, datasetId) {
      const address = owner();
      const chain = chainOf(choice);
      const data = encodeFunctionData({
        abi: [{ type: "function", name: "terminateService", stateMutability: "nonpayable", inputs: [{ name: "dataSetId", type: "uint256" }], outputs: [] }],
        functionName: "terminateService",
        args: [BigInt(datasetId)],
      });
      if (payer) {
        const stored = loadSession(chain.id, address);
        if (!stored) throw new Error("Authorize the session key first.");
        const key = privateKeyToAccount(stored.privateKey);
        const hash = await relayExecute({ client: publicClient(choice), chainId: chain.id, account: payer, target: chain.contracts.fwss.address, data, sign: (typed) => key.signTypedData(typed) });
        const receipt = await publicClient(choice).waitForTransactionReceipt({ hash });
        if (receipt.status !== "success") throw new Error(`Deleting dataset #${datasetId} failed (${hash}).`);
        if (selectedDataset === datasetId || loadLastDataset(chain.id, address) === datasetId) {
          selectedDataset = "";
          saveLastDataset(chain.id, address, "");
        }
        return hash;
      }
      const client = await walletClient(choice);
      return client.sendTransaction({ account: address, chain, to: chain.contracts.fwss.address, data });
    },
    disconnect() {
      lockPasskeyOwners();
      root = null;
      payer = null;
      passkey = null;
      provider = null;
      removeNamespacedStorage(PERMITTED_KEY);
      localStorage.removeItem(walletStorageKey());
    },
  };

  /** Session keys whose loginAndFund receipt succeeded in this tab, by address. */
  function justAuthorized(stored: StoredSession, nowSec: bigint): boolean {
    if (!sessionUsable(stored, nowSec)) return false;
    const at = confirmedLogins.get(stored.sessionAddress.toLowerCase());
    if (at && Date.now() - at < FRESH_LOGIN_MS) return true;
    return isFreshLogin(stored.chainId, stored.root);
  }

  async function sessionFor(choice: ChainChoice, address: Address) {
    const chain = chainOf(choice);
    const stored = loadSession(chain.id, address);
    if (!stored) throw new Error("Authorize the session key first.");
    const expiry = BigInt(stored.expiry);
    if (payer) return sponsoredSessionKey(choice, stored);
    const sessionKey = fromSecp256k1({
      privateKey: stored.privateKey,
      root: address,
      chain,
      transport: withTransientRetry(http(rpcOf(choice))),
      expirations: {
        [CreateDataSetPermission]: expiry,
        [AddPiecesPermission]: expiry,
        [SchedulePieceRemovalsPermission]: expiry,
        [DeleteDataSetPermission]: expiry,
        [folderCommitPermission()]: expiry,
      },
    });
    const now = BigInt(Math.floor(Date.now() / 1000));
    // Right after login the RPC may still read zero expiries; keep the stored ones instead.
    if (justAuthorized(stored, now)) return sessionKey;
    try {
      await sessionKey.syncExpirations(provenstoragePermissions());
    } catch {
      // A failed read keeps the stored expirations. Synapse.create still rejects a dead key.
    }
    const expiries = provenstoragePermissions().map((permission) => sessionKey.expirations[permission] ?? 0n);
    if (sessionGateFromExpiries(expiries, now) === "expired") throw new Error(SESSION_PERMISSION_ERROR);
    return sessionKey;
  }

  /** Gasless login: the wallet signs one Execute(addSessionKey) (free); the sponsor submits it. */
  async function authorizeSponsored(choice: ChainChoice, account: Address, privateKey: Hex, expiresAt: bigint, report?: ChainReporter): Promise<void> {
    const chain = chainOf(choice);
    const sessionAddress = privateKeyToAccount(privateKey).address;
    const owner = passkey;
    const client = owner ? null : await walletClient(choice);
    report?.({ flow: "session", phase: "signing", label: intentText(INTENTS.sponsoredSession) });
    const signExecute = async (typed: Parameters<Parameters<typeof relayExecute>[0]["sign"]>[0]) =>
      owner ? encodeContractAssertion(await passkeyAssert(owner.credentialId, hashTypedData(typed), prfForPasskey())) : client!.signTypedData({ account: requireRoot(), ...typed });
    let hash: Hex | undefined;
    try {
      hash = await withWalletIntent(INTENTS.sponsoredSession, () =>
        relayExecute({
          client: publicClient(choice),
          chainId: chain.id,
          account,
          target: account,
          data: addSessionKeyData(sessionAddress, expiresAt),
          sign: signExecute,
        }),
      );
    } catch (error) {
      // A 500 (or a dropped response) after the relayer broadcast still advances the account nonce.
      // If the key is on chain, treat it as success and keep it, whatever the client-side error was.
      if (error instanceof ExecuteSubmittedError && !error.nonceAdvanced) throw error;
      const expiry = await sessionSignerExpiry(publicClient(choice), account, sessionAddress).catch(() => 0n);
      // This Execute's expiry, not an older registration of a reused key.
      if (expiry < expiresAt) throw error;
      signatures += SIGNATURES.sessionLogin;
      const submitted = error instanceof ExecuteSubmittedError ? error.hash : undefined;
      report?.({ flow: "session", phase: "done", ...(submitted ? { hash: submitted } : {}) });
      saveSession({ v: 1, chainId: chain.id, root: account, privateKey, sessionAddress, expiry: expiresAt.toString() });
      rememberLogin({ chainId: chain.id, root: account, sessionAddress });
      return;
    }
    signatures += SIGNATURES.sessionLogin;
    // The sponsor already accepted this key off-chain and registers it on chain in the background (server-retried):
    // keep the session now, open the drive at once, and show the chain step as background progress. Writes that the
    // provider verifies on chain wait for it (gateWrites); a revert drops the key again.
    saveSession({ v: 1, chainId: chain.id, root: account, privateKey, sessionAddress, expiry: expiresAt.toString() });
    rememberLogin({ chainId: chain.id, root: account, sessionAddress });
    if (hash) report?.({ flow: "session", phase: "submitted", hash });
    const landing = (async () => {
      try {
        const receipt = await watchReceipt(choice, hash!, "session", report);
        // Only drop the key when the chain agrees it was never registered (a successful Execute keeps it).
        const registered = receipt.status === "success" || (await sessionSignerExpiry(publicClient(choice), account, sessionAddress).catch(() => 0n)) > 0n;
        if (!registered) {
          clearSession(chain.id, account);
          forgetLogin({ chainId: chain.id, root: account, sessionAddress });
          report?.({ flow: "session", phase: "signing", label: "Session key was not registered; sign in again" });
          return;
        }
        report?.({ flow: "session", phase: "done", hash });
      } catch {
        // Don't leave the activity row spinning: the in-tab receipt watch will still confirm if the
        // tx lands, or flip to Retry after the 10-minute bound. Drive stays usable (session already saved).
        report?.({ flow: "session", phase: "confirming", ...(hash ? { hash } : {}) });
      } finally {
        sessionLanding.delete(sessionAddress.toLowerCase());
      }
    })();
    sessionLanding.set(sessionAddress.toLowerCase(), landing);
  }

  /** Wait (bounded) for the stored session key's background registration before a write the provider verifies on chain. */
  async function sessionLanded(choice: ChainChoice, address: Address): Promise<void> {
    const stored = loadSession(chainOf(choice).id, address);
    // addPieces is verified against SessionKeyRegistry, not our receipt poll. Waiting for
    // sessionLanding first made every first save sit an extra Filecoin epoch: Glif's
    // eth_getTransactionReceipt can lag ~30s after the addSessionKey block is already produced.
    // The activity row still watches the receipt in the background. Drive open after Stripe is unchanged.
    if (payer && stored) {
      saveTrace("gate.start");
      let refreshed = false;
      await waitForSessionLogin({
        expiries: async () => {
          const expiries = await onchainExpiries(choice, stored.sessionAddress);
          saveTrace("gate.poll", `registered=${expiries.every((value) => value > 0n)}`);
          // Registered but about to expire: renew now (one more passkey prompt) instead of waiting for a registration
          // that is already there and then failing the add with an expired key.
          if (!refreshed && sessionKeyNeedsRefresh(expiries, BigInt(Math.floor(Date.now() / 1000)))) {
            refreshed = true;
            saveTrace("gate.refresh");
            await authorizeNow(choice, true);
          }
          return expiries;
        },
        onWait: (elapsedSec) => reportLoadStep(`Registering this browser on Filecoin… ${elapsedSec}s elapsed (about 30s per block).`),
      });
      return;
    }
    const pending = stored && sessionLanding.get(stored.sessionAddress.toLowerCase());
    if (pending) await Promise.race([pending, new Promise((resolve) => setTimeout(resolve, 150_000))]);
  }

  function gateWrites<T extends { put?: unknown }>(choice: ChainChoice, storage: T): T {
    const put = (storage as { put?: (...args: unknown[]) => Promise<unknown> }).put;
    if (typeof put !== "function") return storage;
    // The bytes go to the provider at once; only the add-pieces request (verified on chain) waits for the key.
    (storage as { put: (...args: unknown[]) => Promise<unknown> }).put = async (data: unknown, opts?: unknown) => {
      const beforeAdd = () => sessionLanded(choice, owner());
      return put.call(storage, data, { ...((opts as object | undefined) ?? {}), beforeAdd });
    };
    return storage;
  }

  /**
   * Session key under the sponsored account. It holds AddPieces + SchedulePieceRemovals on chain, never CreateDataSet
   * (the sponsor opens datasets). synapse-sdk 0.40 refuses keys without its default scopes, so the unused
   * CreateDataSet / DeleteDataSet entries are set locally only; a provider would reject any such signature.
   */
  async function sponsoredSessionKey(choice: ChainChoice, stored: StoredSession) {
    const now = BigInt(Math.floor(Date.now() / 1000));
    let expiry = BigInt(stored.expiry);
    if (!justAuthorized(stored, now)) {
      const expiries = await onchainExpiries(choice, stored.sessionAddress).catch(() => [expiry]);
      if (sessionGateFromExpiries(expiries, now) === "expired") throw new Error(SESSION_PERMISSION_ERROR);
      expiry = expiries.reduce((min, value) => (value < min ? value : min));
    }
    return fromSecp256k1({
      privateKey: stored.privateKey,
      root: stored.root,
      chain: chainOf(choice),
      transport: withTransientRetry(http(rpcOf(choice))),
      expirations: {
        [CreateDataSetPermission]: expiry,
        [AddPiecesPermission]: expiry,
        [SchedulePieceRemovalsPermission]: expiry,
        [DeleteDataSetPermission]: expiry,
      },
    });
  }

  /** Gasless mode before the sponsor created the account: nothing to show yet, payment step pending. */
  function sponsorPending(choice: ChainChoice): WalletPanel {
    void choice;
    return {
      address: root ?? (passkey ? `Passkey ${passkey.x.slice(0, 10)}…` : requireRoot()),
      fil: "0",
      usdfc: "0",
      deposit: "0",
      availableFunds: "0",
      lockupRate: "0",
      paymentsReady: false,
      sessionReady: false,
      sessionExpiry: "",
      datasets: [],
      selectedDatasetId: "",
      createPrimary: true,
      autoPicked: false,
      legacyRegistry: false,
      signatures,
      connectPrompts,
    };
  }

  async function watchReceipt(choice: ChainChoice, hash: Hex, flow: "session" | "payment", report?: ChainReporter) {
    report?.({ flow, phase: "submitted", hash });
    const reader = publicClient(choice);
    const started = Date.now();
    const startBlock = await reader.getBlockNumber().catch(() => 0n);
    report?.({ flow, phase: "confirming", hash, blocks: 0, elapsedSec: 0 });
    const timer = setInterval(() => {
      void reader
        .getBlockNumber()
        .then((block) => {
          report?.({
            flow,
            phase: "confirming",
            hash,
            blocks: Number(block > startBlock ? block - startBlock : 0n),
            elapsedSec: Math.max(0, Math.round((Date.now() - started) / 1000)),
          });
        })
        .catch(() => undefined);
    }, 2000);
    try {
      return await waitForReceipt(reader, hash, { pollMs: 1_000, rpcUrls: receiptRpcUrls(choice, rpcOf(choice)) });
    } finally {
      clearInterval(timer);
    }
  }

  async function readPayments(
    choice: ChainChoice,
    address: Address,
  ): Promise<{ deposited: bigint; approved: boolean; availableFunds: bigint; lockupRate: bigint }> {
    const { Synapse } = await import("@filoz/synapse-sdk");
    const synapse = new Synapse({
      client: createWalletClient({
        account: address,
        chain: chainOf(choice),
        // Gasless: the payer is a contract and there may be no wallet at all (passkey); reads only.
        transport: payer || passkey ? publicTransport(choice) : walletWithPublicReads(requireProvider(), rpcOf(choice)),
      }) as never,
      source: "fifolders",
    });
    const info = (await synapse.payments.accountInfo()) as { funds?: bigint; availableFunds?: bigint; lockupRate?: bigint };
    const approval = await synapse.payments.serviceApproval();
    const approved = isMaxApproved(approval);
    const availableFunds = info.availableFunds ?? info.funds ?? 0n;
    return { deposited: availableFunds, approved, availableFunds, lockupRate: info.lockupRate ?? 0n };
  }
}

function readStoredWallet(): StoredWallet | null {
  const raw = readNamespacedStorage("fifolders:wallet");
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as StoredWallet;
    if (!parsed?.address || !parsed.rdns) return null;
    return parsed;
  } catch {
    return null;
  }
}

function inputChainId(chain: ChainChoice): string {
  return chain === "mainnet" ? "0x13a" : "0x4cb2f";
}

function toDataset(choice: ChainChoice, dataset: {
  dataSetId: bigint;
  serviceProvider?: string;
  providerId?: bigint;
  activePieceCount?: bigint;
  metadata?: Record<string, string>;
}): DatasetRecord {
  const id = dataset.dataSetId.toString();
  const meta = readMeta(choice, id);
  return {
    id,
    provider: dataset.serviceProvider ? shorten(dataset.serviceProvider) : `provider ${dataset.providerId?.toString() ?? "?"}`,
    providerId: dataset.providerId?.toString() ?? "",
    pieceCount: (dataset.activePieceCount ?? 0n).toString(),
    size: meta?.size ?? "—",
    created: dataset.metadata?.created?.slice(0, 10) || meta?.created || "—",
    ...(isDriveSource(dataset.metadata?.source) ? { source: FILECOIN_DRIVE_SOURCE } : {}),
    visibility: noteVisibility(choice === "mainnet" ? mainnet.id : calibration.id, id, dataset.metadata),
  };
}

function shorten(value: string): string {
  return value.length > 12 ? `${value.slice(0, 6)}…${value.slice(-4)}` : value;
}

function pendingKey(choice: ChainChoice, root: Address): string {
  const chainId = choice === "mainnet" ? mainnet.id : calibration.id;
  return `fifolders:pending-datasets:${chainId}:${root.toLowerCase()}`;
}

function loadPending(choice: ChainChoice, root: Address): DatasetRecord[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(pendingKey(choice, root)) || "[]") as DatasetRecord[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function savePending(choice: ChainChoice, root: Address, record: DatasetRecord): void {
  const list = loadPending(choice, root).filter((item) => item.id !== record.id);
  list.push(record);
  localStorage.setItem(pendingKey(choice, root), JSON.stringify(list));
}

async function initWalletConnect(config: ReturnType<typeof walletConnectConfig>): Promise<WalletConnectLike> {
  const { EthereumProvider } = await import("@walletconnect/ethereum-provider");
  return EthereumProvider.init(config) as Promise<WalletConnectLike>;
}

function readMeta(choice: ChainChoice, id: string): { created?: string; size?: string } | null {
  const chainId = choice === "mainnet" ? mainnet.id : calibration.id;
  const raw = localStorage.getItem(`fifolders:dataset-meta:${chainId}:${id}`);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as { created?: string; size?: string };
  } catch {
    return null;
  }
}

const MAX_UINT256 = 2n ** 256n - 1n;
/** synapse-core LOCKUP_PERIOD: 30 days of 30 s epochs. */
const FWSS_LOCKUP_PERIOD = 30n * 2880n;

/** Same rule as synapse-core isFwssMaxApproved, which uploads check via prepare(). */
export function isMaxApproved(approval: unknown): boolean {
  if (Array.isArray(approval)) {
    const [isApproved, rateAllowance, lockupAllowance, , , maxLockupPeriod] = approval as unknown[];
    return isMaxApproved({ isApproved, rateAllowance, lockupAllowance, maxLockupPeriod });
  }
  if (!approval || typeof approval !== "object") return false;
  const a = approval as { isApproved?: unknown; rateAllowance?: unknown; lockupAllowance?: unknown; maxLockupPeriod?: unknown };
  const big = (value: unknown) => (typeof value === "bigint" ? value : typeof value === "number" ? BigInt(Math.trunc(value)) : 0n);
  return Boolean(a.isApproved) && big(a.rateAllowance) === MAX_UINT256 && big(a.lockupAllowance) >= MAX_UINT256 / 2n && big(a.maxLockupPeriod) >= FWSS_LOCKUP_PERIOD;
}

function safeCid(bytes: Uint8Array): string {
  try {
    return bytes.length ? bytesToPieceCid(bytes) : "";
  } catch {
    return "";
  }
}
