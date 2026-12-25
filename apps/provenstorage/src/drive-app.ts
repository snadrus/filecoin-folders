import { saveTrace } from "./save-trace.js";
import { awaitSaveLanding } from "./save-flags.js";
import { SAVE_ROLLED_BACK_EVENT } from "./save-ui.js";
import { withTransientRetry } from "fil-folders";
import { friendlyError } from "./friendly-error.js";
import { onLoadStep } from "./load-steps.js";
import { checkoutPending, clearCheckoutPending } from "./checkout-pending.js";
import { intentionallyLeaving } from "./intentional-nav.js";
import { DEFAULT_VOLUME_LABEL } from "./volume-names.js";
import { PieceUnavailableError } from "./piece-fallback.js";
import { askUploadConflict } from "./upload-conflict.js";
import { SHARED_META_PATH, SHARED_PRIVATE_NOTE, describeShareUrl, dropShare, isHiddenMetaPath, pageLooksShared, parseSharedList, rememberShare, scrubSharedStorage, type SharedLink } from "./shared-with-me.js";
import { dropOffline, listOffline, loadOffline, saveOffline } from "./offline-cache.js";
import { convertOfficeFile } from "./office-convert.js";
import { addShortcut, dropShortcuts, folderPath, shortcutPath, shortcutsIn, type FolderShortcut } from "./shortcuts.js";
import { appendFileEvent, eventsForPath, remapFileEvents, type FileEvent, type FileEventKind } from "./file-activity.js";
import { showVersions } from "./versions-dialog.js";
import { felFileName, templateById, templateBytes } from "./blank.js";
import {
  CarArchiveError,
  CasConflictError,
  NotFoundError,
  contentCid,
  fundingShortfall,
  readCarRoots,
  type HistoryEntry,
  type Stat,
  type Volume,
} from "fil-folders";
import { DEFAULT_STORAGE_COPIES, datasetIdsForRemoval, loadCheckpoint, loadCopyCatalog, rememberConfirmedCopies, recoverReplication, saveCheckpoint } from "./copies.js";
import { DownloadQueue } from "./downloads.js";
import { indexingLabel, localIndexStore, runIndexingCheck } from "./indexing.js";
import { canPreviewName, fileShareLink, folderShareLink } from "./links.js";
import { REGISTRY_NOT_DEPLOYED, registryReady } from "./network.js";
import { qrSvg } from "./qr.js";
import { loadRemovals, versionsEligibleForRemoval, saveRemovals, schedulePieceRemovals, type RemovalAdapters } from "./removal.js";
import { SPONSORED_DATASET_NOTE, SPONSORED_DEPOSIT_NOTE, isSponsored, rememberedCheckoutSession, rpcOf, sponsoredCreditStatus } from "./sponsored.js";
import { chainStepTitle, explorerHref, stepDetail, type ChainReport, type ChainStepView } from "./chain-step.js";
import { INTENTS, cleanOpLabel, intentText, purposeText, onWalletPrompts, sessionIntent, withWalletIntent, type WalletPrompt, walletPrompts } from "./wallet-prompts.js";
import { ACTIVITY_DISMISS_MS, dismissActivity, loadDismissed } from "./activity.js";
import { startActivityWatch, type ResolveOutcome } from "./activity-resolve.js";
import { receiptRpcUrls, waitForReceipt } from "./receipt.js";
import { defaultFelTitle, felTarget, rememberFelTarget, remapFelTargets } from "./fel-names.js";
import { adoptItems, directoryFile, loosePieces, rememberPiece, sniffMime, type LoosePiece } from "./loose.js";
import { readPieceDetails, type PieceDetail } from "./drive-pieces.js";
import {
  TRASH_PATH,
  applySelection,
  appLink,
  baseName,
  breadcrumbs,
  copyName,
  defaultSortDir,
  folderColorHex,
  felKind,
  type FelKind,
  guessMime,
  isTrashPath,
  joinPath,
  matchesDateRange,
  matchesLocation,
  matchesModified,
  matchesQuery,
  matchesSize,
  matchesType,
  TYPE_FILTERS,
  type LocationFilter,
  type ModifiedFilter,
  type SizeFilter,
  type TypeFilter,
  folderBranches,
  formatBytes,
  parentPath,
  statusCount,
  sortStats,
  splitStem,
  sumSizes,
  uniqueName,
  type NavId,
  type SortKey,
  type ViewMode,
} from "./model.js";
import { isSessionPermissionError, type SessionGate, type WalletPanel } from "./onboarding-logic.js";
import { SponsorRateLimitError, namespacedStorageKey, readNamespacedStorage, writeNamespacedStorage } from "@provenstorage/sponsored-client";
import { dropFelPlaceholders, dropOp, foldPendingCommits, isBlankFelContent, loadDoneOps, loadOps, newOp, OPS_CHANNEL, OPS_KEY, opsStorageKey, patchOp, upsertOp, type TrefoldersOp, type OpKind } from "./ops.js";
import {
  datasetBlurb,
  depositBlurb,
  describeRunway,
  fallbackQuote,
  formatUsd,
  fourGiBLine,
  skipLivePricing,
  type CostQuote,
} from "./pricing.js";
import { volumeStorageName, type CasObserver, type ChainChoice } from "./session.js";
import {
  autoSaveUploads,
  bytesToB64,
  forkVolume,
  loadStaged,
  replayStaged,
  restoreLabel,
  saveLabel,
  saveStaged,
  STAGED_TOO_BIG,
  type StagedOp,
} from "./staged.js";
import { loadSavedView, queueMemorySnapshot, saveView } from "./volume-persist.js";
import { COPIES_KEY, copyTarget, dropCopy, loadCopies } from "./participant-copies.js";
import { sharePageUrl } from "./share/share-page.js";
import { privateFolderShareMaker, privateShareMaker } from "./private/share-hook.js";
import { rememberSelf, renderApp, setDatasetVisibilityChoice, type ActivityRow, type DialogState, type PreviewState, type UploadRow, type ViewModel } from "./view.js";
import { buildPreview, htmlRenderUrl, revokePreview as revokePreviewUrls } from "./preview/build.js";
import { lineDiff, looksBinary } from "./preview/diff.js";
import { CONTENT_READ_LIMIT, CONTENT_READ_MAX, contentSnippet, searchableFile } from "./content-search.js";
import { filesFromDrop } from "./drop-files.js";
import { saveBytes } from "./preview/download.js";
import { zipStore } from "./zip-store.js";
import { DEFAULT_CONTROLLER_EXPIRY_ID, downloadControllerBundle, expirySecondsFor, type LimitedControllerBundle } from "./limited-controller.js";
import { PreviewEnhancer } from "./preview/enhance.js";
import { decodeFelSave, isPdfPath, pdfAppLink } from "./pdf-save.js";

export interface DriveAppOptions {
  volume: Volume | null;
  owner: string;
  chain: ChainChoice;
  encrypted: boolean;
  volumeName: string;
  cas: CasObserver;
  felarumiUrl: string;
  felanumioUrl: string;
  feladeckUrl?: string;
  provenboardUrl?: string;
  provensignUrl?: string;
  encryptPref?: boolean;
  panel?: WalletPanel | null;
  /** `create`: "Create a new storage folder" — passkey, then straight to Checkout. */
  onConnect?: (input: { chain: ChainChoice; volumeName: string; encrypt: boolean; create?: boolean }) => Promise<void>;
  onSetupAction?: (action: string, value?: string) => Promise<void>;
  /** Export LimitedController: authorizes a fresh key and returns the bundle to download. */
  onExportController?: (input: { expirySeconds: number; includeOwner: boolean }) => Promise<LimitedControllerBundle>;
  onDisconnect?: () => void;
  /** Dataset the attached volume was opened against (uploads go here). */
  datasetId?: string;
  /** Generation token; attach is ignored when it does not match the current openGeneration. */
  openGeneration?: number;
  /** Read-only funding quote for the real piece size and copy count. A shortfall skips the upload. */
  quoteUpload?: (input: { pieceBytes: number; copies: number }) => Promise<{ ready: boolean; depositNeeded?: bigint; needsApproval?: boolean }>;
  /** IPFS indexer probe. A miss does not fail the file. */
  indexProbe?: (cid: string) => Promise<boolean>;
  removalAdapters?: RemovalAdapters;
}

export interface ControllerExportState {
  expiry: string;
  includeOwner: boolean;
  busy: boolean;
  error: string;
}

interface DialogModel {
  mode: "new-folder" | "rename" | "move" | "new-felarumi" | "new-felanumio" | "adopt" | "empty-trash" | "shortcut";
  note?: string;
  title: string;
  submit: string;
  value: string;
  path?: string;
  paths?: string[];
  dest?: string;
  folders?: { path: string; label: string }[];
}

type PreviewModel = PreviewState;

interface ContextModel {
  x: number;
  y: number;
  paths: string[];
  target: string;
  title?: string;
  items?: { action?: string; href?: string; icon: string; label: string; cid?: string; path?: string }[];
}

/** Snackbar lifetimes (plain / with an action button). */
export const TOAST_MS = 8_000;
export const TOAST_ACTION_MS = 10_000;

/** After this long without the folders, show "taking longer than usual" with Retry. */
/** Opening a file gives up after this long and says "unavailable right now" with Retry. */
const OPEN_TIMEOUT_MS = 45_000;
const LOAD_SLOW_MS =
  import.meta.env.VITE_E2E === "1" && typeof location !== "undefined" && new URLSearchParams(location.search).get("loadslow")
    ? Number(new URLSearchParams(location.search).get("loadslow"))
    : 30_000;

export class DriveApp {
  volume: Volume | null;
  owner: string;
  chain: ChainChoice;
  encrypted: boolean;
  volumeName: string;
  cas: CasObserver;
  felarumiUrl: string;
  felanumioUrl: string;
  feladeckUrl: string;
  provenboardUrl: string;
  provensignUrl: string;
  encryptPref: boolean;
  onConnect?: DriveAppOptions["onConnect"];
  onSetupAction?: DriveAppOptions["onSetupAction"];
  onExportController?: DriveAppOptions["onExportController"];
  /** Export LimitedController confirm dialog; the key itself never lives here (only in the in-flight promise). */
  controllerExport: ControllerExportState | null = null;
  onDisconnect?: DriveAppOptions["onDisconnect"];
  /** Read on-chain session-key expirations before a session-key action. */
  onEnsureSession?: () => Promise<SessionGate>;
  /** Public read is open and a save is wanted: authorize the session key now (lazy, first save only). */
  onNeedSession?: () => Promise<void>;
  /** Wallet session setup for a waiting save is running (signature or confirmation). */
  sessionPending = false;
  /** Leave the writable session: later saves stage and ask for a session key again. */
  demoteToReadOnly(): void {
    if (!this.volume) return;
    this.readOnly = true;
    this.render();
  }
  /** Lazy session setup failed or was refused: say so, keep edits staged, offer Save again. */
  sessionSetupFailed(message: string): void {
    this.sessionPending = false;
    this.#afterUpgrade = [];
    for (const row of this.uploads) if (row.status === "waiting") row.status = "error";
    this.toast(`${message} Your changes are kept — press Save to try again.`);
    this.render();
  }
  private requestSession(): void {
    if (this.sessionPending || !this.onNeedSession) return;
    this.sessionPending = true;
    this.render();
    void this.onNeedSession().finally(() => {
      this.sessionPending = false;
      // Belt and braces: if the writable volume is in and a save is still wanted, run it now.
      void this.enqueue(async () => {
        // Consume any ProvenPen/ProvenGrid fel-save that arrived while the volume was read-only.
        await this.reconcileOps();
        if (this.readOnly || !this.#saveWanted || !this.staged.length) return;
        this.#saveWanted = false;
        await this.saveStaged();
      });
      if (this.root) this.render();
    });
  }
  /** `loginAndFund` on the stored key, then rebind live clients. Not queued. */
  onRenewSession?: () => Promise<void>;
  sessionPrompt: Exclude<SessionGate, "ok"> | null = null;
  /** Wallet is connected to a different Filecoin network than this drive. */
  chainMismatch = false;
  wallets: { rdns: string; name: string }[] = [];
  walletRdns = "";
  panel: WalletPanel | null = null;
  setupError = "";
  privateFallbackNotice = "";
  preferFullWallet = false;

  nav: NavId = "drive";
  cwd = "/";
  view: ViewMode = "list";
  sortKey: SortKey = "name";
  /** Path to the time it was last opened in this browser. New key `fifolders:opened`. */
  #opened = new Map<string, number>();
  sortDir: 1 | -1 = 1;
  /** Drive's "Folders on top". Off lets a folder sort in with the files. */
  foldersFirst = true;
  query = "";
  /** Path to the snippet that matched the current search inside the file. */
  #contentHits = new Map<string, string>();
  #contentToken = 0;
  typeFilter: TypeFilter = "";
  locationFilter: LocationFilter = "";
  modifiedFilter: ModifiedFilter = "";
  nameFilter = "";
  contentQuery = "";
  sizeFilter: SizeFilter = "";
  modifiedFrom = "";
  modifiedTo = "";
  advancedOpen = false;
  entries: Stat[] = [];
  selected: string[] = [];
  anchor: string | null = null;
  stars = new Set<string>();
  origins: Record<string, string> = {};
  fileEvents: FileEvent[] = [];
  sharedLinks: SharedLink[] = [];
  sharedNote = "";
  sharedSettled = false;
  #sharedWrite: Promise<void> = Promise.resolve();
  folderShortcuts: FolderShortcut[] = [];
  storageUsed = 0;
  busy = false;
  newMenu = false;
  fileMenu = false;
  share: { name: string; url: string; note: string } | null = null;
  shortcutsOpen = false;
  #chord = "";
  #chordAt = 0;
  #gTimer = 0;
  #pressTimer = 0;
  #suppressClick = false;
  /** A second click on a selected name starts rename, after a double-click would have opened it. */
  #renameTimer = 0;
  /** Letters typed in a short burst jump to a file whose name starts with them. */
  #typed = "";
  #typedAt = 0;
  #band: { x: number; y: number; pointerId: number; dragged: boolean } | null = null;
  accountMenu = false;
  toolsMenu = false;
  /** Remembered open/closed choice for Transaction log > On-chain details (re-renders rebuild the DOM). */
  chainDetailsOpen: boolean | undefined = undefined;
  drawerOpen = false;
  context: ContextModel | null = null;
  dialog: DialogModel | null = null;
  details: {
    stat: Stat;
    history: HistoryEntry[];
    version: bigint;
    pieceCid: string;
    shareUrl?: string;
    directUrl?: string;
    qr?: string;
    copies: number;
    providers: string[];
    indexing?: string;
    previewable: boolean;
    events?: FileEvent[];
    /** Direct children, for a folder. Files leave this unset. */
    contains?: string;
    /** Last time this browser opened the item, if it has. */
    openedAt?: number;
    description?: string;
  } | null = null;
  preview: PreviewModel | null = null;
  uploads: UploadRow[] = [];
  uploadsOpen: boolean | null = null;
  offline = false;
  offlineOnly = false;
  offlinePaths = new Set<string>();
  toasts: { id: string; text: string; action?: string; actionLabel?: string }[] = [];
  /** Addresses already told which dataset was auto-picked this page load. */
  #autoPickToasted = new Set<string>();
  /** Switch the open drive to another dataset (reload tree from chain). */
  onSwitchDataset: ((id: string) => Promise<void>) | null = null;
  connectError = "";
  mainnetBlocked = false;
  dropPath: string | null = null;
  /** Directories from the last full walk, used to draw the sidebar folder tree. */
  folderSnapshot: { path: string; name: string; type: string }[] = [];
  #treeOpen = new Set<string>();
  #treePlace = "";
  /** Storage sort for this visit. Largest first until the sort menu changes it. My Folders keeps its own sort. */
  #storageSort: { key: SortKey; dir: 1 | -1 } | null = null;
  dragging = false;
  costsOpen = false;
  chainSteps: ChainStepView[] = [];
  recentDone: ActivityRow[] = [];
  looseRows: LoosePiece[] = [];
  quote: CostQuote = fallbackQuote();
  staged: StagedOp[] = [];
  restoreNote = "";
  autoSaveUploads = true;
  convertOffice = false;
  quoteUpload?: DriveAppOptions["quoteUpload"];
  indexProbe?: DriveAppOptions["indexProbe"];
  removalAdapters?: RemovalAdapters;
  readonly downloads = new DownloadQueue();

  root: HTMLElement | null = null;
  #tail: Promise<void> = Promise.resolve();
  #toastSeq = 0;
  #opSeq = 0;
  #opsAdopted = false;
  #opsListening = false;
  #draft: Volume | null = null;
  #draftReady = false;
  #restoredFromDisk = false;
  #baseline: { origins: Record<string, string>; stars: string[] } | null = null;
  #renewing = false;
  #renewWaiters: Array<() => void> = [];

  /** Latest load step ("Finding your folders…") and when the current load started (for the slow-load Retry). */
  loadStep = "";
  /** Status line on the landing card while a sign-in or create is in flight ("Taking you to checkout…"). */
  connectStatus = "";
  /** Post-Checkout settling card, shown while the new account becomes usable. */
  settling = false;
  #loadSince = 0;
  #loadSlowShown = false;

  constructor(options: DriveAppOptions) {
    if (typeof window !== "undefined") {
      window.addEventListener(SAVE_ROLLED_BACK_EVENT, (event) => {
        const error = (event as CustomEvent<{ error?: string }>).detail?.error ?? "the chain write failed";
        this.toast(`A save could not be completed and was rolled back (${error}). Your last change is not saved — try again.`);
        void this.refresh();
      });
    }
    onLoadStep((text) => {
      this.loadStep = text;
      if (this.isLoading() || (this.settling && !this.volume)) this.render();
    });
    setInterval(() => {
      this.adoptConfirmedOps();
      const slow = this.isLoading() && this.#loadSince > 0 && Date.now() - this.#loadSince > LOAD_SLOW_MS;
      if (slow !== this.#loadSlowShown) {
        this.#loadSlowShown = slow;
        this.render();
      }
    }, 2_000);
    this.volume = options.volume;
    this.owner = options.owner;
    rememberSelf(this.owner);
    this.chain = options.chain;
    // Back from the Checkout that created this folder: show settling status while the account becomes usable.
    if (typeof location !== "undefined" && checkoutPending(options.chain)) {
      if (/[?&]checkout=success\b/.test(location.search)) this.settling = true;
      else if (/[?&]checkout=cancel\b/.test(location.search)) clearCheckoutPending(options.chain);
    }
    this.encrypted = options.encrypted;
    this.volumeName = options.volumeName;
    this.cas = options.cas;
    this.felarumiUrl = options.felarumiUrl;
    this.felanumioUrl = options.felanumioUrl;
    this.feladeckUrl = options.feladeckUrl || "./provendeck/";
    this.provenboardUrl = options.provenboardUrl || "./provenboard/";
    this.provensignUrl = options.provensignUrl || "./provensign/";
    this.encryptPref = options.encryptPref ?? false;
    this.onConnect = options.onConnect;
    this.onSetupAction = options.onSetupAction;
    this.onExportController = options.onExportController;
    this.onDisconnect = options.onDisconnect;
    this.quoteUpload = options.quoteUpload;
    this.indexProbe = options.indexProbe;
    this.removalAdapters = options.removalAdapters;
    this.panel = options.panel ?? null;
    this.view = (readNamespacedStorage("fifolders:view") ?? localStorage.getItem("fifolders:view")) === "grid" ? "grid" : "list";
    const savedSort = readNamespacedStorage("fifolders:sort") ?? "";
    const [savedKey, savedDir] = savedSort.split(":");
    if (savedKey === "name" || savedKey === "mtime" || savedKey === "size" || savedKey === "owner" || savedKey === "opened") {
      this.sortKey = savedKey;
      this.sortDir = savedDir === "-1" ? -1 : 1;
    }
    this.foldersFirst = readNamespacedStorage("fifolders:folders-top") !== "0";
    this.autoSaveUploads = autoSaveUploads();
    this.convertOffice = readNamespacedStorage("fifolders:convert-office") === "1";
    this.mainnetBlocked = options.chain === "mainnet" && !registryReady("mainnet");
    this.downloads.onChange = () => this.render();
    this.downloads.setScope(options.volume ? `${options.owner}:${options.volumeName}` : undefined);
    if (options.volume) {
      this.loadPrefs();
      this.#restoredFromDisk = loadStaged(this.owner, this.volumeName).ops.length > 0;
    }
    if (!skipLivePricing()) void this.loadQuote();
  }

  get settled(): Promise<void> {
    // Saves hand their landing off the queue once the queue task ends, so wait until neither has anything left.
    const drain = async (): Promise<void> => {
      for (;;) {
        const tail = this.#tail;
        await Promise.all([tail, this.#reads, ...this.#landings]);
        if (tail === this.#tail && !this.#landings.size) return;
      }
    };
    return drain();
  }
  /** Saves whose registry commit is still landing. They no longer hold the write queue (t271u); `settled` waits for them. */
  #landings = new Set<Promise<void>>();
  /** Staged ops a save already sent to the provider; a second save skips them while the first confirms. */
  #savingOps = new Set<StagedOp>();
  /** Reads that skip the write queue (Details, Download, Manage versions); `settled` waits for them too. */
  #reads: Promise<void> = Promise.resolve();
  private runRead(task: () => Promise<void>): void {
    const run = task().catch((error: unknown) => this.toast(error instanceof Error ? error.message : String(error)));
    this.#reads = Promise.all([this.#reads, run]).then(() => undefined);
  }

  /** Drive is showing a public, signature-free read while wallet setup runs. */
  readOnly = false;
  /** Tree load state: never show an empty drive while the load is running or after it failed. */
  loadState: "idle" | "loading" | "ok" | "error" = "idle";
  loadError = "";
  /** Re-runs the public chain read when no volume is open yet. */
  onRetryLoad: (() => Promise<void>) | null = null;

  private isLoading(): boolean {
    const loading = (!this.volume && !!this.panel && this.loadState === "idle") || this.loadState === "loading";
    if (loading && !this.#loadSince) this.#loadSince = Date.now();
    if (!loading) this.#loadSince = 0;
    return loading;
  }

  /** Public tree read failed before any volume opened: show an error with Retry, never an empty drive. */
  notePublicReadError(message: string): void {
    if (this.volume) return;
    this.loadState = "error";
    this.loadError = message;
    this.render();
  }

  /**
   * A lapsed save session must not leave "Finding your folders…" spinning.
   * Show the reconnect row (one signature) and an error with Retry.
   */
  promptExpiredSession(message = "Wallet session ended — reconnect from the Transaction log (1 signature)."): void {
    if (!this.sessionPrompt) this.txlogOpen = true;
    this.sessionPrompt = "expired";
    this.loadStep = "";
    this.loadState = "error";
    if (!this.volume) this.loadError = message;
    if (this.root) this.render();
  }
  #saveWanted = false;
  /** Writes that waited for the lazy session key (e.g. Add to drive); run once the writable volume is in. */
  #afterUpgrade: (() => Promise<void>)[] = [];

  /** Show the drive from a public read; edits stage locally until {@link attach} brings the writable volume. */
  attachReadOnly(options: DriveAppOptions): void {
    if (this.volume && !this.readOnly) return;
    this.attach(options);
    this.readOnly = true;
    this.render();
    // Read now, not behind the queue: a pending wallet prompt (session key) holds the queue and
    // would leave the drive looking empty until the user answered it.
    void this.refresh();
  }

  /** Re-read the owner's identity from chain (cached); the account menu repaints when it changes. */
  private refreshIdentity(): void {
    const owner = this.owner;
    if (!/^0x[0-9a-fA-F]{40}$/.test(owner) || import.meta.env.VITE_E2E === "1" || import.meta.env.MODE === "test") return;
    void import("./person.js")
      .then(({ resolvePerson }) => resolvePerson(owner, this.chain))
      .then(() => this.render())
      .catch(() => undefined);
  }

  attach(options: DriveAppOptions): void {
    if (options.openGeneration != null && options.openGeneration !== this.openGeneration) return;
    if (
      this.readOnly &&
      options.volume &&
      this.volume &&
      options.owner.toLowerCase() === this.owner.toLowerCase() &&
      options.volumeName === this.volumeName
    ) {
      this.upgrade(options);
      return;
    }
    this.readOnly = false;
    this.volume = options.volume;
    this.openDatasetId = options.datasetId ?? options.panel?.selectedDatasetId ?? this.openDatasetId;
    this.owner = options.owner;
    rememberSelf(this.owner);
    this.chain = options.chain;
    this.encrypted = options.encrypted;
    this.volumeName = options.volumeName;
    this.cas = options.cas;
    this.mainnetBlocked = options.chain === "mainnet" && !registryReady("mainnet");
    this.quoteUpload = options.quoteUpload ?? this.quoteUpload;
    this.indexProbe = options.indexProbe ?? this.indexProbe;
    this.removalAdapters = options.removalAdapters ?? this.removalAdapters;
    this.downloads.setScope(`${options.owner}:${options.volumeName}`);
    this.connectError = "";
    this.setupError = "";
    if (options.panel) this.panel = options.panel;
    if (options.onConnect) this.onConnect = options.onConnect;
    this.settling = false;
    clearCheckoutPending(this.chain);
    this.adoptConfirmedOps();
    this.refreshIdentity();
    if (options.onSetupAction) this.onSetupAction = options.onSetupAction;
    if (options.onDisconnect) this.onDisconnect = options.onDisconnect;
    this.costsOpen = false;
    this.#draft = null;
    this.#draftReady = false;
    this.staged = [];
    this.#baseline = null;
    this.restoreNote = "";
    this.loadState = "idle";
    this.loadError = "";
    this.loadPrefs();
    this.#restoredFromDisk = loadStaged(this.owner, this.volumeName).ops.length > 0;
    if (this.root) void this.queueRefresh();
    if (options.volume) void this.recoverPendingUpload();
  }

  setConnectStatus(text: string): void {
    this.connectStatus = text;
    if (this.root) this.render();
  }

  /** Swap the public read for the writable volume, keep staged edits, then run any save that waited. */
  private upgrade(options: DriveAppOptions): void {
    if (options.openGeneration != null && options.openGeneration !== this.openGeneration) return;
    this.volume = options.volume;
    this.openDatasetId = options.datasetId ?? options.panel?.selectedDatasetId ?? this.openDatasetId;
    this.cas = options.cas;
    this.chain = options.chain;
    this.encrypted = options.encrypted;
    this.readOnly = false;
    if (options.panel) this.panel = options.panel;
    if (options.onConnect) this.onConnect = options.onConnect;
    if (options.onSetupAction) this.onSetupAction = options.onSetupAction;
    if (options.onDisconnect) this.onDisconnect = options.onDisconnect;
    this.quoteUpload = options.quoteUpload ?? this.quoteUpload;
    this.render();
    void this.enqueue(async () => {
      await this.rebuildDraft();
      if (this.#saveWanted && this.staged.length) {
        this.#saveWanted = false;
        await this.saveStaged();
      } else await this.refresh();
      for (const task of this.#afterUpgrade.splice(0)) await task();
    });
    if (options.volume) void this.recoverPendingUpload();
  }

  /** First-time browser (no drive ever opened or created here): the landing page shows only Create. */
  knownVisitor = true;

  setKnownVisitor(known: boolean): void {
    this.knownVisitor = known;
  }

  setWallets(wallets: { rdns: string; name: string }[]): void {
    this.wallets = wallets;
    if (!this.walletRdns && wallets[0]) this.walletRdns = wallets[0].rdns;
    if (this.root && !this.volume) this.render();
  }

  /** Keep the clicked dataset through any re-render while the snapshot reloads (polls used to reset it). */
  private pickDataset(id: string): void {
    this.pickedDataset = id;
    this.onPickDataset?.(id);
    if (this.panel) this.panel = { ...this.panel, selectedDatasetId: id };
    if (this.root) this.render();
  }

  /** Last dataset the user clicked; wins over a snapshot that was read before the click. */
  pickedDataset = "";
  /** Dataset the currently attached volume's storage context is bound to. */
  openDatasetId = "";
  /** Bumped on resetForDataset so a slower, earlier open cannot attach over a switch. */
  openGeneration = 0;
  /** Saves the pick as the preferred dataset right away, not after queued wallet work. */
  onPickDataset?: (id: string) => void;

  /** Uncaught error from anywhere: log the stack, show a dismissible toast, keep the UI usable. */
  reportBackgroundError(error: unknown): void {
    console.error("ProvenStorage background error", error);
    const message = error instanceof Error ? error.message : typeof error === "string" ? error : "";
    if (!message) return;
    const where = error instanceof Error ? (error.stack?.split("\n").find((line) => line.includes(location.origin)) ?? "").trim() : "";
    this.toast(where ? `${message} (${where.replace(location.origin, "")})` : message);
    if (this.root) this.render();
  }

  /** Boot or uncaught failure: keep the UI on screen and say what went wrong. */
  showBootError(message: string): void {
    if (this.volume) this.toast(message);
    else if (this.panel) this.setupError = message;
    else this.connectError = message;
    if (this.root) this.render();
  }

  showPanel(panel: WalletPanel, error = ""): void {
    const picked = this.pickedDataset;
    if (picked && picked !== panel.selectedDatasetId && panel.datasets.some((dataset) => dataset.id === picked)) {
      panel = { ...panel, selectedDatasetId: picked };
    }
    this.panel = panel;
    this.owner = panel.address;
    rememberSelf(this.owner);
    const autoKey = `${panel.address.toLowerCase()}:${panel.selectedDatasetId}`;
    if (panel.autoPicked && panel.datasets.length > 1 && panel.selectedDatasetId && !this.pickedDataset && !this.#autoPickToasted.has(autoKey)) {
      this.#autoPickToasted.add(autoKey);
      this.toastAction(
        `Using your latest dataset (#${panel.selectedDatasetId}). You can switch datasets from the wallet menu.`,
        "open-datasets",
        "Change",
      );
    }
    this.setupError = error;
    this.connectError = "";
    this.adoptConfirmedOps();
    this.render();
    void this.readSessionPrompt().then(() => {
      if (this.root) this.render();
    });
  }

  /** Swap the open volume after a live session renewal. Mock storage stays put. */
  replaceVolume(volume: Volume, cas: CasObserver): void {
    this.volume = volume;
    this.cas = cas;
  }

  detachToConnect(): void {
    this.pickedDataset = "";
    this.openDatasetId = "";
    this.openGeneration += 1;
    this.volume = null;
    this.panel = null;
    this.owner = "";
    this.settling = false;
    this.connectStatus = "";
    this.setupError = "";
    this.connectError = "";
    this.privateFallbackNotice = "";
    this.entries = [];
    this.selected = [];
    this.accountMenu = false;
      this.toolsMenu = false;
    this.render();
  }

  mount(root: HTMLElement): void {
    this.root = root;
    // Drive-style "You're offline" notice.
    const win = root.ownerDocument.defaultView;
    const syncOnline = () => {
      const offline = win?.navigator.onLine === false;
      if (offline === this.offline) return;
      this.offline = offline;
      if (this.root === root) this.render();
    };
    win?.addEventListener("online", syncOnline);
    win?.addEventListener("offline", syncOnline);
    this.offline = win?.navigator.onLine === false;
    void listOffline()
      .then((files) => {
        if (this.root !== root) return;
        this.offlinePaths = new Set(files.map((file) => file.path));
        this.render();
      })
      .catch(() => undefined);
    root.addEventListener("click", (event) => this.onClick(event));
    root.addEventListener("dblclick", (event) => this.onDblClick(event));
    root.addEventListener("contextmenu", (event) => this.onContextMenu(event));
    root.addEventListener("paste", (event) => this.onPaste(event));
    root.addEventListener("change", (event) => this.onChange(event));
    // Remember the user's On-chain details open/closed choice: periodic re-renders rebuild the DOM.
    // (Summary clicks, not the "toggle" event, so a render's own default state is never recorded as a choice.)
    root.addEventListener("click", (event) => {
      const details = (event.target as HTMLElement | null)?.closest?.("summary")?.closest("details.txlog-details");
      if (details instanceof HTMLDetailsElement) this.chainDetailsOpen = !details.open;
    });
    root.addEventListener("input", (event) => this.onInput(event));
    // Document-level: after a click on a row focus sits on <body>, outside the root.
    root.ownerDocument.addEventListener("keydown", (event) => { if (this.root === root) this.onKey(event); });
    // Tabbing into the file list selects the focused row (Drive does the same), then ↑/↓/Enter/F2 work from there.
    // Only keyboard focus selects: a mouse press focuses the row too, and the click handler owns Shift/Ctrl-click.
    let pointer = false;
    let refocusing = false;
    // Touch focuses the row after pointerup (not during pointerdown), so keep the flag up long enough to cover the tap.
    root.addEventListener("pointerdown", (event) => {
      pointer = true;
      setTimeout(() => { pointer = false; }, event.pointerType === "touch" ? 1000 : 0);
      this.lastPointer = { type: event.pointerType, x: event.clientX, y: event.clientY };
      this.armLongPress(event);
      this.armBand(event);
    }, true);
    root.addEventListener("pointerup", (event) => {
      this.clearLongPress();
      this.finishBand(event);
    }, true);
    root.addEventListener("pointercancel", (event) => {
      this.clearLongPress();
      this.finishBand(event);
    }, true);
    root.addEventListener("pointermove", (event) => {
      if (this.#pressTimer) {
        const dx = event.clientX - this.lastPointer.x;
        const dy = event.clientY - this.lastPointer.y;
        if (dx * dx + dy * dy > 144) this.clearLongPress();
      }
      this.moveBand(event);
    }, true);
    root.addEventListener("focusin", (event) => {
      if (pointer || refocusing) return;
      const row = (event.target as HTMLElement | null)?.closest<HTMLElement>("[data-testid=entry]");
      if (!row || this.root !== root) return;
      const path = decodeURIComponent(row.dataset.path || "");
      if (!path || this.selected.includes(path)) return;
      this.selected = [path];
      refocusing = true;
      try {
        this.render();
        root.querySelector<HTMLElement>(`[data-testid=entry][data-path="${encodeURIComponent(path)}"]`)?.focus({ preventScroll: true });
      } finally {
        refocusing = false;
      }
    });
    root.addEventListener("mousedown", (event) => {
      if (event.button === 1 && (event.target as HTMLElement | null)?.closest("[data-testid=entry]")) event.preventDefault();
    });
    root.addEventListener("auxclick", (event) => {
      if (event.button !== 1 || this.root !== root) return;
      const entry = (event.target as HTMLElement | null)?.closest<HTMLElement>("[data-testid=entry]");
      if (!entry?.dataset.path) return;
      event.preventDefault();
      void this.openInNewTab(decodeURIComponent(entry.dataset.path));
    });
    root.addEventListener("dragstart", (event) => this.onDragStart(event));
    root.addEventListener("dragend", () => this.clearDragCount());
    root.addEventListener("dragover", (event) => this.onDragOver(event));
    root.addEventListener("dragleave", (event) => this.onDragLeave(event));
    root.addEventListener("drop", (event) => this.onDrop(event));
    root.addEventListener("submit", (event) => {
      event.preventDefault();
      const form = event.target as HTMLFormElement | null;
      if (form?.dataset.testid === "shared-add") {
        const input = form.querySelector<HTMLInputElement>("[data-testid=shared-input]");
        const added = this.rememberShared(input?.value ?? "");
        if (input) input.value = "";
        if (!added) this.toast("Paste a full share link.");
        this.render();
        return;
      }
      if (form?.dataset.testid === "advanced-form") {
        this.applyAdvanced(form);
        return;
      }
      if (form && (this.dialog?.mode === "new-felarumi" || this.dialog?.mode === "new-felanumio")) {
        const name = form.querySelector<HTMLInputElement>("[data-testid=dialog-input]")?.value ?? this.dialog.value;
        const kind: FelKind = this.dialog.mode === "new-felarumi" ? "felarumi" : "felanumio";
        this.openNewFel(kind, name);
        return;
      }
      if (form?.matches("[data-testid=connect]")) {
        // One wallet request per Connect: repeat clicks while it is open (or after it succeeded) must not stack prompts.
        if (this.#connecting) return;
        this.#connecting = true;
        void this.enqueue(() => this.onSubmit(event)).finally(() => {
          this.#connecting = false;
        });
        return;
      }
      // Close New folder immediately on Create: a busy write queue or a slow refresh used
      // to leave the dialog up, and a later click no-op'd because this.dialog was already null.
      if (form && this.dialog?.mode === "new-folder") {
        const name = form.querySelector<HTMLInputElement>("[data-testid=dialog-input]")?.value ?? this.dialog.value;
        this.revealNewFolder(name);
        return;
      }
      void this.enqueue(() => this.onSubmit(event));
    });
    this.listenForOps();
    this.startActivityWatch();
    onWalletPrompts((prompts) => {
      this.logWalletPrompts(prompts);
      if (this.root) this.render();
    });
    void this.queueRefresh();
  }

  async uploadFiles(files: File[], destDir?: string): Promise<void> {
    const list = [...files];
    await this.enqueue(() => this.uploadList(list, destDir ?? this.destDir()));
  }

  #connecting = false;

  /** Selection lives only on rows (data-selected, aria-selected, roving tabindex); same output as render() for them. */
  private patchSelection(): void {
    if (!this.root) return;
    const rows = [...this.root.querySelectorAll<HTMLElement>("[data-testid=entry]")];
    const last = this.selected.at(-1);
    rows.forEach((el, index) => {
      const path = decodeURIComponent(el.dataset.path || "");
      const on = this.selected.includes(path);
      const value = on ? "true" : "false";
      if (el.dataset.selected !== value) el.dataset.selected = value;
      if (el.getAttribute("aria-selected") !== value) el.setAttribute("aria-selected", value);
      const tab = (this.selected.length ? last === path : index === 0) ? "0" : "-1";
      if (el.getAttribute("tabindex") !== tab) el.setAttribute("tabindex", tab);
    });
    this.paintCount();
  }

  /** Selection changes patch the rows in place, so the toolbar count is patched too. */
  private paintCount(): void {
    this.paintSelectAll();
    this.paintViewBytes();
    const tools = this.root?.querySelector(".tools");
    if (!tools) return;
    const existing = tools.querySelector<HTMLElement>("[data-testid=selection-count]");
    const item = tools.querySelector<HTMLElement>("[data-testid=item-count]");
    const n = this.selected.length;
    if (!n) {
      existing?.remove();
      const label = statusCount(this.entries, this.query);
      if (!label) {
        item?.remove();
        return;
      }
      if (item) {
        item.textContent = label;
        return;
      }
      const node = this.root!.ownerDocument.createElement("span");
      node.className = "selection-count";
      node.dataset.testid = "item-count";
      node.setAttribute("role", "status");
      node.setAttribute("aria-live", "polite");
      node.setAttribute("aria-atomic", "true");
      node.textContent = label;
      tools.insertBefore(node, tools.querySelector(".sort-label"));
      return;
    }
    item?.remove();
    const text = n === 1 ? "1 selected" : `${n} selected`;
    if (existing) {
      existing.textContent = text;
      return;
    }
    const node = this.root!.ownerDocument.createElement("span");
    node.className = "selection-count";
    node.dataset.testid = "selection-count";
    node.setAttribute("role", "status");
    node.setAttribute("aria-live", "polite");
    node.setAttribute("aria-atomic", "true");
    node.textContent = text;
    tools.insertBefore(node, tools.querySelector(".sort-label"));
  }

  /** The folder total is hidden while a selection is showing its own size. */
  private paintViewBytes(): void {
    const tools = this.root?.querySelector(".tools");
    if (!tools) return;
    const existing = tools.querySelector<HTMLElement>("[data-testid=view-bytes]");
    if (this.selected.length || this.nav === "loose") {
      existing?.remove();
      return;
    }
    let bytes = 0;
    let files = 0;
    for (const entry of this.entries) {
      if (entry.type === "dir") continue;
      bytes += entry.size;
      files += 1;
    }
    if (!files) {
      existing?.remove();
      return;
    }
    const text = formatBytes(bytes);
    if (existing) {
      existing.textContent = text;
      return;
    }
    const node = this.root!.ownerDocument.createElement("span");
    node.className = "selection-count";
    node.dataset.testid = "view-bytes";
    node.textContent = text;
    const anchor = tools.querySelector("[data-testid=select-all]") ?? tools.querySelector(".sort-label");
    tools.insertBefore(node, anchor);
  }

  private paintSelectAll(): void {
    const box = this.root?.querySelector<HTMLElement>("[data-testid=select-all]");
    if (!box) return;
    const paths = this.entries.map((entry) => entry.path);
    const n = paths.filter((path) => this.selected.includes(path)).length;
    const state = !paths.length || n === 0 ? "false" : n === paths.length ? "true" : "mixed";
    box.setAttribute("aria-checked", state);
    const icon = box.querySelector(".material-symbols-outlined");
    if (icon) icon.textContent = state === "true" ? "check_box" : state === "mixed" ? "indeterminate_check_box" : "check_box_outline_blank";
  }

  #refreshWaiting: Promise<void> | null = null;
  /**
   * Queue a refresh unless one is already waiting its turn: the refresh that starts later reads the latest state anyway.
   * Ops/BroadcastChannel/storage events fired several times a second during a save, each queued a ~1 s refresh, the queue
   * never drained, and the next Save click sat behind ~100 of them (measured live: Save #2 never started in 180 s).
   */
  private queueRefresh(): Promise<void> {
    if (this.#refreshWaiting) return this.#refreshWaiting;
    const waiting = this.enqueue(async () => {
      this.#refreshWaiting = null; // from here a new request must queue behind this run
      await this.refresh();
    });
    this.#refreshWaiting = waiting;
    return waiting;
  }

  #qid = 0;
  private enqueue(task: () => Promise<void>): Promise<void> {
    const qid = ++this.#qid;
    const label = task.toString().replace(/\s+/g, " ").slice(0, 70);
    saveTrace("q.enqueue", `#${qid} ${label}`);
    const traced = async () => {
      saveTrace("q.start", `#${qid}`);
      try {
        await task();
      } finally {
        saveTrace("q.end", `#${qid}`);
      }
    };
    const run = this.#tail.then(traced, traced);
    this.#tail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private loadPrefs(): void {
    const starBase = `fifolders:stars:${this.owner.toLowerCase()}:${this.volumeName}`;
    const originBase = `fifolders:trash-origins:${this.owner.toLowerCase()}:${this.volumeName}`;
    readNamespacedStorage(starBase);
    readNamespacedStorage(originBase);
    this.stars = new Set(readJson<string[]>(this.starKey()) ?? []);
    this.folderColors = readJson<Record<string, string>>(this.colorKey()) ?? {};
    this.origins = readJson<Record<string, string>>(this.originKey()) ?? {};
    this.fileEvents = readJson<FileEvent[]>(this.activityKey()) ?? [];
    this.folderShortcuts = readJson<FolderShortcut[]>(this.shortcutKey()) ?? [];
    this.scrubSharedStorage();
    this.sharedLinks = [];
    this.sharedNote = this.encrypted ? "" : SHARED_PRIVATE_NOTE;
    this.sharedSettled = false;
    void this.hydrateShared();
    if (this.owner) {
      const saved = loadSavedView(this.owner, this.volumeName);
      if (saved) {
        if (saved.nav === "drive" || saved.nav === "recent" || saved.nav === "starred" || saved.nav === "shared" || saved.nav === "trash" || saved.nav === "loose" || saved.nav === "storage") {
          this.nav = saved.nav;
        }
        if (saved.cwd) this.cwd = saved.cwd;
      }
    }
    this.applyLocationHash();
  }

  /** A new tab opened on a folder uses the URL hash, not a new path. */
  private applyLocationHash(): void {
    if (typeof location === "undefined" || location.hash.length < 2) return;
    let hashed = "";
    try {
      hashed = decodeURIComponent(location.hash.slice(1));
    } catch {
      return;
    }
    if (!hashed.startsWith("/")) return;
    this.nav = "drive";
    this.cwd = hashed;
    history.replaceState(null, "", `${location.pathname}${location.search}`);
  }

  private starKey(): string {
    return namespacedStorageKey(`fifolders:stars:${this.owner.toLowerCase()}:${this.volumeName}`);
  }

  private colorKey(): string {
    return namespacedStorageKey(`fifolders:folder-colors:${this.owner.toLowerCase()}:${this.volumeName}`);
  }

  private originKey(): string {
    return namespacedStorageKey(`fifolders:trash-origins:${this.owner.toLowerCase()}:${this.volumeName}`);
  }

  private activityKey(): string {
    return namespacedStorageKey(`fifolders:file-activity:${this.owner.toLowerCase()}:${this.volumeName}`);
  }

  private scrubSharedStorage(): void {
    if (typeof localStorage === "undefined") return;
    scrubSharedStorage(localStorage);
  }

  private shortcutKey(): string {
    return namespacedStorageKey(`fifolders:shortcuts:${this.owner.toLowerCase()}:${this.volumeName}`);
  }

  private writeShortcuts(): void {
    localStorage.setItem(this.shortcutKey(), JSON.stringify(this.folderShortcuts));
  }

  private shortcutTarget(path: string): string {
    return this.folderShortcuts.find((shortcut) => shortcutPath(shortcut) === path)?.target ?? "";
  }

  /** Remember a share link the person opened or pasted. Returns false when the text is not a link. */
  private rememberShared(raw: string): boolean {
    if (!this.applyShared(raw)) return false;
    this.queueSharedWrite();
    return true;
  }

  private applyShared(raw: string, openedAt = Date.now()): boolean {
    if (!describeShareUrl(raw, openedAt)) return false;
    this.sharedLinks = rememberShare(this.sharedLinks, raw, openedAt);
    return true;
  }

  /** Read the private-volume file, then remember the open page. Public volumes stay in memory. */
  private hydrateShared(): Promise<void> {
    const run = this.#sharedWrite.then(() => this.readShared());
    this.#sharedWrite = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private async readShared(): Promise<void> {
    this.scrubSharedStorage();
    let previous = "";
    if (this.encrypted && this.volume) {
      try {
        previous = new TextDecoder().decode(await this.volume.get(SHARED_META_PATH));
        for (const link of [...parseSharedList(previous)].reverse()) this.applyShared(link.url, link.openedAt);
      } catch {
        previous = "";
      }
      this.sharedNote = "";
    } else {
      this.sharedNote = SHARED_PRIVATE_NOTE;
    }
    if (typeof location !== "undefined" && pageLooksShared(location.href)) this.applyShared(location.href);
    const next = JSON.stringify(this.sharedLinks);
    if (this.encrypted && this.volume && next !== previous && (this.sharedLinks.length > 0 || previous)) {
      try {
        await this.persistShared();
      } catch (error) {
        this.toast(errorText(error));
      }
    }
    this.sharedSettled = true;
    this.render();
  }

  private queueSharedWrite(): void {
    this.sharedSettled = false;
    const run = this.#sharedWrite.then(async () => {
      try {
        await this.persistShared();
      } catch (error) {
        this.toast(errorText(error));
      }
    });
    this.#sharedWrite = run.then(
      () => {
        this.sharedSettled = true;
        this.render();
      },
      () => {
        this.sharedSettled = true;
        this.render();
      },
    );
  }

  /**
   * Private (and already-unlocked encrypted) volumes store the list in a hidden file.
   * The volume encrypts it. A public volume has no wallet-derived key without a new
   * signature, so the list stays in memory for this session.
   */
  private async persistShared(): Promise<void> {
    this.scrubSharedStorage();
    if (!this.encrypted || !this.volume) {
      this.sharedNote = SHARED_PRIVATE_NOTE;
      return;
    }
    this.sharedNote = "";
    const bytes = new TextEncoder().encode(JSON.stringify(this.sharedLinks));
    await this.volume.put(SHARED_META_PATH, bytes, { mime: "application/json" });
    if (import.meta.env.VITE_E2E === "1") await queueMemorySnapshot(this.volume, this.owner, this.volumeName);
  }

  private writeStars(): void {
    localStorage.setItem(this.starKey(), JSON.stringify([...this.stars]));
  }

  folderColors: Record<string, string> = {};

  private writeColors(): void {
    const kept: Record<string, string> = {};
    for (const [path, id] of Object.entries(this.folderColors)) {
      if (folderColorHex(id)) kept[path] = id;
    }
    this.folderColors = kept;
    localStorage.setItem(this.colorKey(), JSON.stringify(kept));
  }

  private writeOrigins(): void {
    localStorage.setItem(this.originKey(), JSON.stringify(this.origins));
  }

  private writeFileEvents(): void {
    localStorage.setItem(this.activityKey(), JSON.stringify(this.fileEvents));
  }

  private noteFileEvent(path: string, kind: FileEventKind, detail?: string): void {
    this.fileEvents = appendFileEvent(this.fileEvents, { path, kind, when: Date.now(), ...(detail ? { detail } : {}) });
    this.writeFileEvents();
    if (this.details?.stat.path === path) this.details = { ...this.details, events: eventsForPath(this.fileEvents, path) };
  }

  private destDir(): string {
    if (this.nav === "trash") return this.cwd.startsWith(TRASH_PATH) ? this.cwd : TRASH_PATH;
    if (this.nav === "drive") return this.cwd || "/";
    return "/";
  }

  /** A starter ProvenPen, ProvenGrid, or ProvenDeck file. Presentations land in /ProvenDeck. */
  private async createTemplate(id: string): Promise<void> {
    const spec = templateById(id);
    if (!spec) return;
    this.newMenu = false;
    const dir = spec.kind === "feladeck" ? "/ProvenDeck" : this.destDir();
    const requested = felFileName(spec.title, spec.kind);
    const taken = new Set(this.entries.filter((entry) => parentPath(entry.path) === dir).map((entry) => entry.name));
    const name = uniqueName(requested, taken);
    const path = joinPath(dir, name);
    const bytes = templateBytes(spec);
    const mime = spec.kind === "feladeck" ? "application/vnd.feladeck+json" : "application/json";
    const here = this.cwd || "/";
    if (parentPath(path) === here) {
      this.entries = this.order([...this.entries, { name, path, type: "file", size: bytes.byteLength, mtime: Date.now(), mime }]);
      this.selected = [path];
      this.anchor = path;
    } else if (spec.kind === "feladeck" && here === "/" && !this.entries.some((entry) => entry.path === "/ProvenDeck")) {
      this.entries = this.order([...this.entries, { name: "ProvenDeck", path: "/ProvenDeck", type: "dir", size: 0, mtime: Date.now() }]);
    }
    this.render();
    try {
      const staged: StagedOp[] = [];
      if (spec.kind === "feladeck") staged.push({ op: "mkdir", path: "/ProvenDeck" });
      staged.push({ op: "put", path, bytes: bytesToB64(bytes), mime });
      await this.enqueue(() => this.stage(staged, { autosave: true }));
      this.noteFileEvent(path, "uploaded");
    } catch (error) {
      this.toast(errorText(error));
      this.render();
    }
  }

  /** A local pointer. Opening it opens the existing file or folder. */
  private placeShortcut(target: string, folder: string): void {
    const taken = new Set(shortcutsIn(this.folderShortcuts, folder).map((shortcut) => shortcut.name));
    const name = uniqueName(`${baseName(target)} shortcut`, taken);
    this.folderShortcuts = addShortcut(this.folderShortcuts, { folder, name, target });
    this.writeShortcuts();
    this.dialog = null;
    this.toast(`Shortcut added in ${folder === "/" ? "My Folders" : folder}`);
    if (this.nav === "drive" && (this.cwd || "/") === folder) void this.queueRefresh();
    else this.render();
  }

  viewVolume(): Volume | null {
    return this.#draft ?? this.volume;
  }

  private async refresh(): Promise<void> {
    if (!this.volume) {
      this.entries = [];
      this.folderSnapshot = [];
      if (this.loadState !== "error") this.loadState = this.panel ? "loading" : "idle";
      this.render();
      return;
    }
    if (this.loadState !== "ok") {
      this.loadState = "loading";
      this.render();
    }
    try {
      saveTrace("refresh.reconcile");
      await this.reconcileOps();
      saveTrace("refresh.draft");
      await this.ensureDraft();
      saveTrace("refresh.walk");
      const tree = await this.walk("/");
      saveTrace("refresh.listing");
      this.storageUsed = sumSizes(tree);
      this.folderSnapshot = this.foldersFrom(tree);
      if (this.nav === "loose") {
        this.looseRows = await this.collectLoose(tree);
        this.entries = [];
      } else {
        this.entries = this.onlyOffline(await this.loadListing());
        const visible = new Set(this.entries.map((entry) => entry.path));
        this.selected = this.selected.filter((path) => visible.has(path));
      }
      this.loadState = "ok";
      this.loadError = "";
      this.saveCurrentView();
      if (import.meta.env.VITE_E2E === "1") await queueMemorySnapshot(this.volume, this.owner, this.volumeName);
    } catch (error) {
      if (isSessionPermissionError(error)) {
        if (!this.sessionPrompt) this.txlogOpen = true;
        this.sessionPrompt = "expired";
      } else if (error instanceof NotFoundError && this.cwd !== "/") {
        this.cwd = "/";
        await this.refresh();
        return;
      } else {
        this.toast(errorText(error));
      }
      if (this.loadState !== "ok") {
        this.loadState = "error";
        this.loadError = errorText(error);
      }
    }
    saveTrace("refresh.prompt");
    await this.readSessionPrompt();
    saveTrace("refresh.done");
    this.render();
  }

  private async loadListing(): Promise<Stat[]> {
    const volume = this.viewVolume();
    if (!volume) return [];
    if (this.nav === "shared") return [];
    if (this.nav === "recent") {
      const files = (await this.walk("/")).filter((entry) => entry.type === "file" && !isTrashPath(entry.path));
      files.sort((a, b) => b.mtime - a.mtime || a.name.localeCompare(b.name));
      return this.filterQuery(files).slice(0, 40);
    }
    if (this.nav === "storage") {
      const files = (await this.walk("/")).filter((entry) => entry.type === "file" && !isTrashPath(entry.path));
      if (!this.#openedLoaded) this.loadOpened();
      const sort = this.#storageSort ?? { key: "size" as const, dir: -1 as const };
      return this.filterQuery(sortStats(files, sort.key, sort.dir, false, (path) => this.#opened.get(path) ?? 0));
    }
    if (this.nav === "starred") {
      const items = (await this.walk("/")).filter((entry) => this.stars.has(entry.path) && !isTrashPath(entry.path));
      return this.filterQuery(this.order(items));
    }
    if (this.nav === "trash") {
      const dir = this.cwd.startsWith(TRASH_PATH) ? this.cwd : TRASH_PATH;
      let items: Stat[] = [];
      try {
        items = await volume.ls(dir);
      } catch (error) {
        if (!(error instanceof NotFoundError)) throw error;
      }
      return this.filterQuery(this.order(items));
    }
    if (this.query.trim() || this.hasAdvanced()) {
      const items = (await this.walk("/")).filter((entry) => (this.locationFilter === "trash" ? isTrashPath(entry.path) : !isTrashPath(entry.path)));
      const starred = this.locationFilter === "starred" ? items.filter((entry) => this.stars.has(entry.path)) : items;
      return this.filterQuery(this.order(starred));
    }
    let items: Stat[] = [];
    try {
      items = await volume.ls(this.cwd || "/");
    } catch (error) {
      if (!(error instanceof NotFoundError)) throw error;
      if ((this.cwd || "/") !== "/") throw error;
    }
    if ((this.cwd || "/") === "/") items = items.filter((entry) => entry.name !== ".trash" && !isHiddenMetaPath(entry.path));
    const links = shortcutsIn(this.folderShortcuts, this.cwd || "/").map((shortcut) => ({
      name: shortcut.name,
      path: shortcutPath(shortcut),
      type: "file" as const,
      size: 0,
      mtime: Date.now(),
    }));
    return this.order(this.mergePending([...items, ...links]));
  }

  /** Folders stay above files. Last opened uses the times recorded in this browser. */
  private order(items: readonly Stat[]): Stat[] {
    if (!this.#openedLoaded) this.loadOpened();
    return sortStats(items, this.sortKey, this.sortDir, this.foldersFirst, (path) => this.#opened.get(path) ?? 0);
  }

  private applyAdvanced(form: HTMLFormElement): void {
    const value = (id: string) => form.querySelector<HTMLInputElement | HTMLSelectElement>(`[data-testid=${id}]`)?.value ?? "";
    const type = value("advanced-type");
    this.typeFilter = (TYPE_FILTERS as readonly string[]).includes(type) ? (type as TypeFilter) : "";
    const modified = value("advanced-modified");
    this.modifiedFilter = modified === "today" || modified === "week" || modified === "month" ? modified : "";
    const location = value("advanced-location");
    this.locationFilter = location === "folder" || location === "starred" || location === "trash" ? location : "";
    const size = value("advanced-size");
    this.sizeFilter = size === "small" || size === "medium" || size === "large" ? size : "";
    this.nameFilter = value("advanced-name");
    this.contentQuery = value("advanced-words");
    this.modifiedFrom = value("advanced-from");
    this.modifiedTo = value("advanced-to");
    this.advancedOpen = false;
    this.clearContentSearch();
    void this.queueRefresh().then(() => this.scanContent());
  }

  private hasAdvanced(): boolean {
    return Boolean(this.nameFilter.trim() || this.contentQuery.trim() || this.typeFilter || this.modifiedFilter || this.locationFilter || this.sizeFilter || this.modifiedFrom || this.modifiedTo);
  }

  private clearAdvancedFilters(): void {
    this.query = "";
    this.nameFilter = "";
    this.contentQuery = "";
    this.typeFilter = "";
    this.modifiedFilter = "";
    this.locationFilter = "";
    this.sizeFilter = "";
    this.modifiedFrom = "";
    this.modifiedTo = "";
    this.clearContentSearch();
  }

  private filterQuery(entries: Stat[]): Stat[] {
    const query = this.query.trim().toLowerCase();
    const name = this.nameFilter.trim().toLowerCase();
    if (!query && !this.hasAdvanced() && this.nav !== "storage") return entries;
    let out = this.typeFilter ? entries.filter((entry) => matchesType(entry, this.typeFilter)) : [...entries];
    if (this.modifiedFilter) out = out.filter((entry) => matchesModified(entry.mtime, this.modifiedFilter));
    if (this.modifiedFrom || this.modifiedTo) out = out.filter((entry) => matchesDateRange(entry.mtime, this.modifiedFrom, this.modifiedTo));
    if (this.locationFilter) out = out.filter((entry) => matchesLocation(entry.path, this.cwd, this.locationFilter));
    if (this.locationFilter === "starred") out = out.filter((entry) => this.stars.has(entry.path));
    if (this.sizeFilter) out = out.filter((entry) => matchesSize(entry.type, entry.size, this.sizeFilter));
    if (name) out = out.filter((entry) => entry.name.toLowerCase().includes(name));
    if (this.contentQuery.trim()) out = out.filter((entry) => this.#contentHits.has(entry.path));
    if (!query) return out;
    return out.filter((entry) => matchesQuery(entry, query) || this.#contentHits.has(entry.path));
  }

  private clearContentSearch(): void {
    this.#contentHits = new Map();
    this.#contentToken += 1;
  }

  /** Name matches stay instant. Text files are then opened and matched by their contents. */
  private async scanContent(): Promise<void> {
    const query = this.contentQuery.trim() || this.query.trim();
    const token = ++this.#contentToken;
    if (!query) return;
    const volume = this.viewVolume();
    if (!volume) return;
    const inTrash = this.locationFilter === "trash";
    const files = (await this.walk("/")).filter((entry) => entry.type === "file" && (inTrash ? isTrashPath(entry.path) : !isTrashPath(entry.path)) && searchableFile(entry.name, entry.size) && (this.contentQuery.trim() || !matchesQuery(entry, query)));
    const hits = new Map<string, string>();
    let read = 0;
    for (const file of files) {
      if (token !== this.#contentToken) return;
      if (read >= CONTENT_READ_MAX) break;
      read += 1;
      try {
        const bytes = await volume.get(file.path);
        if (token !== this.#contentToken) return;
        const text = new TextDecoder().decode(bytes.byteLength > CONTENT_READ_LIMIT ? bytes.subarray(0, CONTENT_READ_LIMIT) : bytes);
        const snippet = contentSnippet(text, query);
        if (snippet) hits.set(file.path, snippet);
      } catch {
        // A file that cannot be read stays out of the content results.
      }
    }
    if (token !== this.#contentToken) return;
    this.#contentHits = hits;
    if (!hits.size) return;
    this.entries = this.onlyOffline(await this.loadListing());
    if (token !== this.#contentToken) return;
    this.render();
  }

  private async walk(dir: string): Promise<Stat[]> {
    const volume = this.viewVolume();
    if (!volume) return [];
    let entries: Stat[];
    try {
      entries = await volume.ls(dir);
    } catch (error) {
      if (error instanceof NotFoundError) return [];
      throw error;
    }
    const out: Stat[] = [];
    for (const entry of entries) {
      if (isHiddenMetaPath(entry.path)) continue;
      out.push(entry);
      if (entry.type === "dir") out.push(...(await this.walk(entry.path)));
    }
    return out;
  }

  /** Expand the current folder and its parents the first time that place is shown. Collapsing stays until you leave. */
  private noteTreePlace(): void {
    const place = `${this.nav}:${this.cwd}`;
    if (place === this.#treePlace) return;
    this.#treePlace = place;
    if (this.nav !== "drive" || isTrashPath(this.cwd)) return;
    let cursor = this.cwd;
    while (cursor && cursor !== "/") {
      this.#treeOpen.add(cursor);
      cursor = parentPath(cursor);
    }
  }

  private async run(task: () => Promise<void>): Promise<boolean> {
    if (!this.volume || this.mainnetBlocked) {
      this.toast(REGISTRY_NOT_DEPLOYED);
      this.render();
      return false;
    }
    this.busy = true;
    this.#lastError = undefined;
    this.cas.takeMerged();
    this.render();
    try {
      await this.ensureSession();
      await task();
      return await this.finishRun();
    } catch (error) {
      if (error instanceof SponsorRateLimitError) {
        const wait = Math.min(120_000, Math.max(500, error.retryAfter * 1000));
        await new Promise((resolve) => setTimeout(resolve, wait));
        try {
          await task();
          return await this.finishRun();
        } catch (retryError) {
          return this.failRun(retryError);
        }
      }
      if (!isSessionPermissionError(error)) {
        return this.failRun(error);
      }
      try {
        await this.waitForRenewal();
        await task();
        return await this.finishRun();
      } catch (retryError) {
        return this.failRun(retryError);
      }
    }
  }

  private async finishRun(): Promise<boolean> {
    const merged = this.cas.takeMerged();
    this.busy = false;
    if (merged) this.toast("Changes merged with a newer version of this Folder.");
    await this.refresh();
    return true;
  }

  #lastError: unknown;
  private async failRun(error: unknown): Promise<boolean> {
    this.#lastError = error;
    this.cas.takeMerged();
    this.busy = false;
    this.toast(isSessionPermissionError(error) ? "Wallet session ended — reconnect from the Transaction log (1 signature)." : errorText(error));
    try {
      await this.refresh();
    } catch {
      this.render();
    }
    return false;
  }

  /**
   * Before a session-key action: block inside the safety margin and wait for Renew.
   * Under one day, show the prompt and continue.
   */
  async ensureSession(): Promise<void> {
    if (!this.onEnsureSession) return;
    let gate: SessionGate;
    try {
      gate = await this.onEnsureSession();
    } catch {
      return;
    }
    this.applySessionGate(gate);
    if (gate !== "expired") return;
    await this.waitForRenewal();
  }

  /** Resolves when Renew finishes and the on-chain key is past the safety margin. */
  waitForRenewal(): Promise<void> {
    if (!this.sessionPrompt) this.txlogOpen = true;
    this.sessionPrompt = "expired";
    if (this.root) this.render();
    return new Promise((resolve) => {
      this.#renewWaiters.push(resolve);
    });
  }

  private applySessionGate(gate: SessionGate): void {
    const next = gate === "ok" ? null : gate;
    if (next === this.sessionPrompt) return;
    if (next === "expired" && !this.sessionPrompt) this.txlogOpen = true;
    this.sessionPrompt = next;
    if (this.root) this.render();
  }

  private async readSessionPrompt(): Promise<void> {
    if (!this.onEnsureSession || this.#renewWaiters.length > 0) return;
    try {
      const gate = await this.onEnsureSession();
      this.sessionPrompt = gate === "ok" ? null : gate;
    } catch {
      // A failed expiry read must not hide a banner the action path already showed.
    }
  }

  private async renewFromBanner(): Promise<void> {
    if (this.#renewing) return;
    if (!this.onRenewSession) {
      this.toast("Connect a wallet first.");
      this.render();
      return;
    }
    this.#renewing = true;
    try {
      await this.onRenewSession();
      let gate: SessionGate = "ok";
      try {
        gate = this.onEnsureSession ? await this.onEnsureSession() : "ok";
      } catch {
        gate = "ok";
      }
      this.sessionPrompt = gate === "ok" ? null : gate;
      this.render();
      if (gate === "expired") return;
      const waiters = this.#renewWaiters.splice(0);
      for (const resolve of waiters) resolve();
    } catch (error) {
      this.toast(isSessionPermissionError(error) ? "Wallet session ended — reconnect from the Transaction log (1 signature)." : errorText(error));
      this.render();
    } finally {
      this.#renewing = false;
    }
  }

  /** Wallet events (account/chain switch) restart the session in place: no reload, no prompt. */
  walletSwitched(change: { account?: string; chainId?: string }, resume: () => Promise<unknown>): void {
    if (change.chainId !== undefined) {
      const want = this.chain === "mainnet" ? 314 : 314159;
      const got = Number(change.chainId);
      if (got !== want) {
        this.chainMismatch = true;
        this.toast(`Wallet is on the wrong network. Switch to Filecoin ${this.chain === "mainnet" ? "Mainnet" : "Calibration"} (chainId ${want}) to continue.`);
        this.render();
        return;
      }
      if (this.chainMismatch) {
        this.chainMismatch = false;
        this.toast(`Wallet is back on Filecoin ${this.chain === "mainnet" ? "Mainnet" : "Calibration"}.`);
        void resume().catch((error: unknown) => this.toast(errorText(error))).finally(() => this.render());
      }
      return;
    }
    // Different account: drop the old signer and drive, then resume silently as the new account.
    this.volume = null;
    this.owner = "";
    this.encrypted = false;
    this.details = null;
    this.render();
    if (!change.account) return;
    this.toast("Wallet account changed.");
    void resume()
      .catch((error: unknown) => this.toast(errorText(error)))
      .finally(() => this.render());
  }

  /** Toast from outside the class (controller), repainted right away. */
  notice(text: string): void {
    this.toast(text);
    if (this.root) this.render();
  }

  private toast(text: string): void {
    const id = `t${++this.#toastSeq}`;
    this.toasts = [...this.toasts, { id, text: friendlyError(text) }].slice(-4);
    this.autoHide(id, TOAST_MS);
  }

  private toastAction(text: string, action: string, actionLabel: string): void {
    const id = `t${++this.#toastSeq}`;
    this.toasts = [...this.toasts, { id, text, action, actionLabel }].slice(-4);
    this.autoHide(id, TOAST_ACTION_MS);
  }

  /** Snackbars hide themselves like Drive's (× still closes at once). */
  private autoHide(id: string, ms: number): void {
    setTimeout(() => {
      if (!this.toasts.some((toast) => toast.id === id)) return;
      this.toasts = this.toasts.filter((toast) => toast.id !== id);
      if (this.root) this.render();
    }, ms);
  }

  /** Drop the open volume so the next read loads another dataset; shows the loading state meanwhile. */
  resetForDataset(): void {
    this.openGeneration += 1;
    this.openDatasetId = "";
    this.volume = null;
    this.readOnly = false;
    this.#draft = null;
    this.#draftReady = false;
    this.#baseline = null;
    this.entries = [];
    this.selected = [];
    this.looseRows = [];
    this.cwd = "/";
    this.loadState = "loading";
    this.loadError = "";
    this.render();
  }

  private async switchDataset(id: string): Promise<void> {
    this.accountMenu = false;
      this.toolsMenu = false;
    // Compare against the open volume, not the menu highlight: a create or a stale
    // auto-pick can select a dataset while uploads still go to a previously opened one.
    if (!id || (id === this.openDatasetId && this.volume)) {
      this.render();
      return;
    }
    if (this.staged.length) {
      this.toast("Save or discard your unsaved changes before switching datasets.");
      this.render();
      return;
    }
    this.pickDataset(id);
    if (!this.onSwitchDataset) return;
    try {
      await this.onSwitchDataset(id);
    } catch (error) {
      console.error("ProvenStorage switch dataset", error);
      this.loadState = "error";
      this.loadError = errorText(error);
      this.render();
    }
  }

  /** The drive is on screen but its (public) volume is still opening: wait briefly instead of dropping the edit. */
  private async waitForVolume(ms: number): Promise<boolean> {
    const until = Date.now() + ms;
    while (!this.volume && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 50));
    return Boolean(this.volume);
  }

  #panelRefresh: Promise<void> | null = null;

  /**
   * Opening the wallet menu re-reads the panel (pieces per dataset, credits available) so it never shows
   * stale numbers. Not queued behind uploads and saves; one read in flight at a time; a failed read keeps what is shown.
   */
  private refreshPanelOnOpen(): void {
    if (!this.panel || !this.onSetupAction || this.#panelRefresh) return;
    const run = (async () => {
      try {
        await this.onSetupAction?.("refresh-panel");
      } catch (error) {
        console.warn("ProvenStorage menu refresh", error);
      }
    })();
    this.#panelRefresh = run;
    void run.finally(() => {
      if (this.#panelRefresh === run) this.#panelRefresh = null;
    });
  }

  /**
   * Open the native file/folder picker on a throwaway <input> that lives outside the re-rendered tree.
   * The in-view inputs are rebuilt by every render() (innerHTML), and a folder picker stays open for a
   * while (Chrome adds an "Upload N files?" confirmation), so a render during it detached the input and
   * its change event never reached us: the selection was silently forgotten.
   */
  private pickFiles(directory: boolean, camera = false): void {
    const doc = this.root?.ownerDocument;
    if (!doc) return;
    const input = doc.createElement("input");
    input.type = "file";
    input.multiple = !camera;
    if (directory) input.setAttribute("webkitdirectory", "");
    if (camera) {
      input.setAttribute("accept", "image/*");
      input.setAttribute("capture", "environment");
    }
    input.setAttribute("aria-hidden", "true");
    input.tabIndex = -1;
    input.dataset.testid = camera ? "camera-picker" : directory ? "folder-picker" : "file-picker";
    input.style.cssText = "position:fixed;left:-9999px;top:0;width:1px;height:1px;opacity:0;";
    const cleanup = () => input.remove();
    input.addEventListener("change", () => {
      const files = [...(input.files ?? [])];
      cleanup();
      if (!files.length) return;
      const dest = this.destDir();
      void this.enqueue(() => this.uploadList(files, dest));
    });
    input.addEventListener("cancel", cleanup);
    doc.body.append(input);
    input.click();
  }

  private async uploadList(files: File[], dest: string, rels?: readonly string[]): Promise<void> {
    if (files.length && !this.volume && this.panel && !(await this.waitForVolume(15_000))) {
      this.toast("Your folders are still opening — try the upload again in a moment.");
      this.render();
      return;
    }
    if (!files.length || !this.volume) return;
    const payloads = await Promise.all(
      files.map(async (file, index) => ({
        name: file.name,
        rel: rels?.[index] || file.webkitRelativePath || file.name,
        type: file.type,
        bytes: new Uint8Array(await file.arrayBuffer()),
      })),
    );
    if (this.convertOffice) {
      for (const file of payloads) {
        const converted = await convertOfficeFile(file.name, file.bytes);
        if (!converted) continue;
        const slash = file.rel.lastIndexOf("/");
        file.rel = slash < 0 ? converted.name : `${file.rel.slice(0, slash + 1)}${converted.name}`;
        file.name = converted.name;
        file.type = converted.mime;
        file.bytes = converted.bytes;
      }
    }
    const totalBytes = payloads.reduce((sum, file) => sum + file.bytes.byteLength, 0);
    if (this.quoteUpload && totalBytes > 0) {
      const quote = await this.quoteUpload({ pieceBytes: totalBytes, copies: DEFAULT_STORAGE_COPIES });
      if (!quote.ready) {
        this.toast(fundingShortfall({ depositNeeded: quote.depositNeeded, needsFwssMaxApproval: quote.needsApproval }, DEFAULT_STORAGE_COPIES));
        this.render();
        return;
      }
    }
    const view = await this.editingVolume();
    const reserved = new Map<string, Set<string>>();
    const existingFiles = new Map<string, Set<string>>();
    const listing = async (parent: string) => {
      let taken = reserved.get(parent);
      if (!taken) {
        taken = new Set<string>();
        const files = new Set<string>();
        try {
          for (const item of await view.ls(parent)) {
            taken.add(item.name);
            if (item.type === "file") files.add(item.name);
          }
        } catch (error) {
          if (!(error instanceof NotFoundError)) throw error;
        }
        reserved.set(parent, taken);
        existingFiles.set(parent, files);
      }
      return taken;
    };
    // Drive: a same-name upload asks "Replace existing file" (new version) or "Keep all items".
    let clashes = 0;
    for (const file of payloads) {
      const parent = parentPath(joinPath(dest, file.rel));
      await listing(parent);
      if (existingFiles.get(parent)?.has(baseName(file.rel))) clashes++;
    }
    let replace = false;
    if (clashes) {
      const choice = await askUploadConflict(this.root?.ownerDocument ?? document, clashes, payloads.length === 1 ? baseName(payloads[0]!.rel) : "");
      if (choice === "cancel") return;
      replace = choice === "replace";
    }
    const ops: StagedOp[] = [];
    const rows: UploadRow[] = [];
    for (const file of payloads) {
      const parent = parentPath(joinPath(dest, file.rel));
      const taken = await listing(parent);
      const wanted = baseName(file.rel);
      const name = replace && existingFiles.get(parent)?.has(wanted) ? wanted : uniqueName(wanted, taken);
      taken.add(name);
      const path = joinPath(parent, name);
      const mime = guessMime(file.name, file.type);
      const share = await describeShare(file.bytes);
      ops.push({ op: "put", path, bytes: bytesToB64(file.bytes), mime, ipfs: share.ipfs, importedCar: share.importedCar });
      rows.push({ id: path, name: file.rel, progress: 40, status: "uploading" });
    }
    this.uploads = [...this.uploads, ...rows];
    this.uploadsOpen = null;
    this.render();
    try {
      await this.stage(ops, { autosave: true });
      for (const op of ops) {
        if (op.op !== "put" || !op.path) continue;
        const replaced = replace && existingFiles.get(parentPath(op.path))?.has(baseName(op.path));
        this.noteFileEvent(op.path, replaced ? "version" : "uploaded");
      }
      const left = this.autoSaveUploads && ops.some((op) => op.op === "put" && this.staged.some((item) => item.op === "put" && item.path === op.path && !this.#savingOps.has(item)));
      // Saved later: lazy session setup is running (or just finished and the save is queued next).
      const waiting = left && (this.readOnly || this.sessionPending || this.#saveWanted);
      for (const row of rows) {
        if (row.status === "done") continue; // already complete at addPieces (see saveStaged)
        row.progress = waiting ? 60 : 100;
        row.status = waiting ? "waiting" : left ? "error" : "done";
      }
    } catch (error) {
      for (const row of rows) row.status = "error";
      this.toast(errorText(error));
    }
    this.selectVisible(ops.flatMap((op) => (op.op === "put" ? [op.path] : [])));
    this.render();
  }

  /** Drive leaves the new files selected when they land in the open folder. */
  private selectVisible(paths: string[]): void {
    const visible = paths.filter((path) => this.entries.some((entry) => entry.path === path));
    if (!visible.length) return;
    this.selected = visible;
    this.anchor = visible.at(-1) ?? null;
  }

  /** Opens a blank editor tab immediately. The file is stored on the first real save. */
  private openNewFel(kind: FelKind, rawName: string): void {
    const requested = felFileName(rawName, kind);
    if (!requested) {
      this.toast("Enter a file name.");
      this.dialog = null;
      this.render();
      return;
    }
    // Like Drive's New: the doc lives in the folder you are in, and saving fills that same item.
    // New presentations default to /ProvenDeck unless the person is already browsing that folder.
    // New whiteboards default to /ProvenBoard the same way.
    const here = this.nav === "drive" ? this.cwd || "/" : "/";
    const dir = kind === "feladeck"
      ? (here === "/ProvenDeck" || here.startsWith("/ProvenDeck/") ? here : "/ProvenDeck")
      : kind === "felaboard"
        ? (here === "/ProvenBoard" || here.startsWith("/ProvenBoard/") ? here : "/ProvenBoard")
        : here;
    const taken = new Set([
      ...loadOps()
        .filter((op) => op.path && parentPath(op.path) === dir)
        .map((op) => op.name ?? ""),
      ...this.entries.filter((entry) => parentPath(entry.path) === dir).map((entry) => entry.name),
    ]);
    const name = uniqueName(requested, taken);
    const path = joinPath(dir, name);
    const url = appLink(kind, "", name, { felarumi: this.felarumiUrl, felanumio: this.felanumioUrl, feladeck: this.feladeckUrl, felaboard: this.provenboardUrl }, {
      path,
      volume: this.volumeName,
      owner: this.owner,
    });
    window.open(url, "_blank", "noopener");
    this.dialog = null;
    this.beginOp({
      // Same id ProvenPen/ProvenGrid use for their save op ("fel:" + path), so the save replaces this placeholder.
      id: "fel:" + path,
      kind: "fel-save",
      label: name,
      path,
      name,
      volume: this.volumeName,
      owner: this.owner,
      stage: "pending",
      mime: kind === "feladeck" ? "application/vnd.feladeck+json" : kind === "felaboard" ? "application/vnd.felaboard+json" : "application/json",
      size: 0,
    });
    this.entries = this.mergePending(this.entries);
    this.render();
  }

  /**
   * Local pending change only: close the dialog, show the folder, and bump Save N immediately.
   * Nothing goes to the chain until the user clicks Save.
   */
  private revealNewFolder(name: string): string | null {
    const trimmed = name.trim();
    this.dialog = null;
    if (!trimmed) {
      this.render();
      return null;
    }
    const path = joinPath(this.destDir(), trimmed);
    if (!this.staged.some((op) => op.op === "mkdir" && op.path === path)) {
      if (!this.#baseline) this.#baseline = { origins: { ...this.origins }, stars: [...this.stars] };
      this.staged = [...this.staged, { op: "mkdir", path }];
      this.persistStaged();
    }
    const cwd = this.destDir();
    if (this.nav === "drive" && (this.cwd || "/") === cwd && !this.entries.some((entry) => entry.path === path)) {
      this.entries = this.order([...this.entries, { name: trimmed, path, type: "dir", size: 0, mtime: Date.now() }]);
    }
    if (this.entries.some((entry) => entry.path === path)) {
      this.selected = [path];
      this.anchor = path;
    }
    if (!isTrashPath(path) && !this.folderSnapshot.some((entry) => entry.path === path)) {
      this.folderSnapshot = [...this.folderSnapshot, { path, name: trimmed, type: "dir" }];
    }
    this.render();
    return path;
  }

  /** Directories for the sidebar, including folders that are staged and not on the walked volume yet. */
  private foldersFrom(tree: { path: string; name: string; type: string }[]): { path: string; name: string; type: string }[] {
    const dirs = new Map<string, { path: string; name: string; type: string }>();
    for (const entry of tree) {
      if (entry.type === "dir" && entry.path !== "/" && !isTrashPath(entry.path) && !isHiddenMetaPath(entry.path)) dirs.set(entry.path, { path: entry.path, name: entry.name, type: "dir" });
    }
    for (const op of this.staged) {
      if (op.op !== "mkdir" || !op.path || op.path === "/" || isTrashPath(op.path) || dirs.has(op.path)) continue;
      dirs.set(op.path, { path: op.path, name: baseName(op.path), type: "dir" });
    }
    return [...dirs.values()];
  }

  private async createFolder(name: string): Promise<void> {
    const trimmed = name.trim();
    if (!trimmed) return;
    const path = joinPath(this.destDir(), trimmed);
    if (this.staged.some((op) => op.op === "mkdir" && op.path === path)) return;
    await this.stage([{ op: "mkdir", path }]);
  }

  private async rename(path: string, name: string): Promise<void> {
    const trimmed = name.trim();
    if (!trimmed) return;
    const next = joinPath(parentPath(path), trimmed);
    if (next === path) return;
    this.retargetPlace(path, next);
    await this.stage([{ op: "mv", from: path, to: next }]);
    remapFelTargets(path, next);
    this.moveStarPrefix(path, next);
    this.mapOrigins(path, next);
    this.mapOpened(path, next);
    this.mapDesc(path, next);
    this.selected = this.selected.map((item) => remap(item, path, next));
    if (this.details?.stat.path === path) {
      this.details.stat.path = next;
      this.details.stat.name = trimmed;
    }
    this.noteFileEvent(next, "renamed", baseName(path));
    this.#lastMoved = [{ from: path, to: next }];
    this.#lastUndo = { kind: "move" };
    this.#redo = [];
    this.toasts = this.toasts.filter((toast) => toast.action !== "undo-move");
    this.toastAction(`“${baseName(path)}” renamed to “${trimmed}”`, "undo-move", "Undo");
    this.render();
  }

  private async makeCopies(paths: string[]): Promise<void> {
    const view = await this.editingVolume();
    const reserved = new Map<string, Set<string>>();
    const ops: StagedOp[] = [];
    for (const path of paths) {
      const parent = parentPath(path);
      let taken = reserved.get(parent);
      if (!taken) {
        taken = new Set((await view.ls(parent)).map((item) => item.name));
        reserved.set(parent, taken);
      }
      const name = uniqueName(copyName(baseName(path)), taken);
      taken.add(name);
      ops.push({ op: "cp", from: path, to: joinPath(parent, name) });
    }
    await this.stage(ops);
    this.selectVisible(ops.flatMap((op) => (op.op === "cp" ? [op.to] : [])));
    this.render();
  }

  #clip: string[] = [];
  /** Ctrl+X. The next paste moves these paths instead of copying them. */
  #clipCut = false;
  #past: { nav: NavId; cwd: string }[] = [];
  #future: { nav: NavId; cwd: string }[] = [];
  /** Place to record if the view already changed before the listing caught up. */
  #left: { nav: NavId; cwd: string } | null = null;
  #skipHistory = false;

  /** Ctrl+V. Files on the clipboard upload. Otherwise the last Ctrl+C is copied into this folder. */
  private onPaste(event: ClipboardEvent): void {
    const target = event.target as HTMLElement | null;
    if (target?.closest("input, textarea, select, [contenteditable=true]")) return;
    if (this.dialog || this.preview || this.mainnetBlocked) return;
    const dest = this.destDir();
    if (isTrashPath(dest)) return;
    const data = event.clipboardData;
    const files = [...(data?.files ?? [])];
    if (files.length) {
      event.preventDefault();
      void this.enqueue(() => this.uploadList(files, dest));
      return;
    }
    if ((data?.getData("text/plain") ?? "").trim()) return;
    if (!this.#clip.length) return;
    event.preventDefault();
    const paths = [...this.#clip];
    const cut = this.#clipCut;
    void this.enqueue(() => (cut ? this.pasteCut(paths, dest) : this.pasteCopies(paths, dest)));
  }

  /** Ctrl+X then Ctrl+V. Moves the cut files, then clears the cut. */
  private async pasteCut(paths: string[], dest: string): Promise<void> {
    await this.movePaths(paths, dest);
    this.#clip = [];
    this.#clipCut = false;
    this.render();
  }

  private async pasteCopies(paths: string[], dest: string): Promise<void> {
    const view = await this.editingVolume();
    const ops: StagedOp[] = [];
    if (dest !== "/") ops.push({ op: "mkdir", path: dest });
    let taken = new Set<string>();
    try {
      taken = new Set((await view.ls(dest)).map((item) => item.name));
    } catch (error) {
      if (!(error instanceof NotFoundError)) throw error;
    }
    for (const path of paths) {
      if (isTrashPath(path)) continue;
      const sameFolder = parentPath(path) === dest;
      const name = uniqueName(sameFolder ? copyName(baseName(path)) : baseName(path), taken);
      taken.add(name);
      ops.push({ op: "cp", from: path, to: joinPath(dest, name) });
    }
    if (!ops.some((op) => op.op === "cp")) return;
    await this.stage(ops);
    this.selectVisible(ops.flatMap((op) => (op.op === "cp" ? [op.to] : [])));
    this.render();
  }

  private async movePaths(paths: string[], dest: string): Promise<void> {
    const view = await this.editingVolume();
    const ops: StagedOp[] = [];
    if (dest !== "/") ops.push({ op: "mkdir", path: dest });
    const taken = new Set<string>();
    try {
      for (const item of await view.ls(dest)) taken.add(item.name);
    } catch (error) {
      if (!(error instanceof NotFoundError)) throw error;
    }
    const moves: { from: string; to: string }[] = [];
    for (const path of paths) {
      if (path === dest || dest.startsWith(`${path}/`)) throw new Error("Can't move a folder into itself.");
      const name = uniqueName(baseName(path), taken);
      taken.add(name);
      const next = joinPath(dest, name);
      if (next === path) continue;
      ops.push({ op: "mv", from: path, to: next });
      moves.push({ from: path, to: next });
    }
    await this.stage(ops);
    for (const move of moves) {
      this.moveStarPrefix(move.from, move.to);
      this.mapOrigins(move.from, move.to);
      this.mapOpened(move.from, move.to);
      this.mapDesc(move.from, move.to);
      this.selected = this.selected.map((item) => remap(item, move.from, move.to));
      this.noteFileEvent(move.to, "moved", placeLabel(parentPath(move.from)));
    }
    if (moves.length) {
      this.#lastMoved = moves;
      this.#lastUndo = { kind: "move" };
      this.#redo = [];
      this.toasts = this.toasts.filter((toast) => toast.action !== "undo-move");
      const where = dest === "/" ? DEFAULT_VOLUME_LABEL : baseName(dest);
      const text = moves.length === 1 ? `“${baseName(moves[0]!.from)}” moved to ${where}` : `${moves.length} items moved to ${where}`;
      this.toastAction(text, "undo-move", "Undo");
    }
    this.render();
  }

  #lastMoved: { from: string; to: string }[] = [];
  /** The inverse of the last undone move or rename, so Ctrl+Y can put it back. */
  #redo: { from: string; to: string }[] = [];
  /** Last action Ctrl+Z can undo, even after its toast is gone. */
  #lastUndo: { kind: "move" } | { kind: "trash" } | { kind: "star"; stars: { path: string; on: boolean }[] } | null = null;

  private undoMove(): void {
    const planned = this.#lastMoved;
    this.#lastMoved = [];
    if (this.#lastUndo?.kind === "move") this.#lastUndo = null;
    this.toasts = this.toasts.filter((toast) => toast.action !== "undo-move");
    this.render();
    if (planned.length) void this.enqueue(() => this.reverseMoves(planned, "redo"));
  }

  private redoMove(): void {
    const planned = this.#redo;
    this.#redo = [];
    if (planned.length) void this.enqueue(() => this.reverseMoves(planned, "undo"));
  }

  /** Keeps the open folder and Back/Forward pointed at a path after it is renamed or moved. */
  private retargetPlace(from: string, to: string): void {
    const shift = (cwd: string) => remap(cwd, from, to);
    if (this.cwd === from || this.cwd.startsWith(`${from}/`)) this.cwd = shift(this.cwd);
    this.#past = this.#past.map((place) => ({ ...place, cwd: shift(place.cwd) }));
    this.#future = this.#future.map((place) => ({ ...place, cwd: shift(place.cwd) }));
    if (this.#left) this.#left = { ...this.#left, cwd: shift(this.#left.cwd) };
  }

  /** Puts a move back where it came from. A name that is taken again gets a unique name. */
  private async reverseMoves(planned: { from: string; to: string }[], follow: "redo" | "undo"): Promise<void> {
    const view = await this.editingVolume();
    const ops: StagedOp[] = [];
    const done: { from: string; to: string }[] = [];
    for (const move of planned) {
      const parent = parentPath(move.from);
      if (parent !== "/") ops.push({ op: "mkdir", path: parent });
      let dest = move.from;
      try {
        await view.stat(dest);
        const siblings = await view.ls(parent);
        dest = joinPath(parent, uniqueName(baseName(move.from), new Set(siblings.map((item) => item.name))));
      } catch (error) {
        if (!(error instanceof NotFoundError)) throw error;
      }
      ops.push({ op: "mv", from: move.to, to: dest });
      done.push({ from: move.to, to: dest });
      this.retargetPlace(move.to, dest);
    }
    await this.stage(ops);
    for (const move of done) {
      this.moveStarPrefix(move.from, move.to);
      this.mapOrigins(move.from, move.to);
      this.mapOpened(move.from, move.to);
      this.mapDesc(move.from, move.to);
      this.selected = this.selected.map((item) => remap(item, move.from, move.to));
    }
    if (follow === "redo") this.#redo = done;
    else if (done.length) {
      this.#redo = [];
      this.#lastMoved = done;
      this.#lastUndo = { kind: "move" };
      this.toasts = this.toasts.filter((toast) => toast.action !== "undo-move");
      const text = done.length === 1 ? `“${baseName(done[0]!.to)}” redone` : `${done.length} changes redone`;
      this.toastAction(text, "undo-move", "Undo");
    }
    this.render();
  }

  /** Drive keeps the keyboard on the next row when files leave the list. */
  private followSelection(removed: ReadonlySet<string>): string {
    const ordered = this.entries.map((entry) => entry.path);
    const at = ordered.findIndex((path) => removed.has(path));
    if (at < 0) return "";
    return ordered.slice(at + 1).find((path) => !removed.has(path)) ?? [...ordered.slice(0, at)].reverse().find((path) => !removed.has(path)) ?? "";
  }

  private async trashPaths(paths: string[]): Promise<void> {
    const view = await this.editingVolume();
    const ops: StagedOp[] = [{ op: "mkdir", path: TRASH_PATH }];
    const taken = new Set<string>();
    try {
      for (const item of await view.ls(TRASH_PATH)) taken.add(item.name);
    } catch (error) {
      if (!(error instanceof NotFoundError)) throw error;
    }
    const moves: { from: string; to: string }[] = [];
    for (const path of paths) {
      if (isTrashPath(path)) continue;
      const name = uniqueName(baseName(path), taken);
      taken.add(name);
      const dest = `${TRASH_PATH}/${name}`;
      ops.push({ op: "mv", from: path, to: dest });
      moves.push({ from: path, to: dest });
    }
    if (!moves.length) return;
    const follow = this.followSelection(new Set(moves.map((move) => move.from)));
    await this.stage(ops);
    for (const move of moves) {
      this.origins[move.to] = move.from;
      this.moveStarPrefix(move.from, move.to);
      this.mapOpened(move.from, move.to);
      this.mapDesc(move.from, move.to);
      this.noteFileEvent(move.to, "moved", placeLabel(parentPath(move.from)));
    }
    this.writeOrigins();
    this.selected = follow && this.entries.some((entry) => entry.path === follow) ? [follow] : [];
    this.anchor = this.selected[0] ?? null;
    // Drive: "File moved to trash · Undo".
    this.#lastTrashed = moves.map((move) => move.to);
    this.#lastUndo = { kind: "trash" };
    this.toasts = this.toasts.filter((toast) => toast.action !== "undo-trash");
    this.toastAction(moves.length === 1 ? `“${baseName(moves[0]!.from)}” moved to trash` : `${moves.length} items moved to trash`, "undo-trash", "Undo");
    this.render();
    if (follow) this.root?.querySelector<HTMLElement>(`[data-testid=entry][data-path="${encodeURIComponent(follow)}"]`)?.focus({ preventScroll: true });
  }
  #lastTrashed: string[] = [];

  private async restorePaths(paths: string[]): Promise<void> {
    const view = await this.editingVolume();
    const ops: StagedOp[] = [];
    const moves: { from: string; to: string }[] = [];
    for (const path of paths) {
      const origin = this.origins[path] ?? joinPath("/", baseName(path));
      const parent = parentPath(origin);
      if (parent !== "/") ops.push({ op: "mkdir", path: parent });
      let dest = origin;
      try {
        await view.stat(dest);
        const siblings = await view.ls(parent);
        dest = joinPath(parent, uniqueName(baseName(origin), new Set(siblings.map((item) => item.name))));
      } catch (error) {
        if (!(error instanceof NotFoundError)) throw error;
      }
      ops.push({ op: "mv", from: path, to: dest });
      moves.push({ from: path, to: dest });
    }
    await this.stage(ops);
    for (const move of moves) {
      delete this.origins[move.from];
      this.moveStarPrefix(move.from, move.to);
      this.mapOpened(move.from, move.to);
      this.mapDesc(move.from, move.to);
      this.noteFileEvent(move.to, "moved", "Trash");
    }
    this.writeOrigins();
    this.render();
  }

  private async deleteForever(paths: string[]): Promise<void> {
    const follow = this.followSelection(new Set(paths));
    await this.stage(paths.map((path) => ({ op: "rm" as const, path })));
    for (const path of paths) {
      delete this.origins[path];
      for (const star of [...this.stars]) {
        if (star === path || star.startsWith(`${path}/`)) this.stars.delete(star);
      }
      for (const key of Object.keys(this.folderColors)) {
        if (key === path || key.startsWith(`${path}/`)) delete this.folderColors[key];
      }
      this.forgetDescription(path);
    }
    this.writeOrigins();
    this.writeStars();
    this.writeColors();
    this.selected = follow && this.entries.some((entry) => entry.path === follow) ? [follow] : [];
    this.anchor = this.selected[0] ?? null;
    this.render();
    if (follow) this.root?.querySelector<HTMLElement>(`[data-testid=entry][data-path="${encodeURIComponent(follow)}"]`)?.focus({ preventScroll: true });
  }

  /** Deletes every top-level item in trash, including folders and what is inside them. */
  private async emptyTrash(): Promise<void> {
    const view = await this.editingVolume();
    let names: string[] = [];
    try {
      names = (await view.ls(TRASH_PATH)).map((item) => item.name);
    } catch (error) {
      if (!(error instanceof NotFoundError)) throw error;
    }
    const paths = names.map((name) => `${TRASH_PATH}/${name}`);
    if (!paths.length) return;
    await this.deleteForever(paths);
    this.cwd = TRASH_PATH;
    this.toast("Trash emptied");
    this.render();
  }

  private moveStarPrefix(from: string, to: string): void {
    const next = new Set<string>();
    for (const star of this.stars) next.add(remap(star, from, to));
    this.stars = next;
    this.writeStars();
    this.moveColorPrefix(from, to);
    this.fileEvents = remapFileEvents(this.fileEvents, from, to);
    this.writeFileEvents();
  }

  private moveColorPrefix(from: string, to: string): void {
    const next: Record<string, string> = {};
    for (const [path, color] of Object.entries(this.folderColors)) next[remap(path, from, to)] = color;
    this.folderColors = next;
    this.writeColors();
  }

  private mapOrigins(from: string, to: string): void {
    const next: Record<string, string> = {};
    for (const [key, value] of Object.entries(this.origins)) next[remap(key, from, to)] = remap(value, from, to);
    this.origins = next;
    this.writeOrigins();
  }

  #openToken = 0;
  /** Path of the file in the preview, so Previous and Next can walk the list. */
  #previewPath = "";

  private previewFiles(): { path: string }[] {
    return this.entries.filter((entry) => entry.type === "file" && !felKind(entry.name));
  }

  private previewEnds(): { previewPrev: boolean; previewNext: boolean } {
    const files = this.previewFiles();
    const at = files.findIndex((entry) => entry.path === this.#previewPath);
    return { previewPrev: at > 0, previewNext: at >= 0 && at < files.length - 1 };
  }

  /** Image preview grows through 150%, 200%, and 300%, then back to fit. */
  private zoomPreview(dir: 1 | -1): void {
    const preview = this.preview;
    if (!preview || preview.kind !== "image" || preview.loading || preview.unavailable) return;
    const steps = [1, 1.5, 2, 3];
    const current = preview.zoom ?? 1;
    const at = steps.findIndex((step) => step >= current - 0.01);
    const next = steps[Math.max(0, Math.min(steps.length - 1, (at < 0 ? 0 : at) + dir))] ?? 1;
    this.preview = { ...preview, zoom: next };
    this.render();
  }

  /** Drive: left and right walk the other files while a preview is open. */
  private stepPreview(dir: 1 | -1): void {
    const files = this.previewFiles();
    const at = files.findIndex((entry) => entry.path === this.#previewPath);
    const next = files[at + dir];
    if (!next) return;
    this.selected = [next.path];
    this.anchor = next.path;
    this.openNow(next.path);
  }

  private openNow(path: string): void {
    const target = this.shortcutTarget(path);
    if (target && target !== path) {
      this.openNow(target);
      return;
    }
    // Folders change the listing, so they keep their place in the queue; files open at once.
    if (this.entries.find((item) => item.path === path)?.type === "dir") {
      void this.enqueue(() => this.openPath(path));
      return;
    }
    void this.openPath(path).catch((error) => {
      if (this.preview?.loading) this.preview = null;
      this.toast(errorText(error));
      this.render();
    });
  }

  private onlyOffline(items: Stat[]): Stat[] {
    if (!this.offlineOnly) return items;
    return items.filter((entry) => this.offlinePaths.has(entry.path));
  }

  /** Keep or drop a local copy. A read of the file, then a write to this browser. */
  private async toggleOffline(path: string): Promise<void> {
    this.context = null;
    if (this.offlinePaths.has(path)) {
      await dropOffline(path);
      this.offlinePaths.delete(path);
      this.toast("Removed offline copy");
      this.render();
      return;
    }
    const volume = this.viewVolume();
    if (!volume) return;
    const stat = await volume.stat(path);
    if (stat.type !== "file") {
      this.toast("Folders can't be saved for offline.");
      this.render();
      return;
    }
    const bytes = await volume.get(path);
    await saveOffline({ path, name: stat.name, mime: stat.mime || guessMime(stat.name, ""), bytes, savedAt: Date.now() });
    this.offlinePaths.add(path);
    this.toast("Available offline");
    this.render();
  }

  private async openPath(path: string): Promise<void> {
    if (this.offline) {
      const cached = await loadOffline(path);
      if (cached) {
        this.#previewPath = path;
        const token = ++this.#openToken;
        this.revokePreview();
        this.preview = buildPreview(cached.name, cached.mime, cached.bytes);
        this.noteOpened(path);
        if (token !== this.#openToken) return;
        this.render();
        return;
      }
    }
    const volume = this.viewVolume();
    if (!volume) return;
    const stat = await volume.stat(path);
    this.noteOpened(stat.path);
    if (stat.type === "dir") {
      await this.showPlace({ nav: isTrashPath(stat.path) ? "trash" : "drive", cwd: stat.path });
      return;
    }
    if (felKind(stat.name)) {
      this.openFel(stat);
      return;
    }
    this.#previewPath = path;
    const token = ++this.#openToken;
    this.revokePreview();
    this.preview = { name: stat.name, kind: "none", loading: true };
    this.render();
    let bytes: Uint8Array;
    try {
      bytes = await Promise.race([
        volume.get(path),
        new Promise<never>((_, reject) => setTimeout(() => reject(new PieceUnavailableError(path)), OPEN_TIMEOUT_MS)),
      ]);
      if (token !== this.#openToken || !this.preview) return; // closed or another file opened meanwhile
    } catch (error) {
      if (token !== this.#openToken || !this.preview) return;
      if (!(error instanceof PieceUnavailableError) && !/HTTP 5\d\d|Failed to fetch|NetworkError|unavailable|not available|timed? ?out|abort/i.test(errorText(error))) throw error;
      this.revokePreview();
      this.preview = { name: stat.name, kind: "none", unavailable: path };
      this.render();
      return;
    }
    this.revokePreview();
    this.preview = buildPreview(stat.name, stat.mime, bytes);
    this.render();
  }

  private async downloadPaths(paths: string[]): Promise<void> {
    const volume = this.viewVolume();
    if (!volume || !paths.length) return;
    if (paths.length === 1) {
      const only = await volume.stat(paths[0]!);
      if (only.type === "file") return this.downloadPath(paths[0]!);
    }
    const files: { name: string; bytes: Uint8Array; cid: string }[] = [];
    for (const path of paths) files.push(...(await this.gatherForZip(path, "")));
    if (!files.length) {
      this.toast("Nothing here to download.");
      this.render();
      return;
    }
    const name = paths.length === 1 ? `${baseName(paths[0]!) || "folder"}.zip` : "files.zip";
    this.downloads.scope = this.scopeKey();
    this.downloads.enqueue({
      id: `zip:${paths.join("|")}`,
      name,
      cid: files.find((file) => file.cid)?.cid || "zip",
      run: async (stage) => {
        stage("Preparing zip");
        saveBytes(zipStore(files.map(({ name: fileName, bytes }) => ({ name: fileName, bytes }))), name, "application/zip");
      },
    });
    await this.downloads.idle;
  }

  private async gatherForZip(path: string, parent: string): Promise<{ name: string; bytes: Uint8Array; cid: string }[]> {
    const volume = this.viewVolume();
    if (!volume) return [];
    const stat = await volume.stat(path);
    if (this.removalScheduled(stat)) return [];
    const rel = parent ? `${parent}/${stat.name}` : stat.name;
    if (stat.type === "file") return [{ name: rel, bytes: await volume.get(path), cid: stat.pieceCid || stat.ipfs || "" }];
    let children: Stat[] = [];
    try {
      children = await volume.ls(path);
    } catch (error) {
      if (!(error instanceof NotFoundError)) throw error;
      return [];
    }
    const out: { name: string; bytes: Uint8Array; cid: string }[] = [];
    for (const child of children) out.push(...(await this.gatherForZip(child.path, rel)));
    return out;
  }

  private async downloadPath(path: string): Promise<void> {
    const volume = this.viewVolume();
    if (!volume) return;
    const stat = await volume.stat(path);
    if (stat.type === "dir") return;
    this.downloads.scope = this.scopeKey();
    this.downloads.enqueue({
      id: path,
      name: stat.name,
      cid: stat.pieceCid || stat.ipfs,
      deletionScheduled: this.removalScheduled(stat),
      run: async (stage) => {
        stage("Downloading from storage provider");
        const bytes = await volume.get(path);
        stage("Preparing original file");
        saveBytes(bytes, stat.name, stat.mime);
      },
    });
    await this.downloads.idle;
  }

  /**
   * The link Details and the Share dialog both show. Public items use the share page.
   * Private files use a fragment link. Private folders stay unlinked so the folder key is not handed out.
   */
  private async sharePresentation(
    path: string,
    stat?: Stat,
    pieceHint?: string,
  ): Promise<{ name: string; url: string; note: string; directUrl?: string; qr?: string }> {
    const volume = this.viewVolume();
    const unnamed = baseName(path) || DEFAULT_VOLUME_LABEL;
    if (!volume) return { name: unnamed, url: "", note: "Open your folders to share." };
    let file = stat;
    if (!file) {
      try {
        file = await volume.stat(path);
      } catch {
        return { name: unnamed, url: "", note: "This item doesn't have a link yet." };
      }
    }
    const catalog = loadCopyCatalog(this.scopeKey())[file.located || ""] ?? [];
    const serviceURLs = catalog.map((copy) => copy.serviceURL).filter(Boolean);
    const shareUrl = fileShareLink({
      name: file.name,
      cid: file.ipfs,
      pieceCid: file.located || file.pieceCid,
      importedCar: file.importedCar,
      serviceURLs,
      removalScheduled: this.removalScheduled(file),
      uploadComplete: true,
      encrypted: this.encrypted,
    });
    const pageUrl = shareUrl
      ? sharePageUrl(location.href, {
          name: file.name,
          ...(file.importedCar ? { direct: shareUrl } : { cid: file.ipfs }),
          ...(typeof file.size === "number" ? { size: file.size } : {}),
          owner: this.owner,
          chain: this.chain,
        })
      : undefined;
    const privateDir = file.type === "dir" && Boolean(privateFolderShareMaker());
    const privateUrl =
      file.type === "file" && privateShareMaker()
        ? await privateShareMaker()!(path, location.href).catch(() => undefined)
        : undefined;
    const publicFolderUrl =
      !privateUrl && !privateDir && file.type === "dir"
        ? folderShareLink({
            name: file.name,
            cid: file.ipfs,
            pieceCid: file.located || pieceHint || file.pieceCid,
            serviceURLs,
            removalScheduled: this.removalScheduled(file),
            uploadComplete: true,
            encrypted: this.encrypted,
          })
        : undefined;
    const folderPageUrl = publicFolderUrl
      ? sharePageUrl(location.href, {
          name: file.name,
          ...(file.ipfs ? { cid: file.ipfs } : { direct: publicFolderUrl }),
          owner: this.owner,
          chain: this.chain,
        })
      : undefined;
    const name = file.name || unnamed;
    if (privateUrl) return { name, url: privateUrl, note: "Only someone with this link can open it.", qr: qrSvg(privateUrl) };
    if (privateDir) return { name, url: "", note: "Share a file inside this folder. A folder link would include the whole folder's key." };
    if (folderPageUrl) return { name, url: folderPageUrl, ...(publicFolderUrl ? { directUrl: publicFolderUrl } : {}), note: "Anyone with the link can open it.", qr: qrSvg(folderPageUrl) };
    if (pageUrl && shareUrl) return { name, url: pageUrl, directUrl: shareUrl, note: "Anyone with the link can open it.", qr: qrSvg(pageUrl) };
    return { name, url: "", note: "This item doesn't have a link yet." };
  }

  /** Ctrl+Alt+L. Copies the same link the Share dialog shows. */
  private async copyLinks(paths: string[]): Promise<void> {
    const urls: string[] = [];
    for (const path of paths) {
      const shared = await this.sharePresentation(path);
      if (shared.url) urls.push(shared.url);
    }
    if (!urls.length) {
      this.toast("This item doesn't have a link yet.");
      this.render();
      return;
    }
    await this.copyText(urls.join("\n"), urls.length === 1 ? "Link copied" : "Links copied");
  }

  private async openShare(path: string): Promise<void> {
    const shared = await this.sharePresentation(path);
    this.fileMenu = false;
    this.context = null;
    this.share = { name: shared.name, url: shared.url, note: shared.note };
    this.render();
    this.root?.querySelector<HTMLElement>("[data-testid=copy-share], [data-action=close-share]")?.focus();
  }

  private fileActions(): NonNullable<ViewModel["fileActions"]> {
    const trashNav = this.nav === "trash" || this.selected.some((path) => isTrashPath(path));
    const one = this.selected.length === 1 ? this.entries.find((entry) => entry.path === this.selected[0]) : undefined;
    const place = this.selected.length === 0 && this.nav === "drive" && !isTrashPath(this.cwd);
    const nested = place && this.cwd !== "/";
    return {
      trash: trashNav,
      directory: one ? one.type === "dir" : true,
      starred: this.selected.length > 0 ? this.selected.every((path) => this.stars.has(path)) : nested && this.stars.has(this.cwd),
      canShare: !trashNav && (this.selected.length === 1 || place),
      count: this.selected.length,
      place,
      nested,
      offline: one ? this.offlinePaths.has(one.path) : false,
      pdf: Boolean(one && one.type === "file" && isPdfPath(one.name)),
    };
  }

  private async showDetails(path: string): Promise<void> {
    const volume = this.viewVolume();
    const real = this.volume;
    if (!volume || !real) return;
    const stat = await volume.stat(path);
    const history = await real.history(path);
    const head = await real.registry.head(real.owner, real.ns, real.key);
    let pieceCid = stat.pieceCid ?? "";
    if (!pieceCid) {
      const commits = await real.history();
      pieceCid = commits.at(-1)?.pieceCid ?? "";
    }
    const catalog = loadCopyCatalog(this.scopeKey())[stat.located || ""] ?? [];
    const shared = await this.sharePresentation(path, stat, pieceCid);
    const indexing = stat.ipfs ? indexingLabel(localIndexStore(this.scopeKey()).read()[stat.ipfs]) : undefined;
    let contains: string | undefined;
    if (stat.type === "dir") {
      let kids: { name: string }[] = [];
      try {
        kids = await volume.ls(stat.path);
      } catch (error) {
        if (!(error instanceof NotFoundError)) throw error;
      }
      const n = kids.filter((item) => !(stat.path === "/" && item.name === ".trash")).length;
      let bytes = 0;
      try {
        bytes = sumSizes((await this.walk(stat.path)).filter((item) => item.type === "file" && !isTrashPath(item.path)));
      } catch (error) {
        if (!(error instanceof NotFoundError)) throw error;
      }
      contains = `${n === 1 ? "1 item" : `${n} items`} · ${formatBytes(bytes)}`;
    }
    const openedAt = this.openedAt(stat.path);
    this.details = {
      stat,
      history,
      version: head.version,
      pieceCid,
      ...(contains ? { contains } : {}),
      ...(openedAt ? { openedAt } : {}),
      ...(this.descriptionOf(stat.path) ? { description: this.descriptionOf(stat.path) } : {}),
      ...(eventsForPath(this.fileEvents, stat.path).length ? { events: eventsForPath(this.fileEvents, stat.path) } : {}),
      ...(shared.url ? { shareUrl: shared.url, ...(shared.directUrl ? { directUrl: shared.directUrl } : {}), ...(shared.qr ? { qr: shared.qr } : {}) } : {}),
      copies: catalog.length || (stat.type === "file" ? DEFAULT_STORAGE_COPIES : 0),
      providers: catalog.map((copy) => copy.providerId),
      ...(indexing ? { indexing } : {}),
      previewable: stat.type === "file" && canPreviewName(stat.name, stat.ipfs, stat.importedCar),
    };
    this.render();
  }

  private toggleStar(paths: string[]): void {
    if (!paths.length) return;
    const stars = paths.map((path) => ({ path, on: this.stars.has(path) }));
    const clear = stars.every((item) => item.on);
    for (const path of paths) {
      if (clear) this.stars.delete(path);
      else this.stars.add(path);
    }
    this.writeStars();
    this.#lastUndo = { kind: "star", stars };
    if (this.nav === "starred") this.entries = this.entries.filter((entry) => this.stars.has(entry.path));
    this.toastAction(clear ? "Removed from Starred" : "Added to Starred", "undo-star", "Undo");
    this.render();
  }

  private undoStar(): void {
    const undo = this.#lastUndo?.kind === "star" ? this.#lastUndo : null;
    this.#lastUndo = null;
    this.toasts = this.toasts.filter((toast) => toast.action !== "undo-star");
    if (!undo) return;
    for (const item of undo.stars) {
      if (item.on) this.stars.add(item.path);
      else this.stars.delete(item.path);
    }
    this.writeStars();
    if (this.nav === "starred") this.entries = this.entries.filter((entry) => this.stars.has(entry.path));
    this.render();
  }

  private async openMove(paths: string[]): Promise<void> {
    const folders = [{ path: "/", label: DEFAULT_VOLUME_LABEL }];
    for (const entry of await this.walk("/")) {
      if (entry.type === "dir" && !isTrashPath(entry.path)) folders.push({ path: entry.path, label: entry.path });
    }
    const usable = folders.filter((folder) =>
      paths.every((path) => path !== folder.path && !folder.path.startsWith(`${path}/`) && parentPath(path) !== folder.path),
    );
    const choices = usable.length ? usable : folders;
    const remembered = readNamespacedStorage("fifolders:move-dest") ?? "";
    const dest = choices.some((folder) => folder.path === remembered) ? remembered : (choices[0]?.path ?? "/");
    this.dialog = {
      mode: "move",
      title: "Move to",
      submit: "Move",
      value: "",
      paths,
      dest,
      folders: choices,
    };
    this.render();
  }

  /** Drive's Move dialog can make the destination folder before the move. */
  private async addMoveFolder(): Promise<void> {
    const dialog = this.dialog;
    if (!dialog || dialog.mode !== "move") return;
    const name = this.root?.querySelector<HTMLInputElement>("[data-testid=move-new-name]")?.value.trim() ?? "";
    if (!name || name.includes("/") || name === "." || name === "..") {
      this.toast("Enter a folder name.");
      this.render();
      return;
    }
    const path = joinPath(dialog.dest || "/", name);
    dialog.folders = [...(dialog.folders ?? []).filter((folder) => folder.path !== path), { path, label: path }];
    dialog.dest = path;
    if (!this.staged.some((op) => op.op === "mkdir" && op.path === path)) await this.stage([{ op: "mkdir", path }]);
    else this.render();
  }

  private revokePreview(): void {
    revokePreviewUrls(this.preview);
    this.#enhancer.dispose();
    this.preview = null;
  }

  private onClick(event: MouseEvent): void {
    if (this.#suppressClick) {
      this.#suppressClick = false;
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    const target = event.target as HTMLElement | null;
    if (!target) return;
    const shareAnchor = target.closest<HTMLAnchorElement>("a[href]");
    if (shareAnchor && (shareAnchor.dataset.testid === "share-link" || shareAnchor.dataset.testid === "shared-open" || shareAnchor.dataset.testid === "gateway-preview")) {
      this.rememberShared(shareAnchor.href);
    }
    const actionEl = target.closest<HTMLElement>("[data-action]");
    const action = actionEl?.getAttribute("data-action") ?? "";
    if (action === "copy-take" || action === "copy-dismiss") {
      const id = actionEl?.getAttribute("data-copy-id") ?? "";
      const copy = loadCopies().find((item) => item.id === id);
      if (copy && action === "copy-take") {
        const target = copyTarget(copy);
        const name = target.path.slice(target.path.lastIndexOf("/") + 1);
        // No title: the path is the name (a version keeps the original's name; a side-by-side copy says whose it is).
        upsertOp(newOp({ id: "take:" + copy.id, kind: "fel-save", label: name, path: target.path, name, content: copy.content, stage: "saving" }));
        this.toast(target.mode === "version" ? `Saving ${copy.from}'s copy as the new version of “${name}”` : `Saving ${copy.from}'s copy as “${name}”`);
      }
      dropCopy(id);
      void this.queueRefresh();
      this.render();
      return;
    }
    if (action === "renew-session") {
      void this.renewFromBanner();
      return;
    }
    if (action === "connect-full-wallet") {
      this.preferFullWallet = true;
      this.onDisconnect?.();
      return;
    }
    if (action === "readonly-connect") {
      const connect = this.onConnect;
      if (connect) {
        void connect({ chain: this.chain, volumeName: this.volumeName, encrypt: this.encryptPref }).catch((error: unknown) => {
          this.toast(errorText(error));
          this.render();
        });
      }
      return;
    }
    if (
      action === "authorize" ||
      action === "fix-payments" ||
      action === "add-funds" ||
      action === "create-dataset" ||
      action === "create-private-dataset" ||
      action === "terminate-dataset" ||
      action === "refresh-session" ||
      action === "refund-session" ||
      action === "open-drive"
    ) {
      if (action === "terminate-dataset" && this.toolsMenu) {
        // Close the Tools pop-up so the confirmation is the only thing on screen.
        this.toolsMenu = false;
        this.render();
      }
      void this.enqueue(async () => {
        try {
          const visibility = action === "create-dataset"
            ? (actionEl?.closest(".setup-card, .tools-modal, [data-testid=account-menu], [data-testid=setup]") ?? this.root)?.querySelector<HTMLInputElement>("input[name=dataset-visibility]:checked")?.value
            : undefined;
          if (action === "create-dataset") setDatasetVisibilityChoice("private");
          await this.onSetupAction?.(action, action === "create-dataset" ? (visibility === "public" ? "public" : "private") : undefined);
        } catch (error) {
          const message = isSessionPermissionError(error) ? "Wallet session ended — reconnect from the Transaction log (1 signature)." : errorText(error);
          this.setupError = message;
          this.connectError = this.volume ? "" : message;
          if (isSessionPermissionError(error)) this.sessionPrompt = "expired";
          this.render();
        }
      });
      return;
    }
    const inMenu = Boolean(target.closest("[data-menu]"));
    if (!inMenu) {
      this.newMenu = false;
      this.context = null;
      if (action !== "account" && action !== "open-datasets") this.accountMenu = false;
      this.toolsMenu = false;
    }
    if (action === "toggle-drawer" || action === "close-drawer") {
      this.drawerOpen = action === "toggle-drawer" ? !this.drawerOpen : false;
      this.newMenu = false;
      this.context = null;
      this.accountMenu = false;
      this.toolsMenu = false;
      this.render();
      return;
    }
    if (action === "loose-more") {
      // Phones: Loose pieces (and UnixFS children) launch their actions from the same ⋮ sheet as files.
      const btn = actionEl;
      if (!btn) return;
      const cid = btn.dataset.cid || "";
      const path = btn.dataset.path || "";
      const name = btn.dataset.name || "Piece";
      const items: { action?: string; href?: string; icon: string; label: string; cid?: string; path?: string }[] = [];
      if (btn.dataset.download) {
        items.push(path
          ? { action: "loose-entry-download", icon: "download", label: "Download", cid, path }
          : { action: "loose-download", icon: "download", label: "Download", cid });
      }
      if (btn.dataset.adopt) items.push({ action: "loose-adopt", icon: "create_new_folder", label: "Add to folders", cid });
      if (btn.dataset.open) items.push({ action: "loose-open", icon: "open_in_new", label: "Open", cid });
      if (btn.dataset.gateway) items.push({ href: btn.dataset.gateway, icon: "travel_explore", label: "Gateway" });
      const box = btn.getBoundingClientRect();
      this.drawerOpen = false;
      this.context = { x: Math.max(8, box.right - 220), y: box.bottom, paths: [], target: cid, items, title: name };
      this.render();
      return;
    }
    if (action === "open-location") {
      const path = decodeURIComponent(actionEl?.dataset.path ?? "/");
      const select = actionEl?.dataset.select ? decodeURIComponent(actionEl.dataset.select) : "";
      this.details = null;
      const nav = isTrashPath(path) ? "trash" : "drive";
      void this.enqueue(async () => {
        await this.showPlace({ nav, cwd: path || "/" });
        if (!select || !this.entries.some((entry) => entry.path === select)) return;
        this.selected = [select];
        this.anchor = select;
        this.render();
        this.root?.querySelector<HTMLElement>(`[data-testid=entry][data-path="${encodeURIComponent(select)}"]`)?.scrollIntoView({ block: "nearest" });
      });
      return;
    }
    if (action === "open-where") {
      const path = decodeURIComponent(actionEl?.dataset.path ?? "");
      if (!path) return;
      const nav = isTrashPath(path) ? "trash" : "drive";
      void this.enqueue(() => this.showPlace({ nav, cwd: path }));
      return;
    }
    if (action === "storage-trash") {
      const row = actionEl?.closest<HTMLElement>("[data-testid=entry]");
      const path = row?.dataset.path ? decodeURIComponent(row.dataset.path) : "";
      if (!path || isTrashPath(path)) return;
      void this.enqueue(() => this.trashPaths([path]));
      return;
    }
    if (action === "row-star") {
      const row = actionEl?.closest<HTMLElement>("[data-testid=entry]");
      const path = row?.dataset.path ? decodeURIComponent(row.dataset.path) : "";
      if (!path || isTrashPath(path)) return;
      this.toggleStar([path]);
      return;
    }
    if (action === "row-more") {
      // Phones: the row's ⋮ opens the same actions as right-click, as a bottom sheet.
      const row = actionEl?.closest<HTMLElement>("[data-testid=entry]");
      const path = row?.dataset.path ? decodeURIComponent(row.dataset.path) : "";
      if (!path) return;
      if (!this.selected.includes(path)) {
        this.selected = [path];
        this.anchor = path;
      }
      const box = actionEl!.getBoundingClientRect();
      this.drawerOpen = false;
      this.context = { x: Math.max(8, box.right - 220), y: box.bottom, paths: [...this.selected], target: path };
      this.render();
      return;
    }
    if (this.drawerOpen && (action === "nav" || action === "tree-open" || action === "toggle-txlog" || action === "show-costs" || action === "new-toggle" || action === "account")) this.drawerOpen = false;
    if (action === "new-toggle") {
      this.newMenu = !this.newMenu;
      this.fileMenu = false;
      this.context = null;
      this.accountMenu = false;
      this.toolsMenu = false;
      this.render();
      return;
    }
    if (action === "file-toggle") {
      this.fileMenu = !this.fileMenu;
      this.newMenu = false;
      this.context = null;
      this.accountMenu = false;
      this.toolsMenu = false;
      this.render();
      return;
    }
    if (action === "open-datasets") {
      if (!this.accountMenu) this.refreshPanelOnOpen();
      this.accountMenu = true;
      this.newMenu = false;
      this.toasts = this.toasts.filter((toast) => toast.action !== "open-datasets");
      this.render();
      this.root?.querySelector("#wallet-datasets")?.scrollIntoView?.({ block: "nearest" });
      return;
    }
    if (action === "switch-dataset") {
      void this.switchDataset(actionEl?.dataset.id ?? "");
      return;
    }
    if (action === "account") {
      this.accountMenu = !this.accountMenu;
      if (this.accountMenu) this.refreshPanelOnOpen();
      this.toolsMenu = false;
      this.newMenu = false;
      this.render();
      return;
    }
    if (action === "export-controller") {
      this.toolsMenu = false;
      this.accountMenu = false;
      this.controllerExport = { expiry: DEFAULT_CONTROLLER_EXPIRY_ID, includeOwner: false, busy: false, error: "" };
      this.render();
      return;
    }
    if (action === "controller-cancel") {
      if (actionEl !== target && actionEl?.classList.contains("controller-backdrop")) return;
      if (this.controllerExport && !this.controllerExport.busy) {
        this.controllerExport = null;
        this.render();
      }
      return;
    }
    if (action === "controller-confirm") {
      void this.runControllerExport();
      return;
    }
    if (action === "open-tools") {
      this.toolsMenu = !this.toolsMenu;
      this.accountMenu = true;
      this.newMenu = false;
      this.render();
      return;
    }
    if (action === "tools-close") {
      if (actionEl !== target && actionEl?.classList.contains("tools-backdrop")) return;
      this.toolsMenu = false;
      this.render();
      return;
    }
    if (action === "costs-close") {
      if (actionEl !== target && actionEl?.classList.contains("costs-backdrop")) return;
      this.costsOpen = false;
      this.render();
      return;
    }
    if (action === "wallet-retry" || action === "wallet-cancel") {
      const prompt = walletPrompts().find((item) => String(item.id) === actionEl?.dataset.id);
      if (action === "wallet-retry") prompt?.retry();
      else prompt?.cancel();
      return;
    }
    if (action === "dismiss-activity") {
      const id = actionEl?.dataset.id ?? "";
      const op = loadOps().find((item) => item.id === id);
      if (op) dismissActivity(`${op.id}@${op.updated}`);
      dropOp(id);
      this.dismissRow(id);
      return;
    }
    if (action === "toggle-txlog") {
      this.txlogOpen = !this.txlogOpen;
      this.render();
      return;
    }
    if (action === "show-costs") {
      this.accountMenu = false;
      this.toolsMenu = false;
      this.newMenu = false;
      this.costsOpen = true;
      this.render();
      return;
    }
    if (action === "retry-load") {
      this.#loadSince = Date.now();
      this.#loadSlowShown = false;
      this.loadStep = "";
      this.loadState = "loading";
      this.loadError = "";
      this.render();
      if (!this.volume && this.onRetryLoad) void this.onRetryLoad();
      else void this.queueRefresh();
      return;
    }
    if (action === "retry-activity") {
      const id = actionEl?.dataset.id ?? "";
      void this.enqueue(() => this.retryOp(id));
      return;
    }
    if (action === "loose-download" || action === "loose-open") {
      const cid = actionEl?.dataset.cid ?? "";
      void this.enqueue(() => (action === "loose-download" ? this.downloadLoose(cid) : this.openLoose(cid)));
      return;
    }
    if (action === "cancel-download") {
      this.downloads.cancel(actionEl?.dataset.id ?? "");
      return;
    }
    if (action === "check-indexing") {
      const cid = actionEl?.dataset.cid ?? "";
      if (!cid) return;
      void this.enqueue(async () => {
        await runIndexingCheck(localIndexStore(this.scopeKey()), cid, this.indexProbe ?? (async () => false));
        if (this.details?.stat.ipfs === cid) await this.showDetails(this.details.stat.path);
      });
      return;
    }
    if (action === "chain") {
      // Network is fixed at build time (VITE_NETWORK); the toggle has been removed.
      return;
    }
    if (action === "clear-search") {
      this.clearAdvancedFilters();
      const search = this.root?.querySelector<HTMLInputElement>("input[data-testid=search]");
      if (search) search.value = "";
      void this.queueRefresh();
      return;
    }
    if (action === "advanced-open") {
      this.advancedOpen = true;
      this.render();
      return;
    }
    if (action === "advanced-close") {
      this.advancedOpen = false;
      this.render();
      return;
    }
    if (action === "back" || action === "forward") {
      void this.enqueue(() => (action === "back" ? this.goBack() : this.goForward()));
      return;
    }
    if (action === "shared-copy") {
      const url = decodeURIComponent(actionEl?.dataset.url ?? "");
      if (url) void this.copyText(url, "Link copied");
      return;
    }
    if (action === "shared-remove") {
      const url = decodeURIComponent(actionEl?.dataset.url ?? "");
      this.sharedLinks = dropShare(this.sharedLinks, url);
      this.queueSharedWrite();
      this.render();
      return;
    }
    if (action === "nav") {
      const nav = (actionEl?.dataset.nav ?? "drive") as NavId;
      // Switch views now; the listing fills in behind the queue.
      if (nav !== this.nav) {
        if (!this.#left) this.#left = this.place();
        this.nav = nav;
        this.selected = [];
        this.query = "";
        this.clearContentSearch();
        if (nav === "loose") {
          this.looseRows = [];
          this.looseProgress = "";
        }
        this.loadState = "loading";
        this.render();
      }
      void this.enqueue(() => this.setNav(nav));
      return;
    }
    if (action === "tree-toggle") {
      const path = decodeURIComponent(actionEl?.dataset.path ?? "");
      if (!path) return;
      if (this.#treeOpen.has(path)) this.#treeOpen.delete(path);
      else this.#treeOpen.add(path);
      this.render();
      return;
    }
    if (action === "tree-open") {
      const path = decodeURIComponent(actionEl?.dataset.path ?? "");
      if (!path) return;
      this.#treeOpen.add(path);
      // A new folder is listed before its mkdir is on the draft. Replay staged changes so opening it can list.
      void this.enqueue(async () => {
        if (this.staged.some((op) => op.op === "mkdir")) await this.rebuildDraft();
        await this.openPath(path);
      });
      return;
    }
    if (action === "crumb") {
      const path = decodeURIComponent(actionEl?.dataset.path ?? "");
      if (!path) return;
      const nav = path === TRASH_PATH || path.startsWith(`${TRASH_PATH}/`) ? "trash" : "drive";
      void this.enqueue(() => this.showPlace({ nav, cwd: path }));
      return;
    }
if (action === "empty-trash") {
      this.dialog = {
        mode: "empty-trash",
        title: "Empty trash?",
        submit: "Empty trash",
        value: "",
        note: "Everything in trash will be deleted forever.",
      };
      this.render();
      return;
    }
    if (action === "type-filter") {
      const next = actionEl?.dataset.type ?? "";
      this.typeFilter = (TYPE_FILTERS as readonly string[]).includes(next) ? (next as TypeFilter) : "";
      void this.refresh();
      return;
    }
    if (action === "modified-filter") {
      const next = actionEl?.dataset.modified ?? "";
      this.modifiedFilter = next === "today" || next === "week" || next === "month" ? next : "";
      void this.refresh();
      return;
    }
    if (action === "location-filter") {
      this.locationFilter = actionEl?.dataset.location === "folder" ? "folder" : "";
      void this.refresh();
      return;
    }
    if (action === "select-all") {
      const paths = this.entries.map((entry) => entry.path);
      const all = paths.length > 0 && paths.every((path) => this.selected.includes(path));
      this.selected = all ? [] : paths;
      this.anchor = this.selected.at(-1) ?? null;
      this.paintSelection();
      return;
    }
    if (action === "view-list" || action === "view-grid") {
      this.view = action === "view-grid" ? "grid" : "list";
      writeNamespacedStorage("fifolders:view", this.view);
      this.render();
      return;
    }
    if (action === "sort-dir") {
      if (this.nav === "storage") {
        const sort = this.#storageSort ?? { key: "size" as const, dir: -1 as const };
        this.#storageSort = { key: sort.key, dir: sort.dir === 1 ? -1 : 1 };
      } else {
        this.sortDir = this.sortDir === 1 ? -1 : 1;
        this.rememberSort();
      }
      void this.queueRefresh();
      return;
    }
    if (action === "folders-on-top") {
      this.foldersFirst = !this.foldersFirst;
      writeNamespacedStorage("fifolders:folders-top", this.foldersFirst ? "1" : "0");
      void this.queueRefresh();
      return;
    }
    if (action === "offline-filter") {
      this.offlineOnly = !this.offlineOnly;
      void this.queueRefresh();
      return;
    }
    if (action === "sort") {
      const key = (actionEl?.dataset.sort ?? "name") as SortKey;
      this.applySort(key);
      void this.queueRefresh();
      return;
    }
    if (action === "upload-file" || action === "upload-folder" || action === "upload-camera") {
      this.newMenu = false;
      this.context = null;
      this.render();
      this.pickFiles(action === "upload-folder", action === "upload-camera");
      return;
    }
    if (action === "new-folder") {
      this.newMenu = false;
      this.context = null;
      this.dialog = { mode: "new-folder", title: "New folder", submit: "Create", value: "" };
      this.render();
      return;
    }
    if (action === "new-felarumi" || action === "new-felanumio" || action === "new-feladeck" || action === "new-felaboard") {
      this.newMenu = false;
      // No name prompt: the editor's title names the file once it saves.
      const kind: FelKind = action === "new-felanumio" ? "felanumio" : action === "new-feladeck" ? "feladeck" : action === "new-felaboard" ? "felaboard" : "felarumi";
      this.openNewFel(kind, defaultFelTitle(kind));
      return;
    }
    if (action === "new-template") {
      void this.createTemplate(actionEl?.dataset.template ?? "");
      return;
    }
    if (action === "close-dialog") {
      this.dialog = null;
      this.render();
      return;
    }
    if (action === "move-new-folder") {
      void this.addMoveFolder();
      return;
    }
    if (action === "retry-open") {
      const path = actionEl?.dataset.path ?? "";
      this.revokePreview();
      this.preview = null;
      this.render();
      if (path) this.openNow(path);
      return;
    }
    if (action === "preview-html-render" || action === "preview-html-source") {
      const preview = this.preview;
      if (preview?.kind === "html" && preview.bytes) {
        if (action === "preview-html-render" && !preview.renderUrl) {
          preview.renderUrl = htmlRenderUrl(preview.bytes);
          preview.urls = [...(preview.urls ?? []), preview.renderUrl];
        } else if (action === "preview-html-source" && preview.renderUrl) {
          URL.revokeObjectURL(preview.renderUrl);
          preview.urls = (preview.urls ?? []).filter((url) => url !== preview.renderUrl);
          delete preview.renderUrl;
        }
        this.render();
      }
      return;
    }
    if (action === "close-preview") {
      this.#previewPath = "";
      this.revokePreview();
      this.render();
      return;
    }
    if (action === "preview-prev" || action === "preview-next") {
      this.stepPreview(action === "preview-next" ? 1 : -1);
      return;
    }
    if (action === "preview-zoom") {
      this.zoomPreview(actionEl?.dataset.dir === "out" ? -1 : 1);
      return;
    }
    if (action === "preview-rotate") {
      const preview = this.preview;
      if (!preview || preview.kind !== "image" || preview.loading || preview.unavailable) return;
      this.preview = { ...preview, rotation: ((preview.rotation ?? 0) + 90) % 360 };
      this.render();
      return;
    }
    if (action === "preview-fullscreen") {
      const panel = this.root?.querySelector<HTMLElement>(".preview");
      if (!panel) return;
      const doc = panel.ownerDocument;
      if (doc.fullscreenElement) void doc.exitFullscreen();
      else void panel.requestFullscreen();
      return;
    }
    if (action === "playback-rate") {
      const chosen = actionEl?.dataset.rate ?? "";
      const rate = Number(chosen);
      const media = this.root?.querySelector<HTMLMediaElement>("audio[data-testid=preview-audio], video[data-testid=preview-video]");
      if (!media || !Number.isFinite(rate) || rate <= 0) return;
      media.playbackRate = rate;
      actionEl?.closest("[data-testid=rate-bar]")?.querySelectorAll<HTMLButtonElement>("[data-action=playback-rate]").forEach((button) => {
        button.setAttribute("aria-pressed", button.dataset.rate === chosen ? "true" : "false");
      });
      return;
    }
    if (action === "pdf-prev" || action === "pdf-next") {
      const preview = this.preview;
      if (!preview || preview.kind !== "pdf" || !preview.pdfPages) return;
      const page = preview.pdfPage ?? 1;
      const next = action === "pdf-prev" ? Math.max(1, page - 1) : Math.min(preview.pdfPages, page + 1);
      if (next === page) return;
      this.preview = { ...preview, pdfPage: next };
      this.render();
      return;
    }
    if (action === "preview-print") {
      this.printPreview();
      return;
    }
    if (action === "preview-copy") {
      const text = this.preview?.text;
      if (text !== undefined) void this.copyText(text, "Text copied");
      return;
    }
    if (action === "preview-tab") {
      const path = this.#previewPath;
      if (path) void this.openInNewTab(path);
      return;
    }
    if (action === "annotate-sign") {
      const path = this.#previewPath || (this.selected.length === 1 ? this.selected[0]! : "");
      const entry = path ? this.entries.find((item) => item.path === path) : undefined;
      if (entry && isPdfPath(entry.name)) this.openPdf(entry);
      this.render();
      return;
    }
    if (action === "details-toggle") {
      const path = this.selected.length === 1 ? this.selected[0]! : this.selected.length === 0 && this.nav === "drive" && !isTrashPath(this.cwd) ? this.cwd || "/" : "";
      if (this.details && (!path || this.details.stat.path === path)) {
        this.details = null;
        this.render();
        return;
      }
      if (!path) {
        this.toast("Select one item to see details.");
        this.render();
        return;
      }
      this.runRead(() => this.showDetails(path));
      return;
    }
    if (action === "star-details") {
      const path = this.details?.stat.path ?? "";
      if (!path || path === "/" || isTrashPath(path)) return;
      this.toggleStar([path]);
      return;
    }
    if (action === "link-details") {
      const path = this.details?.stat.path ?? "";
      if (!path || path === "/" || isTrashPath(path)) return;
      void this.copyLinks([path]);
      return;
    }
    if (action === "download-details") {
      const path = this.details?.stat.path ?? "";
      if (!path || this.mainnetBlocked) return;
      void this.enqueue(() => this.downloadPaths([path]));
      return;
    }
    if (action === "toggle-offline" && target.closest("[data-testid=details]")) {
      const path = this.details?.stat.path ?? "";
      if (!path || this.details?.stat.type === "dir") return;
      this.runRead(() => this.toggleOffline(path));
      return;
    }
    if (action === "rename-details") {
      const path = this.details?.stat.path ?? "";
      if (!path || isTrashPath(path) || this.mainnetBlocked) return;
      this.dialog = { mode: "rename", title: "Rename", submit: "Rename", value: baseName(path), path };
      this.render();
      return;
    }
    if (action === "close-details") {
      this.details = null;
      this.render();
      return;
    }
    if (action === "close-share" || (this.share && target.closest("[data-testid=share-dialog]") && !target.closest(".dialog"))) {
      this.share = null;
      this.render();
      return;
    }
    if (action === "close-shortcuts" || (this.shortcutsOpen && target.closest("[data-testid=shortcuts-dialog]") && !target.closest(".dialog"))) {
      this.shortcutsOpen = false;
      this.render();
      return;
    }
    if (action === "toggle-uploads") {
      const open = this.root?.querySelector("[data-testid=toggle-uploads]")?.getAttribute("aria-expanded") === "true";
      this.uploadsOpen = !open;
      this.render();
      return;
    }
    if (action === "dismiss-uploads") {
      this.uploads = [];
      this.downloads.finished = [];
      this.downloads.error = null;
      this.render();
      return;
    }
    if (action === "open-upload") {
      const path = decodeURIComponent(actionEl?.dataset.path ?? "");
      if (path) this.openNow(path);
      return;
    }
    if (action === "open-download") {
      const path = decodeURIComponent(actionEl?.dataset.path ?? "");
      if (path) this.openNow(path);
      return;
    }
    if (action === "loose-adopt" || action === "loose-adopt-folder" || action === "loose-adopt-all") {
      const drive = this.looseRows.filter((row) => row.origin === "drive");
      const picked =
        action === "loose-adopt"
          ? drive.filter((row) => row.pieceCid === actionEl?.dataset.cid)
          : action === "loose-adopt-folder"
            ? drive.filter((row) => (row.folder ?? "") === (actionEl?.dataset.folder ?? ""))
            : drive;
      this.openAdopt(picked.map((row) => row.pieceCid));
      return;
    }
    if (action === "loose-expand") {
      const cid = actionEl?.dataset.cid ?? "";
      if (this.looseExpanded.has(cid)) this.looseExpanded.delete(cid);
      else this.looseExpanded.add(cid);
      this.render();
      return;
    }
    if (action === "loose-entry-download") {
      const piece = this.looseRows.find((item) => item.pieceCid === actionEl?.dataset.cid);
      const path = actionEl?.dataset.path ?? "";
      if (!piece) return;
      try {
        const bytes = directoryFile(piece, path);
        const name = path.split("/").pop() || "file";
        this.downloadBytes(bytes, name, sniffMime(name, bytes));
      } catch (error) {
        this.toast(errorText(error));
        this.render();
      }
      return;
    }
    if (action === "undo-trash") {
      this.undoTrash();
      return;
    }
    if (action === "undo-move") {
      this.undoMove();
      return;
    }
    if (action === "undo-star") {
      this.undoStar();
      return;
    }
    if (action === "dismiss-toast") {
      const id = actionEl?.dataset.id;
      this.toasts = this.toasts.filter((toast) => toast.id !== id);
      this.render();
      return;
    }
    if (action === "save-changes") {
      saveTrace("save.click");
      void this.enqueue(() => this.saveStaged());
      return;
    }
    if (action === "discard-changes") {
      void this.enqueue(() => this.discardStaged());
      return;
    }
    if (action === "disconnect") {
      this.volume = null;
      this.owner = "";
      this.encrypted = false;
      this.accountMenu = false;
      this.toolsMenu = false;
      this.details = null;
      this.onDisconnect?.();
      this.render();
      return;
    }
    if (action === "copy-cid" && this.details?.pieceCid) {
      void this.enqueue(() => this.copyText(this.details!.pieceCid));
      return;
    }
    if ((action === "copy-share" && this.details?.shareUrl) || (action === "copy-share-dialog" && this.share?.url)) {
      const url = action === "copy-share" ? this.details!.shareUrl! : this.share!.url;
      void this.copyText(url, "Link copied");
      return;
    }
    if (this.fileMenu && target.closest("[data-menu=file]") && action) {
      this.runFileAction(action);
      return;
    }
    if (target.closest("[data-testid=selection-bar]") && action) {
      this.runFileAction(action);
      return;
    }
    if (this.context && action === "folder-color") {
      const id = actionEl?.dataset.color ?? "";
      const path = this.context.target;
      if (folderColorHex(id)) this.folderColors[path] = id;
      else delete this.folderColors[path];
      this.writeColors();
      this.context = null;
      this.render();
      return;
    }
    if (this.context && action) {
      const paths = this.context.paths;
      const targetPath = this.context.target;
      const target = this.entries.find((entry) => entry.path === targetPath);
      this.context = null;
      if (action === "open" && target && felKind(target.name)) {
        this.openFel(target);
        this.render();
        return;
      }
      if (action === "annotate-sign" && target && isPdfPath(target.name)) {
        this.openPdf(target);
        this.render();
        return;
      }
      // Reads never wait behind the write queue (a pending wallet setup or save can hold it for minutes).
      if (action === "versions" || action === "details" || action === "download" || action === "share" || action === "open-tab" || action === "copy-name" || action === "copy-path" || action === "copy-link" || action === "add-shortcut" || action === "toggle-offline") this.runRead(() => this.runContext(action, paths, targetPath));
      else void this.enqueue(() => this.runContext(action, paths, targetPath));
      return;
    }
    const entry = target.closest<HTMLElement>("[data-testid=entry]");
    if (entry?.dataset.path) {
      const path = decodeURIComponent(entry.dataset.path);
      // Touch (Drive's mobile app): a tap opens the file or folder; long-press or ⋮ selects and shows actions.
      // With several rows already selected (long-press), taps keep toggling the selection instead.
      if ((event as PointerEvent).pointerType === "touch" && !event.shiftKey && this.selected.filter((p) => p !== path).length === 0) {
        this.selected = [path];
        this.anchor = path;
        this.paintSelection();
        this.onDblClick(event);
        return;
      }
      if ((event as PointerEvent).pointerType === "touch" && this.selected.length > 1) {
        this.selected = this.selected.includes(path) ? this.selected.filter((p) => p !== path) : [...this.selected, path];
        this.anchor = path;
        this.paintSelection();
        return;
      }
      const wasOnly = this.selected.length === 1 && this.selected[0] === path;
      const next = applySelection({
        ordered: this.entries.map((item) => item.path),
        selected: this.selected,
        anchor: this.anchor,
        path,
        shift: event.shiftKey,
        toggle: event.ctrlKey || event.metaKey,
      });
      this.selected = next.selected;
      this.anchor = next.anchor;
      this.paintSelection();
      const nameHit = Boolean(target.closest(".name")) && !target.closest("button, a");
      if (
        wasOnly &&
        nameHit &&
        event.detail === 1 &&
        !event.shiftKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        !isTrashPath(path) &&
        !this.mainnetBlocked
      ) this.armRename(path);
      else this.clearRename();
      return;
    }
    if (
      target.closest("[data-testid=browser]") &&
      !target.closest("button, a, input, select, textarea, label, [data-menu], [data-testid=entry]") &&
      this.selected.length
    ) {
      this.selected = [];
      this.anchor = null;
      this.paintSelection();
    }
  }

  private paintSelection(): void {
    const selected = new Set(this.selected);
    const last = this.selected.at(-1);
    const rows = [...this.root?.querySelectorAll<HTMLElement>("[data-testid=entry]") ?? []];
    rows.forEach((node, index) => {
      const path = decodeURIComponent(node.dataset.path ?? "");
      const value = selected.has(path) ? "true" : "false";
      node.dataset.selected = value;
      node.setAttribute("aria-selected", value);
      const tab = (this.selected.length ? last === path : index === 0) ? "0" : "-1";
      node.setAttribute("tabindex", tab);
    });
    this.paintCount();
  }

  private place(): { nav: NavId; cwd: string } {
    const cwd = this.nav === "trash" ? (this.cwd.startsWith(TRASH_PATH) ? this.cwd : TRASH_PATH) : this.cwd || "/";
    return { nav: this.nav, cwd };
  }

  /** Open a folder or a place, and remember the one we left so Back can return. */
  private async showPlace(next: { nav: NavId; cwd: string }): Promise<void> {
    const before = this.#left ?? this.place();
    this.#left = null;
    if (!this.#skipHistory && (before.nav !== next.nav || before.cwd !== next.cwd)) {
      this.#past.push(before);
      if (this.#past.length > 50) this.#past.shift();
      this.#future = [];
    }
    this.nav = next.nav;
    this.cwd = next.cwd;
    this.selected = [];
    this.anchor = null;
    this.query = "";
    this.clearContentSearch();
    await this.refresh();
  }

  private async goBack(): Promise<void> {
    const prev = this.#past.pop();
    if (!prev) return;
    this.#future.push(this.place());
    this.#skipHistory = true;
    try {
      await this.showPlace(prev);
    } finally {
      this.#skipHistory = false;
    }
  }

  private async goForward(): Promise<void> {
    const next = this.#future.pop();
    if (!next) return;
    this.#past.push(this.place());
    this.#skipHistory = true;
    try {
      await this.showPlace(next);
    } finally {
      this.#skipHistory = false;
    }
  }

  private async setNav(nav: NavId): Promise<void> {
    let cwd = this.cwd || "/";
    if (nav === "trash") cwd = TRASH_PATH;
    else if (nav === "drive" && isTrashPath(cwd)) cwd = "/";
    await this.showPlace({ nav, cwd });
  }

  private applySort(key: SortKey): void {
    if (this.nav === "storage") {
      const sort = this.#storageSort ?? { key: "size" as const, dir: -1 as const };
      this.#storageSort = sort.key === key ? { key, dir: sort.dir === 1 ? -1 : 1 } : { key, dir: defaultSortDir(key) };
      return;
    }
    if (this.sortKey === key) this.sortDir = this.sortDir === 1 ? -1 : 1;
    else {
      this.sortKey = key;
      this.sortDir = defaultSortDir(key);
    }
    this.rememberSort();
  }

  private rememberSort(): void {
    writeNamespacedStorage("fifolders:sort", `${this.sortKey}:${this.sortDir}`);
  }

  private noteOpened(path: string): void {
    if (!this.#openedLoaded) this.loadOpened();
    this.#opened.set(path, Date.now());
    const saved: Record<string, number> = {};
    for (const [key, at] of this.#opened) saved[key] = at;
    writeNamespacedStorage("fifolders:opened", JSON.stringify(saved));
    if (this.sortKey === "opened") this.entries = this.order(this.entries);
  }

  private mapOpened(from: string, to: string): void {
    if (!this.#openedLoaded) this.loadOpened();
    let changed = false;
    const next = new Map<string, number>();
    for (const [path, at] of this.#opened) {
      const mapped = remap(path, from, to);
      if (mapped !== path) changed = true;
      next.set(mapped, at);
    }
    if (!changed) return;
    this.#opened = next;
    const saved: Record<string, number> = {};
    for (const [path, at] of next) saved[path] = at;
    writeNamespacedStorage("fifolders:opened", JSON.stringify(saved));
  }

  #openedLoaded = false;
  #desc = new Map<string, string>();
  #descLoaded = false;

  private descriptionOf(path: string): string {
    this.loadDesc();
    return this.#desc.get(path) ?? "";
  }

  private setDescription(path: string, text: string): void {
    if (!path) return;
    this.loadDesc();
    const next = text.slice(0, 2000);
    if (!next) this.#desc.delete(path);
    else this.#desc.set(path, next);
    this.writeDesc();
  }

  private forgetDescription(path: string): void {
    this.loadDesc();
    let changed = false;
    for (const key of [...this.#desc.keys()]) {
      if (key === path || key.startsWith(`${path}/`)) {
        this.#desc.delete(key);
        changed = true;
      }
    }
    if (changed) this.writeDesc();
  }

  /** Keeps a description attached when its file or folder is renamed or moved. */
  private mapDesc(from: string, to: string): void {
    this.loadDesc();
    let changed = false;
    const next = new Map<string, string>();
    for (const [path, text] of this.#desc) {
      const mapped = remap(path, from, to);
      if (mapped !== path) changed = true;
      next.set(mapped, text);
    }
    if (!changed) return;
    this.#desc = next;
    this.writeDesc();
  }

  private loadDesc(): void {
    if (this.#descLoaded) return;
    this.#descLoaded = true;
    const raw = readNamespacedStorage("fifolders:desc");
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      for (const [path, text] of Object.entries(parsed)) {
        if (typeof text === "string" && text) this.#desc.set(path, text.slice(0, 2000));
      }
    } catch {
      /* a bad value just means nothing was described */
    }
  }

  private writeDesc(): void {
    const saved: Record<string, string> = {};
    for (const [path, text] of this.#desc) saved[path] = text;
    writeNamespacedStorage("fifolders:desc", JSON.stringify(saved));
  }


  private openedAt(path: string): number {
    if (!this.#openedLoaded) this.loadOpened();
    return this.#opened.get(path) ?? 0;
  }

  private loadOpened(): void {
    this.#openedLoaded = true;
    const raw = readNamespacedStorage("fifolders:opened");
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      for (const [path, at] of Object.entries(parsed)) {
        if (typeof at === "number" && Number.isFinite(at)) this.#opened.set(path, at);
      }
    } catch {
      /* a bad value just means nothing has been opened */
    }
  }

  private runFileAction(action: string): void {
    const actions = this.fileActions();
    const nestedOnly = action === "rename" || action === "move" || action === "copy" || action === "star" || action === "trash";
    const onFolder = this.selected.length === 0 && actions.place && (!nestedOnly || actions.nested);
    const paths = onFolder ? [this.cwd || "/"] : [...this.selected];
    const target = paths[0] ?? "";
    this.fileMenu = false;
    if (!target) {
      this.render();
      return;
    }
    const entry = this.entries.find((item) => item.path === target);
    if (action === "open" && entry && felKind(entry.name)) {
      this.openFel(entry);
      this.render();
      return;
    }
    if (action === "annotate-sign" && entry && isPdfPath(entry.name)) {
      this.openPdf(entry);
      this.render();
      return;
    }
    if (action === "versions" || action === "details" || action === "download" || action === "share" || action === "open-tab" || action === "copy-name" || action === "copy-path" || action === "copy-link" || action === "add-shortcut" || action === "toggle-offline") {
      this.runRead(() => this.runContext(action, paths, target));
      return;
    }
    void this.enqueue(() => this.runContext(action, paths, target));
  }

  private async runContext(action: string, paths: string[], target: string): Promise<void> {
    if (action === "open" || action === "open-tab") {
      const linked = this.shortcutTarget(target) || target;
      if (action === "open-tab") return this.openInNewTab(linked);
      return this.openPath(linked);
    }
    if (action === "share") return this.openShare(target);
    if (action === "download") return this.downloadPaths(paths.length ? paths : [target]);
    if (action === "toggle-offline") return this.toggleOffline(target);
    if (action === "rename") {
      this.dialog = { mode: "rename", title: "Rename", submit: "Rename", value: baseName(target), path: target };
      this.render();
      return;
    }
    if (action === "move") return this.openMove(paths);
    if (action === "copy") return this.makeCopies(paths);
    if (action === "copy-name") {
      const names = (paths.length ? paths : [target]).map((path) => baseName(path)).filter(Boolean);
      if (names.length) await this.copyText(names.join("\n"), names.length === 1 ? "Name copied" : "Names copied");
      return;
    }
    if (action === "copy-path") {
      const labels = (paths.length ? paths : [target]).map(placeLabel).filter(Boolean);
      if (labels.length) await this.copyText(labels.join("\n"), labels.length === 1 ? "Path copied" : "Paths copied");
      return;
    }
    if (action === "add-shortcut") {
      const linkTarget = (paths.length === 1 ? paths[0] : target) ?? "";
      if (!linkTarget || this.shortcutTarget(linkTarget)) return;
      this.context = null;
      this.fileMenu = false;
      this.dialog = { mode: "shortcut", title: "Add shortcut", submit: "Add", value: "/", path: linkTarget, note: "The shortcut appears in this folder. / is the top folder." };
      this.render();
      return;
    }
    if (action === "copy-link") return this.copyLinks(paths.length ? paths : [target]);
    if (action === "star") {
      this.toggleStar(paths);
      return;
    }
    if (action === "trash") {
      const chosen = paths.length ? paths : target ? [target] : [];
      const links = chosen.filter((path) => this.shortcutTarget(path));
      if (links.length) {
        this.folderShortcuts = dropShortcuts(this.folderShortcuts, links);
        this.writeShortcuts();
        this.context = null;
        if (links.length === chosen.length) {
          void this.queueRefresh();
          return;
        }
      }
      return this.trashPaths(chosen.filter((path) => !this.shortcutTarget(path)));
    }
    if (action === "restore") return this.restorePaths(paths);
    if (action === "delete-forever") return this.deleteForever(paths);
    if (action === "details") return this.showDetails(target);
    if (action === "versions") return this.manageVersions(target);
  }

  /** Drive's "Manage versions": committed versions of one file; download any, restore an older one as a new version. */
  private async manageVersions(path: string): Promise<void> {
    const real = this.volume;
    if (!real) return;
    const name = baseName(path);
    const doc = this.root?.ownerDocument ?? document;
    const idle = { download: async () => undefined, restore: async () => undefined, preview: async () => undefined, compare: async () => undefined };
    // Reading history walks committed roots on Filecoin and can take a while: open at once with a loading row.
    showVersions(doc, name, null, idle);
    const open = () => doc.querySelector("[data-testid=versions-dialog]") !== null;
    let history: Awaited<ReturnType<typeof real.history>>;
    try {
      history = (await real.history(path)).filter((entry) => entry.change !== "removed").reverse();
    } catch (error) {
      if (open()) showVersions(doc, name, [], idle, `Couldn't load versions: ${friendlyError(error instanceof Error ? error.message : String(error))}`);
      return;
    }
    if (!open()) return; // closed while loading
    const when = (ts: number) => (ts ? new Date(ts * (ts < 10_000_000_000 ? 1000 : 1)).toLocaleString() : "Unknown time");
    showVersions(
      doc,
      name,
      history.map((entry, index) => ({ label: `Version ${history.length - index}`, when: when(entry.timestamp), current: index === 0 })),
      {
        download: async (index) => {
          const bytes = await real.getAt(history[index]!.pieceCid, path);
          saveBytes(bytes, name, guessMime(name, ""));
        },
        preview: async (index) => {
          const bytes = await real.getAt(history[index]!.pieceCid, path);
          this.preview = buildPreview(name, guessMime(name, ""), bytes);
          this.render();
        },
        compare: async (index) => {
          const older = await real.getAt(history[index]!.pieceCid, path);
          const current = await real.getAt(history[0]!.pieceCid, path);
          if (looksBinary(older) || looksBinary(current)) {
            this.toast("This file can't be compared as text.");
            this.render();
            return;
          }
          const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
          this.preview = { name, kind: "text", diff: lineDiff(decode(older), decode(current)) };
          this.render();
        },
        restore: async (index) => {
          const bytes = await real.getAt(history[index]!.pieceCid, path);
          await this.enqueue(() => this.stage([{ op: "put", path, bytes: bytesToB64(bytes), mime: guessMime(name, "") }], { autosave: true }));
          this.noteFileEvent(path, "version");
          this.toast(`Restored version ${history.length - index} of “${name}”`);
          this.render();
        },
      },
    );
  }

  /** Drive: click a selected name again to rename. A double-click opens instead. */
  private armRename(path: string): void {
    this.clearRename();
    this.#renameTimer = window.setTimeout(() => {
      this.#renameTimer = 0;
      if (this.selected.length !== 1 || this.selected[0] !== path) return;
      if (this.dialog || this.context || this.preview || this.mainnetBlocked || isTrashPath(path)) return;
      this.dialog = { mode: "rename", title: "Rename", submit: "Rename", value: baseName(path), path };
      this.render();
    }, 500);
  }

  private clearRename(): void {
    if (!this.#renameTimer) return;
    window.clearTimeout(this.#renameTimer);
    this.#renameTimer = 0;
  }

  private onDblClick(event: MouseEvent): void {
    this.clearRename();
    const crumb = (event.target as HTMLElement | null)?.closest<HTMLElement>("[data-testid=breadcrumb][data-current=true]");
    if (crumb) {
      if (this.nav === "drive" && this.cwd !== "/" && !isTrashPath(this.cwd) && this.volume && !this.mainnetBlocked) {
        void this.runContext("rename", [this.cwd], this.cwd);
      }
      return;
    }
    const entry = (event.target as HTMLElement | null)?.closest<HTMLElement>("[data-testid=entry]");
    if (!entry?.dataset.path) return;
    const path = decodeURIComponent(entry.dataset.path);
    const stat = this.entries.find((item) => item.path === path);
    if (stat && felKind(stat.name)) {
      this.openFel(stat);
      return;
    }
    // Open at once: a read must not wait behind a slow save or load in the write queue.
    this.openNow(path);
  }

  /** Right-click or a held touch on the open folder's name. */
  private openCurrentMenu(x: number, y: number): boolean {
    if (this.nav !== "drive" || this.cwd === "/" || isTrashPath(this.cwd) || this.mainnetBlocked) return false;
    this.newMenu = false;
    this.fileMenu = false;
    this.accountMenu = false;
    this.toolsMenu = false;
    this.context = {
      x: Math.max(8, Math.min(x, window.innerWidth - 220)),
      y: Math.max(8, Math.min(y, window.innerHeight - 160)),
      paths: [this.cwd],
      target: this.cwd,
    };
    this.render();
    return true;
  }

  private onContextMenu(event: MouseEvent): void {
    const target = event.target as HTMLElement | null;
    const here = target?.closest<HTMLElement>("[data-testid=breadcrumb][data-current=true]");
    if (here && this.openCurrentMenu(event.clientX, event.clientY)) {
      event.preventDefault();
      return;
    }
    const entry = target?.closest<HTMLElement>("[data-testid=entry]");
    if (!entry?.dataset.path) {
      const browser = target?.closest("[data-testid=browser]");
      if (!browser) return;
      event.preventDefault();
      if (target?.closest("button, a, input, select, textarea, label, [data-menu]")) return;
      if (this.nav !== "drive" || isTrashPath(this.cwd) || this.mainnetBlocked) return;
      this.newMenu = false;
      this.fileMenu = false;
      this.accountMenu = false;
      this.toolsMenu = false;
      this.context = {
        x: Math.max(8, Math.min(event.clientX, window.innerWidth - 220)),
        y: Math.max(8, Math.min(event.clientY, window.innerHeight - 148)),
        paths: [],
        target: "",
        items: [
          { action: "new-folder", icon: "create_new_folder", label: "New folder" },
          { action: "upload-file", icon: "upload_file", label: "File upload" },
          { action: "upload-folder", icon: "drive_folder_upload", label: "Folder upload" },
        ],
      };
      this.render();
      return;
    }
    event.preventDefault();
    this.openContextFor(entry, event.clientX, event.clientY);
  }

  lastPointer: { type: string; x: number; y: number } = { type: "", x: 0, y: 0 };

  private openContextFor(entry: HTMLElement, x: number, y: number): void {
    const path = decodeURIComponent(entry.dataset.path ?? "");
    if (!this.selected.includes(path)) {
      this.selected = [path];
      this.anchor = path;
    }
    this.newMenu = false;
    this.fileMenu = false;
    this.accountMenu = false;
      this.toolsMenu = false;
    this.context = { x, y, paths: [...this.selected], target: path };
    this.render();
  }

  /** Confirm pressed: authorize a fresh key, download the bundle, drop it. The bundle is never stored or logged. */
  private async runControllerExport(): Promise<void> {
    const state = this.controllerExport;
    if (!state || state.busy) return;
    if (!this.onExportController) {
      state.error = "Export LimitedController is not available for this account.";
      this.render();
      return;
    }
    state.busy = true;
    state.error = "";
    this.render();
    try {
      let bundle: LimitedControllerBundle | null = await this.onExportController({ expirySeconds: expirySecondsFor(state.expiry), includeOwner: state.includeOwner });
      downloadControllerBundle(bundle);
      bundle = null;
      this.controllerExport = null;
      this.toast("Controller file downloaded. Keep it private: anyone with it can change these folders until it expires.");
    } catch (error) {
      state.busy = false;
      state.error = errorText(error);
    }
    this.render();
  }

  private onChange(event: Event): void {
    const target = event.target as HTMLInputElement | HTMLSelectElement | null;
    if (!target) return;
    if (this.controllerExport && !this.controllerExport.busy) {
      if (target instanceof HTMLSelectElement && target.name === "controller-expiry") {
        this.controllerExport.expiry = target.value;
        return;
      }
      if (target instanceof HTMLInputElement && target.name === "controller-owner") {
        this.controllerExport.includeOwner = target.checked;
        this.render();
        return;
      }
    }
    if (target instanceof HTMLInputElement && target.name === "dataset-visibility") {
      setDatasetVisibilityChoice(target.value);
      return;
    }
    if (target instanceof HTMLInputElement && target.name === "dataset") {
      this.pickDataset(target.value);
      void this.enqueue(async () => {
        try {
          await this.onSetupAction?.("select-dataset", target.value);
        } catch (error) {
          this.setupError = errorText(error);
          this.render();
        }
      });
      return;
    }
    if (target instanceof HTMLSelectElement && target.dataset.testid === "dataset-select") {
      const id = target.value;
      this.pickDataset(id);
      void this.enqueue(async () => {
        try {
          await this.onSetupAction?.("select-dataset", id);
        } catch (error) {
          this.setupError = errorText(error);
          this.render();
        }
      });
      return;
    }
    if (target instanceof HTMLSelectElement && target.dataset.testid === "sort-select") {
      const key = target.value as SortKey;
      if (this.nav === "storage") this.#storageSort = { key, dir: defaultSortDir(key) };
      else {
        this.sortKey = key;
        this.sortDir = defaultSortDir(this.sortKey);
        this.rememberSort();
      }
      void this.queueRefresh();
      return;
    }
    if (target instanceof HTMLSelectElement && target.dataset.testid === "move-dest") {
      if (this.dialog?.mode === "move") this.dialog.dest = decodeURIComponent(target.value);
      return;
    }
    if (target instanceof HTMLInputElement && target.dataset.testid === "autosave-uploads") {
      this.autoSaveUploads = target.checked;
      writeNamespacedStorage("fifolders:autosave-uploads", target.checked ? "1" : "0");
      return;
    }
    if (target instanceof HTMLInputElement && target.dataset.testid === "convert-office") {
      this.convertOffice = target.checked;
      writeNamespacedStorage("fifolders:convert-office", target.checked ? "1" : "0");
      return;
    }
    if (!(target instanceof HTMLInputElement) || target.type !== "file" || !target.files) return;
    const files = [...target.files];
    target.value = "";
    const dest = this.destDir();
    void this.enqueue(() => this.uploadList(files, dest));
  }

  private onInput(event: Event): void {
    const target = event.target as HTMLInputElement | null;
    if (!target) return;
    if (target.dataset.testid === "search") {
      this.query = target.value;
      this.clearContentSearch();
      void this.queueRefresh().then(() => this.scanContent());
      return;
    }
    if (target.dataset.testid === "felarumi-url") {
      this.felarumiUrl = target.value;
      writeNamespacedStorage("fifolders:fipen-url", target.value);
      return;
    }
    if (target.dataset.testid === "felanumio-url") {
      this.felanumioUrl = target.value;
      writeNamespacedStorage("fifolders:figrid-url", target.value);
      return;
    }
    if (target.dataset.testid === "feladeck-url") {
      this.feladeckUrl = target.value;
      writeNamespacedStorage("fifolders:fideck-url", target.value);
      return;
    }
    if (target.dataset.testid === "dialog-input" && this.dialog && this.dialog.mode !== "move") {
      this.dialog.value = target.value;
      return;
    }
    if (target.dataset.testid === "detail-description" && this.details) {
      this.details = { ...this.details, ...(target.value ? { description: target.value } : {}) };
      if (!target.value) delete this.details.description;
      this.setDescription(this.details.stat.path, target.value);
    }
  }

  private undoTrash(): void {
    const paths = this.#lastTrashed;
    this.#lastTrashed = [];
    if (this.#lastUndo?.kind === "trash") this.#lastUndo = null;
    this.toasts = this.toasts.filter((toast) => toast.action !== "undo-trash");
    this.render();
    if (paths.length) void this.enqueue(() => this.restorePaths(paths));
  }

  private focusSearch(): void {
    const input = this.root?.querySelector<HTMLInputElement>("[data-testid=search]");
    input?.focus();
    input?.select();
  }

  /** Ctrl+F again, while search is focused, moves to the next visible row. */
  private findNext(): void {
    const paths = [...(this.root?.querySelectorAll<HTMLElement>("[data-testid=entry]") ?? [])].map((el) => decodeURIComponent(el.dataset.path || ""));
    if (!paths.length) return;
    const last = this.selected.at(-1);
    const at = last ? paths.indexOf(last) : -1;
    const next = paths[(at + 1) % paths.length]!;
    this.selected = [next];
    this.patchSelection();
    const row = this.root?.querySelector<HTMLElement>(`[data-testid=entry][data-path="${encodeURIComponent(next)}"]`);
    row?.scrollIntoView({ block: "nearest" });
    row?.focus({ preventScroll: true });
  }

  private async openInNewTab(path: string): Promise<void> {
    const stat = this.entries.find((entry) => entry.path === path);
    if (stat && felKind(stat.name)) {
      this.openFel(stat);
      return;
    }
    if (!stat || stat.type === "dir") {
      const url = new URL(location.href);
      url.hash = encodeURIComponent(path);
      window.open(url.href, "_blank", "noopener");
      return;
    }
    const shared = await this.sharePresentation(path);
    if (shared.url) window.open(shared.url, "_blank", "noopener");
    else {
      this.toast("This file doesn't have a link to open in a new tab.");
      this.render();
    }
  }

  /** G, then a letter. A lone G still jumps to a name once the chord wait ends. */
  private armGoChord(): void {
    this.#chord = "g";
    this.#chordAt = Date.now();
    window.clearTimeout(this.#gTimer);
    this.#gTimer = window.setTimeout(() => {
      if (this.#chord !== "g") return;
      this.#chord = "";
      this.jumpToTyped("g", false);
    }, 600);
  }

  /** Letters typed in the file list jump to a matching name. */
  private jumpToTyped(text: string, append: boolean): void {
    const now = Date.now();
    this.#typed = append && now - this.#typedAt < 800 ? this.#typed + text : text;
    this.#typedAt = now;
    const rows = [...(this.root?.querySelectorAll<HTMLElement>("[data-testid=entry]") ?? [])];
    const match = rows.find((row) => decodeURIComponent(row.dataset.path || "").split("/").pop()?.toLowerCase().startsWith(this.#typed));
    const path = match?.dataset.path ? decodeURIComponent(match.dataset.path) : "";
    if (!path) return;
    this.selected = [path];
    this.anchor = path;
    this.patchSelection();
    match?.scrollIntoView({ block: "nearest" });
    match?.focus({ preventScroll: true });
  }

  private takeChord(key: string): boolean {
    const chord = this.#chord;
    this.#chord = "";
    window.clearTimeout(this.#gTimer);
    if (!chord || Date.now() - this.#chordAt > 1500) return false;
    if (chord === "c") {
      if (key === "f") this.dialog = { mode: "new-folder", title: "New folder", submit: "Create", value: "" };
      else if (key === "t") this.openNewFel("felarumi", defaultFelTitle("felarumi"));
      else if (key === "s") this.openNewFel("felanumio", defaultFelTitle("felanumio"));
      else if (key === "p") this.openNewFel("feladeck", defaultFelTitle("feladeck"));
      else if (key === "b") this.openNewFel("felaboard", defaultFelTitle("felaboard"));
      else if (key === "u") this.pickFiles(false);
      else if (key === "i") this.pickFiles(true);
      else return true;
      this.newMenu = false;
      this.render();
      return true;
    }
    if (chord === "g") {
      if (key === "k") {
        this.showLastMessage();
        return true;
      }
      if (key === "c") {
        this.focusContent();
        return true;
      }
      if (key === "i" || key === "a" || key === "u") {
        this.focusPlace(key);
        return true;
      }
      const nav: NavId | "" = key === "r" ? "recent" : key === "s" ? "starred" : key === "t" ? "trash" : key === "n" || key === "d" || key === "f" ? "drive" : "";
      if (!nav) {
        this.jumpToTyped(`g${key}`, false);
        return true;
      }
      if (!this.#left) this.#left = this.place();
      if (nav === "drive") this.cwd = "/";
      void this.setNav(nav);
      return true;
    }
    if (chord === "v" && key === "l") {
      this.view = this.view === "list" ? "grid" : "list";
      writeNamespacedStorage("fifolders:view", this.view);
      this.render();
      return true;
    }
    if (chord === "v" && key === "d" && this.selected.length === 1) {
      this.runRead(() => this.showDetails(this.selected[0]!));
      return true;
    }
    if (chord === "v" && key === "a") {
      this.txlogOpen = !this.txlogOpen;
      this.render();
      return true;
    }
    return true;
  }

  /** Alt+G, then K. Focuses the latest toast, or says there isn't one. */
  private showLastMessage(): void {
    const last = [...(this.root?.querySelectorAll<HTMLElement>("[data-testid=toast]") ?? [])].at(-1);
    if (!last) {
      this.toast("No recent message.");
      this.render();
    }
    const target = last ?? [...(this.root?.querySelectorAll<HTMLElement>("[data-testid=toast]") ?? [])].at(-1);
    if (!target) return;
    if (target.tabIndex < 0) target.tabIndex = -1;
    target.focus();
  }

  /** Alt+G, then C. Moves focus to the file list, past the side navigation. */
  private focusContent(): void {
    const el = this.root?.querySelector<HTMLElement>("[data-testid=browser]");
    if (!el) return;
    if (el.tabIndex < 0) el.tabIndex = -1;
    el.focus();
  }

  /** Alt+G, then I, A, or U. Moves focus without changing the open place. */
  private focusPlace(key: string): void {
    const root = this.root;
    if (!root) return;
    const pick = (selector: string) => root.querySelector<HTMLElement>(selector);
    const rows = [...root.querySelectorAll<HTMLElement>("[data-testid=entry]")];
    const el =
      key === "i"
        ? (rows.find((row) => row.getAttribute("aria-selected") === "true") ?? rows[0] ?? pick("[data-testid=browser]"))
        : key === "a"
          ? (pick("[data-testid=download-queue]") ?? pick("[data-testid=txlog-toggle]"))
          : (pick("[data-testid=upload-panel]") ?? pick("[data-testid=txlog-toggle]"));
    if (!el) return;
    if (el.tabIndex < 0) el.tabIndex = -1;
    el.scrollIntoView({ block: "nearest" });
    el.focus({ preventScroll: true });
  }

  /** Ctrl+P prints the open preview. A PDF prints from its frame; everything else uses the page. */
  private printPreview(): void {
    const preview = this.preview;
    if (!preview || preview.loading || preview.unavailable || preview.kind === "none") {
      this.toast("Open a file to print it.");
      this.render();
      return;
    }
    const pdf = this.root?.querySelector<HTMLIFrameElement>("[data-testid=preview-pdf]");
    try {
      if (pdf?.contentWindow) {
        pdf.contentWindow.focus();
        pdf.contentWindow.print();
        return;
      }
    } catch {
      /* The frame blocked printing, so the page prints instead. */
    }
    window.print();
  }

  /** Google Drive shortcuts. Returns true when the key was used. */
  private handleShortcut(event: KeyboardEvent): boolean {
    if (this.#chord && Date.now() - this.#chordAt > 1500) this.#chord = "";
    if (this.shortcutsOpen) return true;
    const typing = Boolean((event.target as HTMLElement | null)?.closest("input, textarea, select, [contenteditable=true]"));
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    const cmd = event.ctrlKey || event.metaKey;
    if (this.#chord && !event.altKey && !cmd && key.length === 1) {
      event.preventDefault();
      this.takeChord(key);
      return true;
    }
    if (!typing && event.altKey && !cmd && !event.shiftKey && event.code === "KeyC") {
      this.#chord = "c";
      this.#chordAt = Date.now();
      event.preventDefault();
      return true;
    }
    if (!typing && event.altKey && !cmd && !event.shiftKey && event.code === "KeyG") {
      this.armGoChord();
      event.preventDefault();
      return true;
    }
    if (!typing && !event.altKey && !cmd && !event.shiftKey && event.code === "KeyG") {
      this.armGoChord();
      event.preventDefault();
      return true;
    }
    if (!typing && event.altKey && !cmd && !event.shiftKey && event.code === "KeyV") {
      this.#chord = "v";
      this.#chordAt = Date.now();
      event.preventDefault();
      return true;
    }
    if (!typing && event.altKey && !cmd && event.key === "ArrowLeft") {
      event.preventDefault();
      void this.enqueue(() => this.goBack());
      return true;
    }
    if (!typing && event.altKey && !cmd && event.key === "ArrowRight") {
      event.preventDefault();
      void this.enqueue(() => this.goForward());
      return true;
    }
    if (!typing && event.altKey && !cmd && !event.shiftKey && event.key === "ArrowUp") {
      event.preventDefault();
      const cwd = this.nav === "trash" ? (this.cwd.startsWith(TRASH_PATH) ? this.cwd : TRASH_PATH) : this.cwd || "/";
      if (cwd !== "/" && cwd !== TRASH_PATH) {
        const parent = parentPath(cwd);
        void this.enqueue(() => this.showPlace({ nav: isTrashPath(parent) ? "trash" : "drive", cwd: parent }));
      }
      return true;
    }
    if (!typing && event.altKey && !cmd && !event.shiftKey && event.key === "Enter") {
      event.preventDefault();
      if (this.selected.length === 1) this.runRead(() => this.showDetails(this.selected[0]!));
      return true;
    }
    if (!typing && event.altKey && !cmd && event.code === "KeyN") {
      event.preventDefault();
      this.newMenu = true;
      this.fileMenu = false;
      this.context = null;
      this.render();
      return true;
    }
    if (!typing && event.altKey && !cmd && !event.shiftKey && event.code === "KeyR") {
      event.preventDefault();
      const select = this.root?.querySelector<HTMLSelectElement>("[data-testid=sort-select]");
      select?.focus();
      try {
        select?.showPicker();
      } catch {
        // Focus is enough when the browser will not open the picker from this key.
      }
      return true;
    }
    if (!typing && event.altKey && !cmd && event.code === "KeyA") {
      event.preventDefault();
      if (event.shiftKey) {
        const crumb = this.root?.querySelector<HTMLElement>("[data-testid=breadcrumb][data-current=true]");
        const box = crumb?.getBoundingClientRect();
        this.openCurrentMenu(box ? box.left : 24, box ? box.bottom : 64);
        return true;
      }
      const path = this.selected.at(-1);
      const row = path ? this.root?.querySelector<HTMLElement>(`[data-testid=entry][data-path="${encodeURIComponent(path)}"]`) : null;
      if (row) {
        const box = row.getBoundingClientRect();
        this.openContextFor(row, box.left + 16, box.bottom);
      }
      return true;
    }
    if (cmd && key === "f" && !event.altKey) {
      event.preventDefault();
      const input = this.root?.querySelector<HTMLInputElement>("[data-testid=search]");
      if (input && document.activeElement === input) this.findNext();
      else this.focusSearch();
      return true;
    }
    if (cmd && event.key === "/" && !event.altKey) {
      event.preventDefault();
      this.shortcutsOpen = true;
      this.fileMenu = false;
      this.newMenu = false;
      this.context = null;
      this.render();
      this.root?.querySelector<HTMLElement>("[data-action=close-shortcuts]")?.focus();
      return true;
    }
    if (!typing && event.key === "?" && !cmd && !event.altKey) {
      event.preventDefault();
      this.shortcutsOpen = true;
      this.render();
      this.root?.querySelector<HTMLElement>("[data-action=close-shortcuts]")?.focus();
      return true;
    }
    if (!typing && event.key === "/" && !cmd && !event.altKey) {
      event.preventDefault();
      this.focusSearch();
      return true;
    }
    if (cmd && !event.altKey && !event.shiftKey && key === "p") {
      event.preventDefault();
      this.printPreview();
      return true;
    }
    if (typing || this.dialog || this.preview) return false;
    if (cmd && event.shiftKey && !event.altKey && key === "c" && this.volume && !this.mainnetBlocked) {
      const paths = this.selected.length
        ? [...this.selected]
        : this.nav === "drive" && this.cwd !== "/" && !isTrashPath(this.cwd)
          ? [this.cwd]
          : [];
      if (!paths.length) return false;
      event.preventDefault();
      void this.enqueue(() => this.runContext("copy-name", paths, paths[0]!));
      return true;
    }
    if (cmd && key === "c" && !event.altKey && !event.shiftKey && this.selected.length) {
      event.preventDefault();
      this.#clip = [...this.selected];
      const wasCut = this.#clipCut;
      this.#clipCut = false;
      if (wasCut) this.render();
      return true;
    }
    if (cmd && key === "x" && !event.altKey && !event.shiftKey && this.selected.length && this.nav !== "trash" && !this.mainnetBlocked) {
      event.preventDefault();
      this.#clip = [...this.selected];
      this.#clipCut = true;
      this.render();
      return true;
    }
    if (cmd && event.altKey && event.code === "KeyA") {
      event.preventDefault();
      const path = this.selected.length === 1 ? this.selected[0]! : this.selected.length === 0 && this.nav === "drive" && !isTrashPath(this.cwd) ? this.cwd || "/" : "";
      if (!path) this.toast("Select one item to share.");
      else this.runRead(() => this.openShare(path));
      this.render();
      return true;
    }
    if (cmd && event.altKey && !event.shiftKey && event.code === "KeyL" && this.volume && !this.mainnetBlocked) {
      const paths = this.selected.length
        ? [...this.selected]
        : this.nav === "drive" && !isTrashPath(this.cwd)
          ? [this.cwd || "/"]
          : [];
      if (!paths.length) return false;
      event.preventDefault();
      void this.enqueue(() => this.copyLinks(paths));
      return true;
    }
    if (cmd && event.altKey && event.code === "KeyM" && this.selected.length && !this.mainnetBlocked) {
      event.preventDefault();
      void this.enqueue(() => this.openMove([...this.selected]));
      return true;
    }
    if (cmd && event.altKey && event.code === "KeyS" && this.selected.length) {
      event.preventDefault();
      this.toggleStar([...this.selected]);
      return true;
    }
    if (cmd && event.altKey && event.code === "KeyP" && this.selected.length === 1) {
      event.preventDefault();
      this.openNow(this.selected[0]!);
      return true;
    }
    if (cmd && event.shiftKey && !event.altKey && event.code === "KeyS") {
      event.preventDefault();
      this.toolsMenu = !this.toolsMenu;
      this.accountMenu = false;
      this.newMenu = false;
      this.render();
      return true;
    }
    if (cmd && event.key === "Enter" && this.selected.length === 1) {
      event.preventDefault();
      void this.openInNewTab(this.selected[0]!);
      return true;
    }
    if (cmd && key === "z" && !event.shiftKey && !event.altKey && this.#lastUndo) {
      event.preventDefault();
      const kind = this.#lastUndo.kind;
      if (kind === "move") this.undoMove();
      else if (kind === "trash") this.undoTrash();
      else this.undoStar();
      return true;
    }
    if (cmd && key === "y" && !event.shiftKey && !event.altKey && this.#redo.length && !this.mainnetBlocked) {
      event.preventDefault();
      this.redoMove();
      return true;
    }
    if (cmd || event.altKey) return false;
    if (event.key === "#" && this.selected.length && this.volume && !this.mainnetBlocked) {
      event.preventDefault();
      const paths = [...this.selected];
      void this.enqueue(() => (this.nav === "trash" ? this.deleteForever(paths) : this.trashPaths(paths)));
      return true;
    }
    if (event.key === " ") {
      const focused = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>("[data-testid=entry]");
      const path = focused?.dataset.path ? decodeURIComponent(focused.dataset.path) : this.selected.at(-1);
      if (!path) return false;
      event.preventDefault();
      this.selected = this.selected.includes(path) ? this.selected.filter((item) => item !== path) : [...this.selected, path];
      this.patchSelection();
      return true;
    }
    if (event.shiftKey && key === "u") {
      event.preventDefault();
      this.pickFiles(false);
      return true;
    }
    if (event.shiftKey && key === "i") {
      event.preventDefault();
      this.pickFiles(true);
      return true;
    }
    if (!typing && !cmd && !event.altKey && (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10"))) {
      event.preventDefault();
      const path = this.selected.at(-1);
      const row = path ? this.root?.querySelector<HTMLElement>(`[data-testid=entry][data-path="${encodeURIComponent(path)}"]`) : null;
      if (row) {
        const box = row.getBoundingClientRect();
        this.openContextFor(row, box.left + 16, box.bottom);
      }
      return true;
    }
    if (key === "z" && !event.shiftKey && this.selected.length && !this.mainnetBlocked) {
      event.preventDefault();
      void this.enqueue(() => this.openMove([...this.selected]));
      return true;
    }
    if (key === "s" && this.volume && !this.mainnetBlocked) {
      const paths = this.selected.length
        ? [...this.selected]
        : this.nav === "drive" && this.cwd !== "/" && !isTrashPath(this.cwd)
          ? [this.cwd]
          : [];
      if (!paths.length) return false;
      event.preventDefault();
      this.toggleStar(paths);
      return true;
    }
    if (key === "." && this.volume && !this.mainnetBlocked) {
      event.preventDefault();
      const path = this.selected.length === 1 ? this.selected[0]! : this.selected.length === 0 && this.nav === "drive" && !isTrashPath(this.cwd) ? this.cwd || "/" : "";
      if (!path) this.toast("Select one item to share.");
      else this.runRead(() => this.openShare(path));
      this.render();
      return true;
    }
    if (!typing && event.shiftKey && !cmd && !event.altKey && key === "d" && this.volume && !this.mainnetBlocked && this.nav === "drive") {
      const paths = this.selected.length ? [...this.selected] : [this.cwd || "/"];
      event.preventDefault();
      void this.enqueue(() => this.downloadPaths(paths));
      return true;
    }
    if (key === "v") {
      event.preventDefault();
      this.view = this.view === "list" ? "grid" : "list";
      writeNamespacedStorage("fifolders:view", this.view);
      this.render();
      return true;
    }
    if ((key === "p" || key === "i") && this.selected.length === 1) {
      event.preventDefault();
      if (key === "i") this.runRead(() => this.showDetails(this.selected[0]!));
      else this.openNow(this.selected[0]!);
      return true;
    }
    return false;
  }

  private onKey(event: KeyboardEvent): void {
    if (event.key === "Escape") {
      const busy = this.dialog || this.preview || this.details || this.context || this.newMenu || this.fileMenu || this.share || this.shortcutsOpen || this.accountMenu || this.toolsMenu || this.advancedOpen;
      if (!busy && (this.query.trim() || this.hasAdvanced())) {
        event.preventDefault();
        this.clearAdvancedFilters();
        const search = this.root?.querySelector<HTMLInputElement>("input[data-testid=search]");
        if (search) search.value = "";
        void this.queueRefresh();
        return;
      }
      if (!busy && this.selected.length) {
        event.preventDefault();
        this.selected = [];
        this.anchor = null;
        this.render();
        return;
      }
      this.newMenu = false;
      this.fileMenu = false;
      this.share = null;
      this.shortcutsOpen = false;
      this.advancedOpen = false;
      this.#chord = "";
      this.context = null;
      this.accountMenu = false;
      this.toolsMenu = false;
      this.dialog = null;
      this.details = null;
      this.#previewPath = "";
      this.revokePreview();
      this.render();
      return;
    }
    if (this.handleShortcut(event)) return;
    if (event.key === "Enter" && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey && (event.target as HTMLElement | null)?.closest("[data-testid=search]")) {
      const path = this.selected[0] ?? this.entries[0]?.path;
      if (path) {
        event.preventDefault();
        this.openNow(path);
      }
      return;
    }
    const typing = (event.target as HTMLElement | null)?.closest("input, textarea, select");
    const nav = (event.target as HTMLElement | null)?.closest("aside.nav");
    if (nav && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
      const buttons = [...nav.querySelectorAll<HTMLButtonElement>("nav.places:not(.suite) button.place")];
      const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
      if (buttons.length && at >= 0) {
        event.preventDefault();
        const step = event.key === "ArrowDown" ? 1 : -1;
        buttons[Math.max(0, Math.min(buttons.length - 1, at + step))]?.focus();
        return;
      }
    }
    const treeFocus = !typing && !this.dialog && !this.preview ? (event.target as HTMLElement | null)?.closest<HTMLElement>("[data-testid=folder-tree]") : null;
    if (treeFocus && (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "ArrowLeft" || event.key === "ArrowRight")) {
      const rows = [...treeFocus.querySelectorAll<HTMLElement>("[data-testid=tree-node]")];
      const current = (event.target as HTMLElement).closest<HTMLElement>("[data-testid=tree-node]");
      const at = current ? rows.indexOf(current) : -1;
      if (current && at >= 0) {
        event.preventDefault();
        const path = decodeURIComponent(current.dataset.path || "");
        const expanded = current.getAttribute("aria-expanded") === "true";
        const hasKids = current.hasAttribute("aria-expanded");
        const focusNode = (encoded: string) => {
          this.root?.querySelector<HTMLElement>(`[data-testid=tree-node][data-path="${encoded}"] [data-testid=tree-open]`)?.focus();
        };
        if (event.key === "ArrowRight" && hasKids && !expanded) {
          this.#treeOpen.add(path);
          this.render();
          focusNode(encodeURIComponent(path));
          return;
        }
        if (event.key === "ArrowLeft" && hasKids && expanded) {
          this.#treeOpen.delete(path);
          this.render();
          focusNode(encodeURIComponent(path));
          return;
        }
        if (event.key === "ArrowLeft") {
          const depth = Number.parseInt(current.style.paddingLeft, 10);
          for (let i = at - 1; i >= 0; i--) {
            if (Number.parseInt(rows[i]!.style.paddingLeft, 10) < depth) {
              rows[i]!.querySelector<HTMLElement>("[data-testid=tree-open]")?.focus();
              return;
            }
          }
          return;
        }
        const step = event.key === "ArrowDown" || event.key === "ArrowRight" ? 1 : -1;
        rows[Math.max(0, Math.min(rows.length - 1, at + step))]?.querySelector<HTMLElement>("[data-testid=tree-open]")?.focus();
        return;
      }
    }
    // Drive-style keyboard: arrows move the selection, Shift extends it, Enter opens, F2 renames.
    if (this.preview?.kind === "image" && !typing && !event.altKey && !event.ctrlKey && !event.metaKey && (event.key === "+" || event.key === "=" || event.key === "-" || event.key === "_")) {
      event.preventDefault();
      this.zoomPreview(event.key === "-" || event.key === "_" ? -1 : 1);
      return;
    }
    if (this.preview && (this.preview.kind === "audio" || this.preview.kind === "video") && !typing && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && event.key === " ") {
      const media = this.root?.querySelector<HTMLMediaElement>("[data-testid=preview-video], [data-testid=preview-audio]");
      if (media) {
        event.preventDefault();
        if (media.paused) void media.play();
        else media.pause();
        return;
      }
    }
    if (this.preview && !typing && !event.altKey && !event.ctrlKey && !event.metaKey && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
      event.preventDefault();
      this.stepPreview(event.key === "ArrowRight" ? 1 : -1);
      return;
    }
    const cmdMove = (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey;
    if (!typing && !this.dialog && !this.preview && cmdMove && this.root && (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "ArrowLeft" || event.key === "ArrowRight")) {
      const rows = [...this.root.querySelectorAll<HTMLElement>("[data-testid=entry]")];
      if (rows.length) {
        event.preventDefault();
        const focused = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>("[data-testid=entry]");
        const at = focused ? rows.indexOf(focused) : rows.findIndex((row) => row.getAttribute("aria-selected") === "true");
        const step = event.key === "ArrowDown" || event.key === "ArrowRight" ? 1 : -1;
        const next = rows[Math.max(0, Math.min(rows.length - 1, at < 0 ? 0 : at + step))]!;
        next.scrollIntoView({ block: "nearest" });
        next.focus({ preventScroll: true });
      }
      return;
    }
    const gridArrow = this.view === "grid" && (event.key === "ArrowLeft" || event.key === "ArrowRight");
    if (!typing && !this.dialog && this.root && (event.key === "ArrowDown" || event.key === "ArrowUp" || gridArrow)) {
      const paths = [...this.root.querySelectorAll<HTMLElement>("[data-testid=entry]")].map((el) => decodeURIComponent(el.dataset.path || ""));
      if (paths.length) {
        event.preventDefault();
        const last = this.selected.at(-1);
        const at = last ? paths.indexOf(last) : -1;
        const step = event.key === "ArrowDown" || event.key === "ArrowRight" ? 1 : -1;
        const next = paths[Math.max(0, Math.min(paths.length - 1, at < 0 ? 0 : at + step))]!;
        this.selected = event.shiftKey ? [...this.selected.filter((p) => p !== next), next] : [next];
        // Only the rows show selection: patch them in place instead of re-rendering every row (250 files: ~250ms → a few ms per key).
        this.patchSelection();
        const row = this.root.querySelector<HTMLElement>(`[data-testid=entry][data-path="${encodeURIComponent(next)}"]`);
        row?.scrollIntoView({ block: "nearest" });
        row?.focus({ preventScroll: true });
      }
      return;
    }
    if (!typing && !this.dialog && this.root && (event.key === "Home" || event.key === "End") && !event.ctrlKey && !event.metaKey && !event.altKey) {
      const paths = [...this.root.querySelectorAll<HTMLElement>("[data-testid=entry]")].map((el) => decodeURIComponent(el.dataset.path || "")).filter(Boolean);
      if (paths.length) {
        event.preventDefault();
        const next = event.key === "Home" ? paths[0]! : paths[paths.length - 1]!;
        const moved = applySelection({
          ordered: paths,
          selected: this.selected,
          anchor: this.anchor ?? this.selected.at(-1) ?? next,
          path: next,
          shift: event.shiftKey,
          toggle: false,
        });
        this.selected = moved.selected;
        this.anchor = moved.anchor;
        this.patchSelection();
        const row = this.root.querySelector<HTMLElement>(`[data-testid=entry][data-path="${encodeURIComponent(next)}"]`);
        row?.scrollIntoView({ block: "nearest" });
        row?.focus({ preventScroll: true });
      }
      return;
    }
    if (!typing && !this.dialog && this.root && (event.key === "PageDown" || event.key === "PageUp") && !event.ctrlKey && !event.metaKey && !event.altKey) {
      const rows = [...this.root.querySelectorAll<HTMLElement>("[data-testid=entry]")];
      const paths = rows.map((el) => decodeURIComponent(el.dataset.path || "")).filter(Boolean);
      if (paths.length) {
        event.preventDefault();
        const browser = this.root.querySelector<HTMLElement>("[data-testid=browser]");
        const rowHeight = rows[0]?.getBoundingClientRect().height || 48;
        const page = Math.max(1, Math.floor((browser?.clientHeight || rowHeight) / rowHeight) - 1);
        const last = this.selected.at(-1);
        const at = last ? paths.indexOf(last) : -1;
        const from = at < 0 ? 0 : at;
        const index = event.key === "PageDown" ? Math.min(paths.length - 1, from + page) : Math.max(0, from - page);
        const next = paths[index]!;
        const moved = applySelection({
          ordered: paths,
          selected: this.selected,
          anchor: this.anchor ?? last ?? next,
          path: next,
          shift: event.shiftKey,
          toggle: false,
        });
        this.selected = moved.selected;
        this.anchor = moved.anchor;
        this.patchSelection();
        const row = this.root.querySelector<HTMLElement>(`[data-testid=entry][data-path="${encodeURIComponent(next)}"]`);
        row?.scrollIntoView({ block: "nearest" });
        row?.focus({ preventScroll: true });
      }
      return;
    }
    if (!typing && !this.dialog && !event.ctrlKey && !event.metaKey && event.key === "Enter" && this.selected.length === 1 && !(event.target as HTMLElement | null)?.closest("button, a, [role=menu]")) {
      event.preventDefault();
      this.openNow(this.selected[0]!);
      return;
    }
    if (!typing && !this.dialog && !event.altKey && this.root && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "a") {
      const paths = [...this.root.querySelectorAll<HTMLElement>("[data-testid=entry]")].map((el) => decodeURIComponent(el.dataset.path || ""));
      if (paths.length) {
        event.preventDefault();
        this.selected = paths;
        this.render();
      }
      return;
    }
    if (!typing && !this.dialog && event.key === "F2" && this.volume && !this.mainnetBlocked) {
      const path = this.selected.length === 1
        ? this.selected[0]!
        : this.selected.length === 0 && this.nav === "drive" && this.cwd !== "/" && !isTrashPath(this.cwd)
          ? this.cwd
          : "";
      if (!path) return;
      event.preventDefault();
      void this.runContext("rename", [path], path);
      return;
    }
    if (!typing && !this.dialog && !this.preview && this.root && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey && event.key.length === 1 && /[a-z0-9]/i.test(event.key)) {
      const before = this.#typed;
      this.jumpToTyped(event.key.toLowerCase(), true);
      if (this.#typed !== before || this.selected.length) event.preventDefault();
      return;
    }
    if (event.key === "Delete" && !typing && this.selected.length && this.volume && !this.mainnetBlocked) {
      const paths = [...this.selected];
      void this.enqueue(() => (this.nav === "trash" ? this.deleteForever(paths) : this.trashPaths(paths)));
    }
  }

  private async onSubmit(event: Event): Promise<void> {
    const form = event.target as HTMLFormElement | null;
    if (!form) return;
    if (form.dataset.testid === "connect") {
      const data = new FormData(form);
      const volumeName = volumeStorageName(String(data.get("volume") ?? this.volumeName ?? ""));
      const encrypt = form.querySelector<HTMLInputElement>("[data-testid=encrypt]")?.checked ?? false;
      // Gasless sign-in uses submit buttons (passkey choices; "Connect full wallet" defers to the full-wallet picker).
      const submitter = (event as SubmitEvent).submitter as HTMLButtonElement | null;
      const wallet = submitter?.name === "wallet" ? submitter.value || String(data.get("wallet-pick") ?? "") : String(data.get("wallet") ?? "");
      if (wallet) this.walletRdns = wallet;
      this.volumeName = volumeName;
      this.encryptPref = encrypt;
      if (this.chain === "mainnet" && !registryReady("mainnet")) {
        this.connectError = REGISTRY_NOT_DEPLOYED;
        this.render();
        return;
      }
      // A click right after load can beat wallet discovery (EIP-6963 announce); wait briefly instead of failing.
      for (let i = 0; i < 50 && !this.onConnect; i++) await new Promise((resolve) => setTimeout(resolve, 200));
      if (!this.onConnect) {
        this.connectError = "No injected wallet found. Install a browser wallet such as MetaMask.";
        this.render();
        return;
      }
      const create = submitter?.value === "passkey:new";
      this.connectError = "";
      if (create) this.connectStatus = "Creating your passkey…";
      else this.connectStatus = "";
      this.render();
      try {
        await this.onConnect({ chain: this.chain, volumeName, encrypt, ...(create ? { create: true } : {}) });
      } catch (error) {
        this.connectError = errorText(error);
        this.connectStatus = "";
        this.render();
      }
      return;
    }
    if (!this.dialog) return;
    if (this.dialog.mode === "new-folder") {
      const name = form.querySelector<HTMLInputElement>("[data-testid=dialog-input]")?.value ?? this.dialog.value;
      const path = this.revealNewFolder(name);
      if (path) await this.createFolder(name);
      return;
    }
    if (this.dialog.mode === "new-felarumi" || this.dialog.mode === "new-felanumio") {
      const name = form.querySelector<HTMLInputElement>("[data-testid=dialog-input]")?.value ?? this.dialog.value;
      const kind: FelKind = this.dialog.mode === "new-felarumi" ? "felarumi" : "felanumio";
      this.openNewFel(kind, name);
      return;
    }
    if (this.dialog.mode === "rename" && this.dialog.path) {
      const name = form.querySelector<HTMLInputElement>("[data-testid=dialog-input]")?.value ?? this.dialog.value;
      const path = this.dialog.path;
      this.dialog = null;
      await this.rename(path, name);
      return;
    }
    if (this.dialog.mode === "adopt" && this.dialog.paths) {
      const base = form.querySelector<HTMLInputElement>("[data-testid=dialog-input]")?.value ?? this.dialog.value;
      const cids = this.dialog.paths;
      this.dialog = null;
      this.render();
      await this.adoptPieces(cids, base || "/");
      return;
    }
    if (this.dialog.mode === "empty-trash") {
      this.dialog = null;
      await this.emptyTrash();
      return;
    }
    if (this.dialog.mode === "shortcut" && this.dialog.path) {
      const raw = form.querySelector<HTMLInputElement>("[data-testid=dialog-input]")?.value ?? this.dialog.value;
      const target = this.dialog.path;
      this.placeShortcut(target, folderPath(raw));
      return;
    }
    if (this.dialog.mode === "move" && this.dialog.paths) {
      const select = form.querySelector<HTMLSelectElement>("[data-testid=move-dest]");
      const dest = select ? decodeURIComponent(select.value) : (this.dialog.dest ?? "/");
      const paths = this.dialog.paths;
      writeNamespacedStorage("fifolders:move-dest", dest);
      this.dialog = null;
      await this.movePaths(paths, dest);
    }
  }

  private async copyText(value: string, message = "Copied Piece CID"): Promise<void> {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      const area = document.createElement("textarea");
      area.value = value;
      document.body.appendChild(area);
      area.select();
      document.execCommand("copy");
      area.remove();
    }
    this.toast(message);
    this.render();
  }

  private armBand(event: PointerEvent): void {
    if (event.button !== 0 || event.pointerType === "touch" || this.dialog) return;
    const target = event.target as HTMLElement | null;
    if (!target?.closest("[data-testid=browser]")) return;
    if (target.closest("[data-testid=entry], button, a, input, select, textarea, label, [data-menu]")) return;
    this.#band = { x: event.clientX, y: event.clientY, pointerId: event.pointerId, dragged: false };
  }

  private moveBand(event: PointerEvent): void {
    const band = this.#band;
    if (!band || event.pointerId !== band.pointerId) return;
    const left = Math.min(band.x, event.clientX);
    const top = Math.min(band.y, event.clientY);
    const width = Math.abs(event.clientX - band.x);
    const height = Math.abs(event.clientY - band.y);
    if (width < 4 && height < 4) return;
    band.dragged = true;
    event.preventDefault();
    const doc = this.root?.ownerDocument;
    if (!doc || !this.root) return;
    let box = this.root.querySelector<HTMLElement>("[data-testid=marquee]");
    if (!box) {
      box = doc.createElement("div");
      box.className = "marquee";
      box.dataset.testid = "marquee";
      this.root.append(box);
    }
    box.style.left = `${left}px`;
    box.style.top = `${top}px`;
    box.style.width = `${width}px`;
    box.style.height = `${height}px`;
    this.selectInRect(left, top, width, height, event.shiftKey);
  }

  private selectInRect(left: number, top: number, width: number, height: number, add: boolean): void {
    const right = left + width;
    const bottom = top + height;
    const hit: string[] = [];
    for (const node of this.root?.querySelectorAll<HTMLElement>("[data-testid=entry]") ?? []) {
      const rect = node.getBoundingClientRect();
      if (rect.right < left || rect.left > right || rect.bottom < top || rect.top > bottom) continue;
      const path = decodeURIComponent(node.dataset.path ?? "");
      if (path) hit.push(path);
    }
    const base = add ? this.selected : [];
    this.selected = [...new Set([...base, ...hit])];
    const last = hit.at(-1);
    if (last) this.anchor = last;
    this.paintSelection();
  }

  private finishBand(event: PointerEvent): void {
    const band = this.#band;
    if (!band || event.pointerId !== band.pointerId) return;
    this.#band = null;
    if (band.dragged) this.#suppressClick = true;
    this.root?.querySelector("[data-testid=marquee]")?.remove();
  }

  private armLongPress(event: PointerEvent): void {
    this.clearLongPress();
    if (event.pointerType !== "touch") return;
    const here = (event.target as HTMLElement | null)?.closest<HTMLElement>("[data-testid=breadcrumb][data-current=true]");
    if (here) {
      const x = event.clientX;
      const y = event.clientY;
      this.#pressTimer = window.setTimeout(() => {
        this.#pressTimer = 0;
        this.#suppressClick = true;
        this.openCurrentMenu(x, y);
      }, 500);
      return;
    }
    const entry = (event.target as HTMLElement | null)?.closest<HTMLElement>("[data-testid=entry]");
    if (!entry?.dataset.path) return;
    const x = event.clientX;
    const y = event.clientY;
    this.#pressTimer = window.setTimeout(() => {
      this.#pressTimer = 0;
      this.#suppressClick = true;
      this.openContextFor(entry, x, y);
    }, 500);
  }

  private clearLongPress(): void {
    if (!this.#pressTimer) return;
    window.clearTimeout(this.#pressTimer);
    this.#pressTimer = 0;
  }

  private onDragStart(event: DragEvent): void {
    const entry = (event.target as HTMLElement | null)?.closest<HTMLElement>("[data-testid=entry]");
    if (!entry?.dataset.path) return;
    // Chrome on Android turns a long-press on a draggable row into an HTML drag (no contextmenu event),
    // so a touch long-press would otherwise never reach the actions sheet.
    if (this.lastPointer.type === "touch") {
      event.preventDefault();
      this.openContextFor(entry, this.lastPointer.x, this.lastPointer.y);
      return;
    }
    const transfer = event.dataTransfer;
    if (!transfer) return;
    const path = decodeURIComponent(entry.dataset.path);
    const paths = this.selected.includes(path) ? [...this.selected] : [path];
    transfer.setData("application/x-fifolders-paths", JSON.stringify(paths));
    transfer.setData("text/plain", paths.join("\n"));
    transfer.effectAllowed = "move";
    this.dragPaths = paths;
    this.showDragCount(paths.length, transfer);
  }

  /** Drive shows how many items are in the drag. */
  private showDragCount(count: number, transfer: DataTransfer): void {
    this.clearDragCount();
    if (count < 2) return;
    const badge = document.createElement("div");
    badge.dataset.testid = "drag-count";
    badge.className = "drag-count";
    badge.textContent = `${count} items`;
    document.body.appendChild(badge);
    transfer.setDragImage(badge, 12, 12);
  }

  private clearDragCount(): void {
    this.root?.ownerDocument.querySelector("[data-testid=drag-count]")?.remove();
  }

  dragPaths: string[] = [];

  /** A folder row, a sidebar folder, or a breadcrumb, is a move/upload destination. */
  private dropTarget(event: DragEvent): string | null {
    const target = event.target as HTMLElement | null;
    const tree = target?.closest<HTMLElement>("[data-testid=tree-node]");
    if (tree?.dataset.path) return decodeURIComponent(tree.dataset.path);
    const entry = target?.closest<HTMLElement>("[data-testid=entry]");
    if (entry?.dataset.type === "dir" && entry.dataset.path) return decodeURIComponent(entry.dataset.path);
    const crumb = target?.closest<HTMLElement>("[data-testid=breadcrumb]");
    if (!crumb?.dataset.path) return null;
    const path = decodeURIComponent(crumb.dataset.path);
    if (!path || isTrashPath(path)) return null;
    return path;
  }

  private onDragOver(event: DragEvent): void {
    if (!event.dataTransfer) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = event.dataTransfer.types.includes("Files") ? "copy" : "move";
    this.root?.querySelector("[data-testid=browser]")?.classList.add("dragover");
    const target = event.target as HTMLElement | null;
    const entry = target?.closest<HTMLElement>("[data-testid=entry]");
    const tree = target?.closest<HTMLElement>("[data-testid=tree-node]");
    const crumb = target?.closest<HTMLElement>("[data-testid=breadcrumb]");
    const star = target?.closest<HTMLElement>("[data-testid=nav-starred]");
    const trash = target?.closest<HTMLElement>("[data-testid=nav-trash]");
    const home = target?.closest<HTMLElement>("[data-testid=nav-drive]");
    const fromOutside = event.dataTransfer.types.includes("Files");
    this.root?.querySelectorAll("[data-drop=true]").forEach((node) => node.setAttribute("data-drop", "false"));
    if (tree?.dataset.path) tree.setAttribute("data-drop", "true");
    else if (entry?.dataset.type === "dir" && entry.dataset.path) entry.setAttribute("data-drop", "true");
    else if (crumb?.dataset.path && !isTrashPath(decodeURIComponent(crumb.dataset.path))) crumb.setAttribute("data-drop", "true");
    else if (home && !fromOutside) home.setAttribute("data-drop", "true");
    else if (star && !fromOutside) star.setAttribute("data-drop", "true");
    else if (trash && !fromOutside) trash.setAttribute("data-drop", "true");
  }

  private onDragLeave(event: DragEvent): void {
    const next = event.relatedTarget as Node | null;
    if (next && this.root?.contains(next)) return;
    this.root?.querySelector("[data-testid=browser]")?.classList.remove("dragover");
  }

  private onDrop(event: DragEvent): void {
    event.preventDefault();
    this.root?.querySelector("[data-testid=browser]")?.classList.remove("dragover");
    this.root?.querySelectorAll("[data-drop=true]").forEach((node) => node.setAttribute("data-drop", "false"));
    const droppedOnDir = this.dropTarget(event);
    const target = event.target as HTMLElement | null;
    const star = target?.closest("[data-testid=nav-starred]");
    const trashNav = target?.closest("[data-testid=nav-trash]");
    const home = target?.closest("[data-testid=nav-drive]");
    const raw = event.dataTransfer?.getData("application/x-fifolders-paths");
    const internal = raw || this.dragPaths.length ? raw || JSON.stringify(this.dragPaths) : "";
    this.dragPaths = [];
    if (home && internal) {
      let paths: string[] = [];
      try {
        paths = JSON.parse(internal) as string[];
      } catch {
        paths = [];
      }
      const restoring = paths.filter((path) => path && isTrashPath(path));
      const moving = paths.filter((path) => path && !isTrashPath(path));
      if (restoring.length || moving.length) {
        void this.enqueue(async () => {
          if (restoring.length) await this.restorePaths(restoring);
          if (moving.length) await this.movePaths(moving, "/");
          if (restoring.length && !moving.length) {
            this.toast(restoring.length === 1 ? "Restored" : `Restored ${restoring.length}`);
            this.render();
          }
        });
      } else this.render();
      return;
    }
    if (star && internal) {
      let paths: string[] = [];
      try {
        paths = JSON.parse(internal) as string[];
      } catch {
        paths = [];
      }
      const adding = paths.filter((path) => path && !isTrashPath(path) && !this.stars.has(path));
      if (adding.length) {
        for (const path of adding) this.stars.add(path);
        this.writeStars();
        this.toast(adding.length === 1 ? "Added to Starred" : `Added ${adding.length} to Starred`);
      }
      this.render();
      return;
    }
    if (trashNav && internal) {
      let paths: string[] = [];
      try {
        paths = JSON.parse(internal) as string[];
      } catch {
        paths = [];
      }
      const moving = paths.filter((path) => path && !isTrashPath(path));
      if (moving.length) void this.enqueue(() => this.trashPaths(moving));
      else this.render();
      return;
    }
    if (internal) {
      let paths: string[] = [];
      try {
        paths = JSON.parse(internal) as string[];
      } catch {
        paths = [];
      }
      const dest = droppedOnDir ?? this.destDir();
      if (paths.length) void this.enqueue(() => this.movePaths(paths, dest));
      return;
    }
    const transfer = event.dataTransfer;
    const dest = droppedOnDir ?? this.destDir();
    void filesFromDrop(transfer ?? null).then((dropped) => {
      if (!dropped.length) {
        if ((transfer?.items.length ?? 0) > 0) {
          this.toast("Nothing in that drop to upload.");
          this.render();
        }
        return;
      }
      void this.enqueue(() => this.uploadList(dropped.map((item) => item.file), dest, dropped.map((item) => item.rel)));
    });
  }

  private captureTransient(): void {
    const root = this.root;
    if (!root) return;
    const volume = root.querySelector<HTMLInputElement>("[data-testid=volume-name]");
    // The input shows the display label ("My Folders"); never let that leak into the registry key.
    if (volume) this.volumeName = volumeStorageName(volume.value);
    const encrypt = root.querySelector<HTMLInputElement>("[data-testid=encrypt]");
    if (encrypt) this.encryptPref = encrypt.checked;
    const search = root.querySelector<HTMLInputElement>("[data-testid=search]");
    if (search && document.activeElement === search) this.query = search.value;
    const felarumi = root.querySelector<HTMLInputElement>("[data-testid=felarumi-url]");
    if (felarumi) this.felarumiUrl = felarumi.value;
    const felanumio = root.querySelector<HTMLInputElement>("[data-testid=felanumio-url]");
    if (felanumio) this.felanumioUrl = felanumio.value;
    const feladeck = root.querySelector<HTMLInputElement>("[data-testid=feladeck-url]");
    if (feladeck) this.feladeckUrl = feladeck.value;
    const dialogInput = root.querySelector<HTMLInputElement>("[data-testid=dialog-input]");
    if (dialogInput && this.dialog && this.dialog.mode !== "move") this.dialog.value = dialogInput.value;
    const note = root.querySelector<HTMLTextAreaElement>("[data-testid=detail-description]");
    if (note && document.activeElement === note && this.details) this.setDescription(this.details.stat.path, note.value);
  }

  readonly #enhancer = new PreviewEnhancer();

  /** Drive puts the open place in the tab: "Docs - Filecoin Drive". */
  private pageTitle(): string {
    const query = this.query.trim();
    const place = query
      ? "Search"
      : this.nav === "recent"
        ? "Recent"
      : this.nav === "starred"
        ? "Starred"
        : this.nav === "shared"
          ? "Shared with me"
        : this.nav === "trash"
            ? "Trash"
            : this.nav === "loose"
              ? "Loose pieces"
              : this.nav === "storage"
                ? "Storage"
              : this.cwd && this.cwd !== "/"
                ? baseName(this.cwd)
                : "My Folders";
    return `${place} - Filecoin Drive`;
  }

  private render(): void {
    if (!this.root) return;
    document.title = this.pageTitle();
    this.captureTransient();
    const focus = captureFocus(this.root);
    let html: string;
    try {
      html = renderApp(this.toModel());
    } catch (error) {
      // A bad value (e.g. a bigint mixed with a number) must not blank the screen.
      console.error("ProvenStorage render", error);
      if (this.#renderFailed) return;
      this.#renderFailed = true;
      this.toast(`Display error: ${errorText(error)}`);
      this.#renderFailed = false;
      return;
    }
    const txlogScroll = this.root.querySelector<HTMLElement>("[data-testid=txlog]")?.scrollTop ?? 0;
    // Sheets/menus slide in (sheet-up) when they appear; render() rebuilds them on every update, which restarted
    // the slide over and over (the "blinking" identity menu). Only newly opened ones may animate.
    const SHEETS = ".account-menu, .details, .menu.floating, .menu.anchored";
    const openSheets = new Set([...this.root.querySelectorAll<HTMLElement>(SHEETS)].map((el) => el.dataset.menu ?? el.className));
    this.root.innerHTML = html;
    if (openSheets.size) for (const el of this.root.querySelectorAll<HTMLElement>(SHEETS)) if (openSheets.has(el.dataset.menu ?? el.className)) el.classList.add("no-anim");
    if (txlogScroll) {
      const txlog = this.root.querySelector<HTMLElement>("[data-testid=txlog]");
      if (txlog) txlog.scrollTop = txlogScroll;
    }
    this.#enhancer.attach(this.root, this.preview);
    restoreFocus(this.root, focus);
    const menu = this.root.querySelector<HTMLElement>("[data-testid=context-menu]");
    if (menu) {
      const rect = menu.getBoundingClientRect();
      if (rect.right > window.innerWidth - 8) menu.style.left = `${Math.max(8, window.innerWidth - rect.width - 8)}px`;
      if (rect.bottom > window.innerHeight - 8) menu.style.top = `${Math.max(8, window.innerHeight - rect.height - 8)}px`;
    }
    if (this.dialog?.mode !== "move") {
      const input = this.root.querySelector<HTMLInputElement>("[data-testid=dialog-input]");
      if (input && this.dialog && document.activeElement !== input) {
        input.focus();
        // Drive highlights the name and leaves the extension alone.
        if (this.dialog.mode === "rename") input.setSelectionRange(0, splitStem(input.value).stem.length);
        else input.select();
      }
    }
  }

  #promptOps = new Map<number, string>();

  /** One Transaction-log row per wallet prompt, named with purpose and cost. */
  private logWalletPrompts(prompts: WalletPrompt[]): void {
    const live = new Set(prompts.map((prompt) => prompt.id));
    for (const prompt of prompts) {
      if (prompt.intent.logged || this.#promptOps.has(prompt.id)) continue;
      this.#promptOps.set(prompt.id, this.beginOp({ kind: "wallet", label: purposeText(prompt.intent), detail: intentText(prompt.intent), stage: "signing" }));
    }
    for (const [id, op] of this.#promptOps) {
      if (live.has(id)) continue;
      this.#promptOps.delete(id);
      this.finishOp(op);
    }
  }

  noteChain(report: ChainReport): void {
    const title = chainStepTitle(report);
    const href = report.hash ? explorerHref(this.chain, report.hash) : "";
    const step: ChainStepView = { id: report.hash || `${report.flow}-${report.phase}`, title, detail: stepDetail(report), href, phase: report.phase };
    const index = this.chainSteps.findIndex((item) => item.title === title);
    this.chainSteps = index >= 0 ? this.chainSteps.map((item, i) => (i === index ? step : item)) : [...this.chainSteps, step];
    const id = `chain:${report.flow}`;
    if (report.phase === "signing") {
      this.beginOp({
        id,
        kind: report.flow === "session" ? "session" : "deposit",
        label: report.flow === "session" ? "Authorize this browser to save" : "Allow storage payments",
        ...(report.label ? { detail: report.label } : {}),
        stage: "signing",
      });
    } else if (report.phase === "done") this.finishOp(id);
    else patchOp(id, { stage: report.phase, txHash: report.hash });
    if (this.root && !this.volume) this.render();
  }

  /** A sponsor/network error before the wallet step finished: stop showing "Waiting for wallet signature". */
  failChain(flow: ChainReport["flow"], error: string): void {
    this.chainSteps = this.chainSteps.filter((item) => !(item.phase === "signing" || item.phase === "submitted" || item.phase === "confirming"));
    const id = `chain:${flow}`;
    if (loadOps().some((item) => item.id === id)) this.failOp(id, error);
    else if (this.root) this.render();
  }

  beginOp(partial: { id?: string; kind: OpKind; label: string; detail?: string; stage?: string; path?: string; name?: string; size?: number; mime?: string; volume?: string; owner?: string }): string {
    const id = partial.id ?? `op-${Date.now()}-${++this.#opSeq}`;
    upsertOp(newOp({ ...partial, id }));
    return id;
  }

  finishOp(id: string): void {
    const op = loadOps().find((item) => item.id === id);
    if (op) this.rememberDone(op);
    dropOp(id);
    if (this.root) this.render();
  }

  failOp(id: string, error: string): void {
    patchOp(id, { status: "error", stage: "error", error });
    if (this.root) this.render();
  }

  /** Keep the op queued on a sponsor 429, drop older pending commits, and retry after Retry-After. */
  private deferRateLimited(id: string): boolean {
    const error = this.#lastError;
    if (!(error instanceof SponsorRateLimitError)) return false;
    foldPendingCommits(id, this.volumeName);
    const seconds = Math.max(1, error.retryAfter);
    patchOp(id, { status: "pending", stage: "waiting", error: "", detail: `Waiting ${seconds}s (${error.limit ?? "rate limit"})` });
    this.toast(`Sponsor is rate-limited (${error.limit ?? "limit"}) — retrying in ${seconds}s`);
    setTimeout(() => {
      void this.enqueue(async () => {
        const op = loadOps().find((item) => item.id === id);
        if (!op || op.status !== "pending") return;
        if (op.kind === "commit" && this.staged.length) await this.saveStaged();
      });
    }, Math.min(120_000, seconds * 1000));
    if (this.root) this.render();
    return true;
  }

  private rememberDone(op: TrefoldersOp): void {
    const label = op.kind === "fel-save" ? `Saved “${op.name ?? op.label}” to My Folders` : cleanOpLabel(op.label);
    const row: ActivityRow = { id: op.id, label, status: "done", state: "confirmed", ...(op.detail ? { detail: op.detail } : {}) };
    this.recentDone = [row, ...this.recentDone.filter((item) => item.id !== op.id)].slice(0, 8);
    this.#doneAt.set(op.id, Date.now());
    setTimeout(() => this.dismissRow(op.id), ACTIVITY_DISMISS_MS);
  }

  #doneAt = new Map<string, number>();
  #renderFailed = false;

  private dismissRow(id: string): void {
    this.recentDone = this.recentDone.filter((item) => item.id !== id);
    this.#doneAt.delete(id);
    if (this.root) this.render();
  }

  #activityWatch: { stop: () => void; tick: () => Promise<void> } | null = null;

  /** Same-tab: move just-confirmed ops (e.g. handoverCall) into the Confirmed list and drop them. */
  private adoptConfirmedOps(): void {
    for (const op of loadDoneOps()) {
      if (this.#doneAt.has(op.id)) continue;
      this.finishOp(op.id);
    }
    // Sign-in already saved a usable session; don't leave "Authorize this browser" on Sent.
    if (this.panel?.sessionReady) {
      for (const op of loadOps()) {
        if (op.id === "chain:session" && op.status !== "error") this.finishOp(op.id);
      }
    }
    // Stripe checkout reports payment/signing, then navigates away with no "done" and no tx hash.
    // After the sponsor has applied the credit, flip "Allow storage payments" instead of spinning to the 10-minute timeout.
    if (this.panel?.paymentsReady) {
      for (const op of loadOps()) {
        if (op.id === "chain:payment" && op.status !== "error" && !op.txHash) this.finishOp(op.id);
      }
    }
  }

  private applyActivityOutcome(id: string, out: ResolveOutcome): void {
    if (out.kind === "confirmed") this.finishOp(id);
    else if (out.kind === "failed") this.failOp(id, out.error);
    else {
      patchOp(id, { detail: out.detail, status: "sent", stage: "confirming" });
      if (this.root) this.render();
    }
  }

  private startActivityWatch(): void {
    this.#activityWatch?.stop();
    this.adoptConfirmedOps();
    this.#activityWatch = startActivityWatch({
      load: () => loadOps().map((op) => ({ id: op.id, kind: op.kind, created: op.created, status: op.status, txHash: op.txHash })),
      apply: (id, out) => this.applyActivityOutcome(id, out),
      waitReceipt: (hash) => this.lookupActivityReceipt(hash),
      creditStatus: async () => {
        const sessionId = rememberedCheckoutSession();
        if (!sessionId) return undefined;
        const status = await Promise.race([
          sponsoredCreditStatus(sessionId, this.chain).catch(() => undefined),
          new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), 8_000)),
        ]);
        return status ? { ...status, sessionId } : undefined;
      },
    });
  }

  private async lookupActivityReceipt(hash: string): Promise<"success" | "reverted" | "unknown"> {
    try {
      const { createPublicClient, http } = await import("viem");
      const client = createPublicClient({ transport: withTransientRetry(http(rpcOf(this.chain))) });
      const receipt = await waitForReceipt(client, hash as `0x${string}`, {
        timeoutMs: 8_000,
        pollMs: 2_000,
        rpcUrls: receiptRpcUrls(this.chain, rpcOf(this.chain)),
      });
      return receipt.status === "success" ? "success" : "reverted";
    } catch {
      return "unknown";
    }
  }

  private listenForOps(): void {
    if (this.#opsListening || typeof window === "undefined") return;
    this.#opsListening = true;
    window.addEventListener("beforeunload", (event) => {
      // The Stripe Checkout redirect is on purpose; the checkout return picks the pending rows back up.
      if (intentionallyLeaving()) return;
      const pending = loadOps().some((op) => op.status === "pending" || op.status === "sent" || op.status === "retrying") || this.busy || this.staged.length > 0;
      if (!pending) return;
      event.preventDefault();
      event.returnValue = "";
    });
    window.addEventListener("storage", (event) => {
      if (event.key === OPS_KEY || event.key === opsStorageKey()) void this.queueRefresh();
      if (event.key === COPIES_KEY) this.render();
    });
    document.addEventListener("pointerdown", (event) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest("[data-menu], [data-action=account], [data-action=new-toggle], [data-action=file-toggle], [data-action=open-datasets]")) return;
      if (!this.newMenu && !this.fileMenu && !this.accountMenu && !this.context) return;
      this.newMenu = false;
      this.fileMenu = false;
      this.accountMenu = false;
      this.toolsMenu = false;
      this.context = null;
      this.root?.querySelectorAll("[data-menu], .sheet-scrim").forEach((node) => node.remove());
      // Removing the scrim mid-gesture would otherwise click whatever sat under it
      // (on a phone, the top-left of the scrim is the nav Menu button). Eat only
      // this pointer's remaining events so a follow-up tap is not swallowed.
      const pointerId = (event as PointerEvent).pointerId;
      const eatPointer = (ev: Event) => {
        if ((ev as PointerEvent).pointerId !== pointerId) return;
        ev.preventDefault();
        ev.stopPropagation();
      };
      const eatClick = (ev: Event) => {
        ev.preventDefault();
        ev.stopPropagation();
        cleanup();
      };
      const cleanup = () => {
        document.removeEventListener("pointerup", eatPointer, true);
        document.removeEventListener("click", eatClick, true);
      };
      document.addEventListener("pointerup", eatPointer, true);
      document.addEventListener("click", eatClick, true);
      window.setTimeout(cleanup, 400);
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && (event.target as HTMLElement | null)?.closest("input[data-testid=move-new-name]")) {
        event.preventDefault();
        void this.addMoveFolder();
        return;
      }
      if (event.key !== "Escape") return;
      if (this.controllerExport && !this.controllerExport.busy) this.controllerExport = null;
      else if (!this.newMenu && !this.fileMenu && !this.share && !this.shortcutsOpen && !this.accountMenu && !this.context && !this.dialog && !this.preview && !this.costsOpen && !this.drawerOpen) return;
      this.drawerOpen = false;
      this.costsOpen = false;
      this.newMenu = false;
      this.fileMenu = false;
      this.share = null;
      this.shortcutsOpen = false;
      this.accountMenu = false;
      this.toolsMenu = false;
      this.context = null;
      this.dialog = null;
      this.revokePreview();
      this.render();
    });
    try {
      const channel = new BroadcastChannel(OPS_CHANNEL);
      channel.onmessage = (event: MessageEvent) => {
        const data = event.data as { want?: string; path?: string; nonce?: string } | null;
        if (data && typeof data.want === "string") {
          // An editor tab opened a file from this drive and asks for its bytes (same origin, decrypted).
          void this.answerOpen(channel, data.want, data.path ?? "", data.nonce ?? "");
          return;
        }
        void this.queueRefresh();
      };
    } catch {
      // BroadcastChannel is optional.
    }
  }

  private async loadQuote(): Promise<void> {
    try {
      const { CALIBRATION_RPC } = await import("./session.js");
      const { Synapse } = await import("@filoz/synapse-sdk");
      const { calibration } = await import("@filoz/synapse-core/chains");
      const { http } = await import("viem");
      const { generatePrivateKey, privateKeyToAccount } = await import("viem/accounts");
      const account = privateKeyToAccount(generatePrivateKey());
      const synapse = Synapse.create({
        account: account.address,
        chain: calibration,
        transport: withTransientRetry(http(CALIBRATION_RPC)),
        source: "fifolders",
      });
      const info = await synapse.storage.getStorageInfo();
      let ratePerMonth: bigint | undefined;
      try {
        const costs = await synapse.storage.getUploadCosts({ dataSize: 1024n * 1024n * 1024n, withCDN: false });
        ratePerMonth = costs.rate.perMonth;
      } catch {
        ratePerMonth = undefined;
      }
      const { quoteFromLive } = await import("./pricing.js");
      this.quote = quoteFromLive({
        perTiBNoCdn: info.pricing.noCDN.perTiBPerMonth,
        perTiBWithCdn: info.pricing.withCDN.perTiBPerMonth,
        ratePerMonth,
      });
      if (this.costsOpen) this.render();
    } catch {
      this.quote = fallbackQuote();
    }
  }

  private saveCurrentView(): void {
    if (!this.owner) return;
    saveView(this.owner, this.volumeName, { nav: this.nav, cwd: this.cwd, volume: this.volumeName });
  }

  private mergePending(entries: Stat[]): Stat[] {
    const ops = loadOps().filter((op) => (op.kind === "upload" || op.kind === "fel-save") && op.path && op.name && op.status !== "done");
    const byPath = new Map(entries.map((entry) => [entry.path, entry]));
    const cwd = this.cwd || "/";
    if (cwd === "/" && this.nav === "drive") {
      for (const name of ["TrePen", "TreGrid", "ProvenDeck", "ProvenBoard", "FiPen", "FiGrid", "Felarumi", "Felanumio"]) {
        const path = `/${name}`;
        if (ops.some((op) => op.path?.startsWith(`${path}/`)) && !byPath.has(path)) {
          byPath.set(path, { name, path, type: "dir", size: 0, mtime: Date.now() });
        }
      }
    }
    for (const op of this.staged) {
      if (op.op !== "mkdir") continue;
      if (parentPath(op.path) !== cwd || byPath.has(op.path)) continue;
      byPath.set(op.path, { name: baseName(op.path), path: op.path, type: "dir", size: 0, mtime: Date.now() });
    }
    for (const op of ops) {
      const parent = parentPath(op.path ?? "/");
      const showHere = parent === cwd;
      if (!showHere || byPath.has(op.path ?? "")) continue;
      byPath.set(op.path ?? "", {
        name: op.name ?? "",
        path: op.path ?? "",
        type: "file",
        size: op.size ?? 0,
        mtime: op.updated,
        mime: op.mime,
        pieceCid: op.pieceCid,
      });
    }
    return [...byPath.values()];
  }

  private async reconcileOps(): Promise<void> {
    if (!this.#opsAdopted) {
      this.#opsAdopted = true;
      for (const op of loadOps()) {
        if (op.kind === "upload" && op.status === "pending" && !op.pieceCid) {
          patchOp(op.id, { status: "error", stage: "interrupted", error: "Upload interrupted" });
        }
      }
    }
    const volume = this.volume;
    // A public read cannot commit; queued editor saves wait for the writable volume (lazy session: ask for it now).
    if (!volume || this.readOnly) {
      if (volume && this.onNeedSession && loadOps().some((op) => op.kind === "fel-save" && op.status !== "done" && op.status !== "error" && op.content)) this.requestSession();
      return;
    }
    let edited = false;
    for (const op of loadOps()) {
      if ((op.kind === "upload" || op.kind === "commit") && op.path && op.pieceCid) {
        try {
          const stat = await volume.stat(op.path);
          if (!stat.pieceCid || stat.pieceCid === op.pieceCid) {
            this.rememberDone(op);
            dropOp(op.id);
          }
        } catch (error) {
          if (!(error instanceof NotFoundError)) throw error;
        }
      }
      if (op.kind !== "fel-save" || !op.path || !op.content || isBlankFelContent(op.content)) continue;
      const target = felTarget(op.path, op.title);
      const path = target.to;
      const decoded = decodeFelSave(path, op.content);
      const next = decoded.bytes;
      try {
        const current = await volume.get(path);
        if (sameBytes(current, next)) {
          this.rememberDone(op);
          dropOp(op.id);
          dropFelPlaceholders(op.path, op.id);
          continue;
        }
      } catch (error) {
        // Not there yet (NotFound), or its bytes are not readable right now (the provider has not confirmed the
        // previous save's piece yet): no dedupe, just save. A read error must not abort the save or the rename.
        if (!(error instanceof NotFoundError)) console.warn("ProvenStorage editor save: could not compare with the saved copy", error);
      }
      // Parent folder and file entry commit with the document bytes, one piece.
      let renameFrom = "";
      if (target.from !== path) {
        try {
          // Manifest lookup only: the old file's bytes may still be on their way to the provider, and a rename moves the entry.
          await volume.stat(target.from);
          renameFrom = target.from;
        } catch (error) {
          if (!(error instanceof NotFoundError)) throw error;
        }
      }
      const stat = await volume.tx(async (draft) => {
        const parent = parentPath(path);
        if (parent !== "/") await draft.mkdir(parent);
        if (renameFrom) await draft.mv(renameFrom, path);
        return draft.put(path, next, { mime: decoded.mime });
      });
      // Optimistic tx returns once the registry commit is broadcast. Wait until the commit lands (or rolls back) before
      // telling ProvenPen the file is saved; the provider's pieces/added confirmation keeps running in the background and a
      // failure there still rolls the save back (Andy, t248u; see LATENCY_GUARD.md "Save completes at the registry commit").
      // The pending save stays in IndexedDB until the provider confirms, so a reload still resumes it (GEL-23).
      await awaitSaveLanding(volume);
      rememberFelTarget(op.path, path, op.title);
      this.rememberDone({ ...op, pieceCid: stat.pieceCid, stage: "saved" });
      dropOp(op.id);
      dropFelPlaceholders(op.path, op.id);
      edited = true;
    }
    if (edited && this.#draft) await this.rebuildDraft();
  }

  private async answerOpen(channel: BroadcastChannel, pieceCid: string, path: string, nonce: string): Promise<void> {
    // The folders as shown, unsaved renames and moves included: an item opened right after a rename lives at its new
    // path only in the draft until the folders save.
    const volume = this.viewVolume() ?? this.volume;
    if (!volume || !path) return;
    try {
      const stat = await volume.stat(path);
      if (stat.pieceCid && pieceCid && stat.pieceCid !== pieceCid) return;
      const bytes = await volume.get(path);
      channel.postMessage({ have: pieceCid, path, nonce, bytes });
    } catch {
      // Not in this volume; the editor falls back to public sources.
    }
  }

  private async retryOp(id: string): Promise<void> {
    const op = loadOps().find((item) => item.id === id);
    if (!op) return;
    if (op.kind === "fel-save" && op.content && !isBlankFelContent(op.content)) {
      patchOp(id, { status: "pending", stage: "saving", error: "" });
      await this.refresh();
      return;
    }
    if (op.kind === "handover" || op.kind === "session" || op.kind === "deposit" || op.kind === "commit" || op.kind === "wallet" || op.txHash) {
      patchOp(id, { status: "sent", stage: "confirming", error: "", detail: "Checking the chain again…", created: Date.now() });
      this.render();
      await this.#activityWatch?.tick();
      return;
    }
    this.toast(op.pieceCid ? "Still waiting for that piece to show up in the Folder." : "Upload interrupted. Choose the file again.");
    this.render();
  }

  /**
   * Live datasets have no in-memory piece map, so this used to return nothing on Synapse.
   * List the dataset's piece CIDs, then read only the ones no folder entry points at.
   */
  private async collectLoose(tree: Stat[]): Promise<LoosePiece[]> {
    // Adopted Filecoin Drive files point at their piece through `located`.
    const referenced = new Set(tree.flatMap((entry) => [...(entry.pieceCid ? [entry.pieceCid] : []), ...(entry.format === "unixfs" && entry.located ? [entry.located] : [])]));
    const storage = this.volume?.storage as
      | { inner?: { pieces?: Map<string, Uint8Array>; list?: () => Promise<string[]>; get?: (cid: string) => Promise<Uint8Array> } }
      | undefined;
    const inner = storage?.inner;
    let cids: string[] = [];
    try {
      cids = inner?.pieces ? [...inner.pieces.keys()] : inner?.list ? await inner.list() : [];
    } catch (error) {
      this.toast(`Could not list dataset pieces: ${errorText(error)}`);
    }
    let details = new Map<string, PieceDetail>();
    try {
      details = new Map((await readPieceDetails()).map((detail) => [detail.pieceCid, detail]));
    } catch (error) {
      console.warn("ProvenStorage piece metadata", error);
    }
    // Rows appear as each piece resolves; the click never waits on the whole dataset.
    const todo = inner?.get ? cids.filter((cid) => !referenced.has(cid)) : [];
    const blobs: { pieceCid: string; bytes: Uint8Array }[] = [];
    for (const [index, pieceCid] of todo.entries()) {
      if (this.nav !== "loose") break;
      this.looseProgress = `Reading pieces ${index + 1} of ${todo.length}…`;
      try {
        blobs.push({ pieceCid, bytes: await inner!.get!(pieceCid) });
      } catch {
        // Unreachable piece: still list it so the count reconciles.
        blobs.push({ pieceCid, bytes: new Uint8Array() });
      }
      if (this.nav === "loose" && this.root) {
        this.looseRows = loosePieces(blobs, referenced, details);
        this.render();
      }
    }
    this.looseProgress = "";
    const rows = loosePieces(blobs, referenced, details);
    const fromDrive = rows.filter((row) => row.origin === "drive").length;
    const inFolders = cids.filter((cid) => referenced.has(cid)).length;
    this.looseSummary = `${cids.length} pieces: ${inFolders} in folders, ${blobs.length - rows.length} manifests, ${rows.length} loose${fromDrive ? ` (${fromDrive} from Filecoin Drive)` : ""}`;
    return rows;
  }

  looseSummary = "";
  looseProgress = "";

  private openAdopt(cids: string[]): void {
    const rows = this.looseRows.filter((row) => cids.includes(row.pieceCid));
    const files = adoptItems(rows, "/").length;
    if (!files) {
      this.toast("Nothing to add: these pieces could not be read.");
      this.render();
      return;
    }
    const plaintext = this.encrypted ? " This Folder is encrypted, but adopted files stay plaintext (they are public on Filecoin already)." : "";
    this.dialog = {
      mode: "adopt",
      title: `Add ${files} ${files === 1 ? "file" : "files"} to your folders`,
      submit: "Add to folders",
      value: "/",
      paths: cids,
      note: `Destination folder. Filecoin Drive folder paths are kept under it. No re-upload: one manifest commit (gas ~0.01 FIL + a penny for the manifest piece). Files keep depending on the Filecoin Drive dataset staying paid.${plaintext}`,
    };
    this.render();
  }

  /** Reference Filecoin Drive pieces from the manifest in one commit. */
  private async adoptPieces(cids: string[], base: string): Promise<void> {
    if (this.volume && this.readOnly && this.onNeedSession) {
      // Lazy session key: set it up now, then add the files right after (no second click).
      this.#afterUpgrade.push(() => this.adoptPieces(cids, base));
      this.toast("Adding to your folders needs a one-time wallet session (1 signature). Adding right after.");
      this.requestSession();
      this.render();
      return;
    }
    if (!this.volume || this.readOnly) {
      this.toast("Finish wallet setup first — adding to your folders needs a commit.");
      this.render();
      return;
    }
    const items = adoptItems(this.looseRows.filter((row) => cids.includes(row.pieceCid)), base);
    if (!items.length) return;
    const id = this.beginOp({ kind: "commit", label: `Add ${items.length} Filecoin Drive ${items.length === 1 ? "file" : "files"} to your folders`, stage: "saving", volume: this.volumeName });
    const ok = await this.run(async () => {
      await withWalletIntent(INTENTS.adopt(items.length), () => this.volume!.adopt(items));
      await awaitSaveLanding(this.volume!);
      this.#draft = null;
      this.#baseline = null;
    });
    if (ok) {
      this.finishOp(id);
      this.toast(`Added ${items.length} ${items.length === 1 ? "file" : "files"} to your folders.`);
    } else if (!this.deferRateLimited(id)) this.failOp(id, "Couldn't add to your folders");
    await this.refresh();
  }
  /** Filecoin Drive directory pieces expanded in the Loose pieces view. */
  looseExpanded = new Set<string>();

  private downloadBytes(bytes: Uint8Array, name: string, mime: string): void {
    saveBytes(bytes, name, mime);
  }
  txlogOpen = false;

  private openFel(stat: Pick<Stat, "name" | "path" | "pieceCid">): void {
    // The item's current name is its path: a rename still being committed can leave `stat.name` on the old name,
    // and the editor would then open with (and save back) the old title.
    const name = stat.path.split("/").pop() || stat.name;
    const kind = felKind(name);
    if (!kind) return;
    const url = appLink(kind, stat.pieceCid ?? "", name, { felarumi: this.felarumiUrl, felanumio: this.felanumioUrl, feladeck: this.feladeckUrl, felaboard: this.provenboardUrl }, {
      path: stat.path,
      volume: this.volumeName,
      owner: this.owner,
    });
    window.open(url, "_blank", "noopener");
  }

  private openPdf(stat: Pick<Stat, "name" | "path" | "pieceCid">): void {
    const name = stat.path.split("/").pop() || stat.name;
    if (!isPdfPath(name)) return;
    const url = pdfAppLink(stat.pieceCid ?? "", name, {
      path: stat.path,
      volume: this.volumeName,
      owner: this.owner,
    }, this.provensignUrl);
    window.open(url, "_blank", "noopener");
  }

  private async downloadLoose(cid: string): Promise<void> {
    const piece = this.looseRows.find((item) => item.pieceCid === cid);
    if (!piece) return;
    if (piece.unixfs === "directory" || piece.unixfs === "car") {
      const base = piece.name.replace(/\.car$/i, "");
      this.downloadBytes(piece.bytes, `${base || cid}.car`, "application/vnd.ipld.car");
      return;
    }
    saveBytes(piece.bytes, piece.name || cid, piece.mime);
  }

  private async openLoose(cid: string): Promise<void> {
    const piece = this.looseRows.find((item) => item.pieceCid === cid);
    if (!piece) return;
    this.revokePreview();
    this.preview = buildPreview(piece.name, piece.mime, piece.bytes);
    this.render();
  }

  private toModel(): ViewModel {
    this.noteTreePlace();
    const target = this.context ? this.entries.find((entry) => entry.path === this.context?.target) : undefined;
    const dialog: DialogState | null = this.dialog
      ? {
          title: this.dialog.title,
          submit: this.dialog.submit,
          value: this.dialog.value,
          testid: this.dialog.mode === "move" ? "move-confirm" : this.dialog.mode === "empty-trash" ? "empty-trash-confirm" : "dialog-submit",
          ...(this.dialog.mode === "empty-trash" ? { bare: true } : {}),
          folders: this.dialog.folders,
          dest: this.dialog.dest,
          ...(this.dialog.note ? { note: this.dialog.note } : {}),
          ...(this.dialog.mode === "adopt" ? { label: "Destination folder", testid: "adopt-confirm" } : {}),
          ...(this.dialog.mode === "shortcut" ? { label: "Folder" } : {}),
        }
      : null;
    const pending = loadOps();
    const dismissed = loadDismissed();
    const activity: ActivityRow[] = [
      ...pending.filter((op) => !(op.status === "error" && dismissed.has(`${op.id}@${op.updated}`))).map((op): ActivityRow => {
        const state = op.status === "error" || op.stage === "failed" ? "failed" as const
          : op.status === "done" || op.stage === "confirmed" ? "confirmed" as const
          : op.status === "retrying" || op.stage === "retrying" ? "retrying" as const
          : "sent" as const;
        return {
          id: op.id,
          label: op.kind === "fel-save" ? `Save “${op.name ?? op.label}” to My Folders` : cleanOpLabel(op.label),
          ...(op.error || op.detail ? { detail: [op.error, op.detail].filter(Boolean).join(" · ") } : {}),
          status: state === "failed" ? "error" : state === "confirmed" ? "done" : state,
          state,
        };
      }),
      ...this.recentDone.map((row) => ({ ...row, elapsedMs: Date.now() - (this.#doneAt.get(row.id) ?? Date.now()) })),
    ].slice(0, 12);
    let available = 0n;
    let rate = 0n;
    if (this.panel?.availableFunds) {
      try {
        available = BigInt(this.panel.availableFunds);
      } catch {
        available = 0n;
      }
    }
    if (this.panel?.lockupRate) {
      try {
        rate = BigInt(this.panel.lockupRate);
      } catch {
        rate = 0n;
      }
    }
    const runway = describeRunway({
      availableFunds: available,
      lockupRatePerEpoch: rate,
      datasetBytes: this.storageUsed,
      known: Boolean(this.panel),
      hasDataset: Boolean(this.panel?.selectedDatasetId || this.panel?.datasets.length || this.volume),
      ...(this.quote ? { datasetFeePerMonth: this.quote.provingPerMonth } : {}),
    });
    const badges: Record<string, string> = {};
    for (const op of pending) {
      if (!op.path) continue;
      if (op.kind === "upload" && (op.status === "pending" || op.status === "sent" || op.status === "retrying")) badges[op.path] = "Saving…";
      if (op.kind === "fel-save") {
        badges[op.path] = op.stage === "saving" ? "Saving…" : op.stage === "saved" ? "Saved" : "Save pending";
      }
    }
    return {
      connected: Boolean(this.volume),
      costsOpen: this.costsOpen,
      costs: {
        perTiB: formatUsd(this.quote.perTiBPerMonth),
        fourGiB: formatUsd(fourGiBLine(this.quote)),
        proving: formatUsd(this.quote.provingPerMonth),
        reserve: formatUsd(this.quote.reserve),
        cdnReserve: formatUsd(this.quote.cdnReserve),
        createFee: formatUsd(this.quote.createFee),
        addPieces: `${formatUsd(this.quote.addPiecesBase)} + ${formatUsd(this.quote.addPiecesEach)} per piece`,
        datasetNote: isSponsored() ? SPONSORED_DATASET_NOTE : datasetBlurb(this.quote),
        depositNote: isSponsored() ? SPONSORED_DEPOSIT_NOTE : depositBlurb(this.quote, "5"),
      },
      chainSteps: this.chainSteps,
      activity,
      activityPending: pending.some((op) => op.status === "pending" || op.status === "sent" || op.status === "retrying") || this.busy,
      runway,
      looseSummary: this.looseSummary,
      looseProgress: this.looseProgress,
      participantCopies: loadCopies().map((copy) => ({ id: copy.id, title: copy.title, from: copy.from, mode: copyTarget(copy).mode })),
      walletPrompts: walletPrompts().map(({ id, what, state, intent }) => ({
        id,
        what,
        state,
        title: intent.title,
        detail: [intent.purpose, `(${intent.cost})`].filter(Boolean).join(" "),
      })),
      setupNote: isSponsored() && this.panel?.paymentsReady && !this.panel?.sessionReady && this.panel?.sessionPending
        ? "Registering this browser on Filecoin… You can browse and stage uploads; the first save waits until the key lands."
        : this.readOnly
        ? this.sessionPending
          ? `Setting up your wallet session (1 signature, one time)… ${this.staged.length ? `${this.staged.length} change${this.staged.length === 1 ? "" : "s"} will save right after` : "your save continues right after"}`
          : this.onNeedSession && this.panel?.paymentsReady && this.panel?.selectedDatasetId
            ? "You can browse now. Your first save sets up a wallet session (1 signature)."
            : "Finishing wallet setup… you can browse meanwhile"
        : "",
      loadState: !this.volume && this.panel && this.loadState === "idle" ? "loading" : this.loadState,
      loadError: this.loadError,
      loadStep: this.loadStep,
      connectStatus: this.connectStatus,
      settling: this.settling,
      loadSlow: this.isLoading() && this.#loadSince > 0 && Date.now() - this.#loadSince > LOAD_SLOW_MS,
      setupStep: this.readOnly ? this.readOnlyStep() : null,
      txlogOpen: this.txlogOpen,
      loose: this.looseRows.map((piece) => ({
        pieceCid: piece.pieceCid,
        name: piece.name,
        size: piece.size,
        uploaded: piece.uploaded,
        mime: piece.mime,
        ...(piece.origin ? { origin: piece.origin, folder: piece.folder ?? "", unixfs: piece.unixfs, expanded: this.looseExpanded.has(piece.pieceCid) } : {}),
        ...(piece.ipfsRoot ? { ipfsRoot: piece.ipfsRoot } : {}),
        ...(piece.children ? { children: piece.children } : {}),
      })),
      badges,
      chain: this.chain,
      mainnetBlocked: this.mainnetBlocked,
      volumeName: this.volumeName,
      openDatasetId: this.openDatasetId,
      encrypt: this.encryptPref,
      encrypted: this.encrypted,
      owner: this.owner,
      nav: this.nav,
      sharedLinks: this.sharedLinks,
      sharedNote: this.sharedNote,
      sharedSettled: this.sharedSettled,
      shortcutPaths: this.folderShortcuts.map((shortcut) => shortcutPath(shortcut)),
      canBack: this.#past.length > 0,
      canForward: this.#future.length > 0,
      cwdLabel: this.cwd,
      crumbs: breadcrumbs(this.nav, this.nav === "trash" ? this.cwd : this.nav === "drive" ? this.cwd : "/", DEFAULT_VOLUME_LABEL),
      query: this.query,
      filtering: this.hasAdvanced(),
      advancedOpen: this.advancedOpen,
      nameFilter: this.nameFilter,
      contentQuery: this.contentQuery,
      sizeFilter: this.sizeFilter,
      modifiedFrom: this.modifiedFrom,
      modifiedTo: this.modifiedTo,
      contentSnippets: Object.fromEntries(this.#contentHits),
      typeFilter: this.typeFilter,
      modifiedFilter: this.modifiedFilter,
      locationFilter: this.locationFilter,
      view: this.view,
      sortKey: this.nav === "storage" ? (this.#storageSort?.key ?? "size") : this.sortKey,
      sortDir: this.nav === "storage" ? (this.#storageSort?.dir ?? -1) : this.sortDir,
      foldersFirst: this.foldersFirst,
      entries: this.entries,
      selected: this.selected,
      cut: this.#clipCut ? this.#clip : [],
      stars: this.stars,
      folderColors: this.folderColors,
      storageUsed: this.storageUsed,
      folderTree: folderBranches(this.folderSnapshot, this.#treeOpen),
      newMenu: this.newMenu,
      fileMenu: this.fileMenu,
      fileActions: this.fileActions(),
      share: this.share,
      shortcutsOpen: this.shortcutsOpen,
      accountMenu: this.accountMenu,
      toolsMenu: this.toolsMenu,
      controllerExportAvailable: Boolean(this.onExportController),
      controllerExport: this.controllerExport,
      ...(this.chainDetailsOpen === undefined ? {} : { chainDetailsOpen: this.chainDetailsOpen }),
      drawerOpen: this.drawerOpen,
      context: this.context
        ? {
            x: this.context.x,
            y: this.context.y,
            trash: this.nav === "trash" || isTrashPath(this.context.target),
            directory: target?.type === "dir" || this.context.target === this.cwd,
            starred: this.context.paths.every((path) => this.stars.has(path)),
            offline: this.offlinePaths.has(this.context.target),
            pdf: Boolean(target && target.type === "file" && isPdfPath(target.name)),
            title: this.context.title || (this.context.paths.length > 1 ? `${this.context.paths.length} items` : baseName(this.context.target)),
            ...(this.context.items ? { items: this.context.items } : {}),
          }
        : null,
      dialog,
      details: this.details,
      downloads: {
        active: this.downloads.active,
        pending: this.downloads.pending,
        error: this.downloads.error,
        finished: this.downloads.finished,
      },
      preview: this.preview,
      ...this.previewEnds(),
      uploads: this.uploads,
      uploadsOpen: this.uploadsOpen,
      offline: this.offline,
      offlineOnly: this.offlineOnly,
      offlinePaths: [...this.offlinePaths],
      toasts: this.toasts,
      dropPath: this.dropPath,
      dragging: this.dragging,
      felarumiUrl: this.felarumiUrl,
      felanumioUrl: this.felanumioUrl,
      feladeckUrl: this.feladeckUrl,
      provenboardUrl: this.provenboardUrl,
      connectError: this.connectError,
      wallets: this.wallets,
      walletRdns: this.walletRdns,
      panel: this.panel,
      setupError: this.setupError,
      privateFallbackNotice: this.privateFallbackNotice,
      preferFullWallet: this.preferFullWallet,
      knownVisitor: this.knownVisitor,
      stagedCount: this.staged.length,
      restoreNote: this.restoreNote,
      autoSaveUploads: this.autoSaveUploads,
      convertOffice: this.convertOffice,
      sessionPrompt: this.readOnly ? null : this.sessionPrompt,
    };
  }

  /** Next wallet step while browsing read-only, named with its purpose and cost. */
  private readOnlyStep(): { action: string; label: string } | null {
    const panel = this.panel;
    if (!panel) return { action: "readonly-connect", label: intentText(INTENTS.connect) };
    // After a sponsored purchase the spare is already approved; factory.assign registers the
    // session key in the background. Do not hold the drive on a blocking setup screen (t163u / instant open).
    // Before payment, still offer Buy storage credits. Writes wait on the addPieces SKR gate.
    if (!panel.paymentsReady) return { action: "fix-payments", label: intentText(INTENTS.approvePayments) };
    if (!panel.selectedDatasetId) return { action: "create-dataset", label: intentText(INTENTS.createDataset) };
    if (!panel.sessionReady) return { action: "authorize", label: intentText(sessionIntent()) };
    return null;
  }

  private async editingVolume(): Promise<Volume> {
    await this.ensureDraft();
    const volume = this.viewVolume();
    if (!volume) throw new Error("Open a Folder first.");
    return volume;
  }

  private async ensureDraft(): Promise<void> {
    if (this.#draftReady || !this.volume) return;
    this.#draftReady = true;
    const saved = loadStaged(this.owner, this.volumeName);
    this.staged = saved.ops;
    if (!saved.ops.length) return;
    this.#baseline = { origins: saved.origins, stars: saved.stars };
    this.#draft = await forkVolume(this.volume);
    await replayStaged(this.#draft, saved.ops);
    if (this.#restoredFromDisk) {
      this.restoreNote = restoreLabel(saved.ops.length);
      this.#restoredFromDisk = false;
    }
  }

  private async rebuildDraft(): Promise<void> {
    if (!this.volume || !this.staged.length) {
      this.#draft = null;
      return;
    }
    this.#draft = await forkVolume(this.volume);
    await replayStaged(this.#draft, this.staged);
  }

  #warnedTooBig = false;
  private persistStaged(): void {
    const kept = saveStaged(this.owner, this.volumeName, {
      ops: this.staged,
      origins: this.#baseline?.origins ?? this.origins,
      stars: this.#baseline?.stars ?? [...this.stars],
    });
    if (kept) this.#warnedTooBig = false;
    else if (!this.#warnedTooBig && !(this.autoSaveUploads)) {
      this.#warnedTooBig = true;
      this.toast(STAGED_TOO_BIG);
    }
  }

  private async stage(ops: StagedOp[], opts?: { autosave?: boolean }): Promise<void> {
    if (!this.volume || !ops.length) return;
    await this.ensureDraft();
    if (!this.#baseline) this.#baseline = { origins: { ...this.origins }, stars: [...this.stars] };
    if (!this.#draft) {
      this.#draft = await forkVolume(this.volume);
      if (this.staged.length) await replayStaged(this.#draft, this.staged);
    }
    await replayStaged(this.#draft, ops);
    this.staged = [...this.staged, ...ops];
    this.persistStaged();
    if (opts?.autosave && this.autoSaveUploads) await this.saveStaged();
    else await this.refresh();
  }

  private async saveStaged(): Promise<void> {
    saveTrace("save.start", `staged=${this.staged.length} volume=${Boolean(this.volume)} readOnly=${this.readOnly}`);
    if (!this.volume || !this.staged.length) return;
    if (this.readOnly) {
      this.#saveWanted = true;
      if (this.onNeedSession) {
        if (!this.sessionPending) this.toast("Saving needs a one-time wallet session (1 signature). Your changes save right after.");
        this.requestSession();
      } else this.toast("Kept as unsaved changes — they save once wallet setup finishes.");
      await this.refresh();
      return;
    }
    const ops = this.staged.filter((op) => !this.#savingOps.has(op));
    if (!ops.length) {
      await this.refresh();
      return;
    }
    const label = saveLabel(ops.length);
    const id = this.beginOp({ kind: "commit", label, stage: "saving", volume: this.volumeName });
    for (const op of ops) this.#savingOps.add(op);
    // Upload window: an item is complete once the provider accepted its addPieces (the root piece is parked). The commit
    // landing and the provider's confirmation continue in the Transaction Log (t271u).
    const putPaths = new Set(ops.filter((op) => op.op === "put").map((op) => op.path));
    const completeRows = () => {
      for (const row of this.uploads) {
        if (putPaths.has(row.id) && (row.status === "uploading" || row.status === "waiting")) {
          row.status = "done";
          row.progress = 100;
        }
      }
      this.render();
    };
    let parkedCid = "";
    let rolled = "";
    let landing: (() => Promise<void>) | null = null;
    const onRoll = (event: Event) => {
      const detail = (event as CustomEvent<{ error?: string; pieceCid?: string }>).detail ?? {};
      // Only this save's piece: another save's rollback is its own.
      if (parkedCid && detail.pieceCid && detail.pieceCid !== parkedCid) return;
      rolled = String(detail.error ?? "Save was rolled back");
    };
    const ok = await this.run(async () => {
      // Pieces the live tree used before a Delete forever: the ones it releases are removed now.
      const before = ops.some((op) => op.op === "rm") ? new Set(await this.volume!.referencedPieces().catch(() => [] as string[])) : null;
      if (typeof window !== "undefined") window.addEventListener(SAVE_ROLLED_BACK_EVENT, onRoll);
      try {
        await withWalletIntent(INTENTS.save(ops.length), () =>
          this.volume!.tx(
            async (draft) => {
              await replayStaged(draft, ops);
            },
            {
              onParked: (pieceCid) => {
                parkedCid = pieceCid;
                completeRows();
              },
            },
          ),
        );
      } catch (error) {
        if (typeof window !== "undefined") window.removeEventListener(SAVE_ROLLED_BACK_EVENT, onRoll);
        throw error;
      }
      saveTrace("save.tx.done");
      // The registry commit is broadcast. Landing, cleanup and the Tx Log entry finish off the write queue, so the next
      // upload can start its byte transfer while this commit confirms (its own commit still waits for this one to land).
      landing = async () => {
        try {
          await awaitSaveLanding(this.volume!);
          saveTrace("save.landed");
          if (rolled) throw new Error(rolled);
        } finally {
          if (typeof window !== "undefined") window.removeEventListener(SAVE_ROLLED_BACK_EVENT, onRoll);
        }
        for (const op of ops) {
          if (op.op !== "put") continue;
          try {
            const stat = await this.volume!.stat(op.path);
            if (stat.pieceCid) {
              rememberPiece({
                pieceCid: stat.pieceCid,
                name: baseName(op.path),
                mime: op.mime,
                size: stat.size,
                uploaded: Date.now(),
                path: op.path,
              });
            }
          } catch (error) {
            if (!(error instanceof NotFoundError)) throw error;
          }
        }
        this.staged = this.staged.filter((op) => !ops.includes(op));
        if (!this.staged.length) {
          this.#draft = null;
          this.#baseline = null;
        }
        this.restoreNote = "";
        this.persistStaged();
        saveTrace("save.staged.cleared");
        await this.rememberCopies();
        saveTrace("save.copies.remembered");
        if (before) await this.scheduleUnreferenced(before);
      };
    });
    saveTrace("save.end", `ok=${ok}`);
    const finishLanding = async (inline: boolean): Promise<void> => {
      let landed = ok;
      if (ok && landing) {
        try {
          await landing();
        } catch (error) {
          landed = false;
          if (!rolled) this.toast(errorText(error));
        }
      }
      for (const op of ops) this.#savingOps.delete(op);
      for (const row of this.uploads) {
        if (row.status === "waiting") {
          row.status = landed ? "done" : "error";
          row.progress = 100;
        } else if (!landed && putPaths.has(row.id) && row.status === "done" && rolled) row.status = "error";
      }
      if (landed) this.finishOp(id);
      else if (!this.deferRateLimited(id)) this.failOp(id, "Couldn't save");
      if (landed) await (inline ? this.refresh() : this.queueRefresh());
      else if (this.root) this.render();
    };
    if (!ok) {
      await finishLanding(true);
      return;
    }
    // Nothing left to wait for (a confirmed commit, or one that landed already): finish inline.
    if (!this.volume?.commitLanding) {
      await finishLanding(true);
      return;
    }
    const tracked = finishLanding(false).catch(() => undefined);
    this.#landings.add(tracked);
    void tracked.finally(() => this.#landings.delete(tracked));
  }

  private scopeKey(): string {
    const chainId = this.chain === "mainnet" ? 314 : 314159;
    return `${chainId}:${this.owner.toLowerCase()}:${this.volumeName}`;
  }

  private removalScheduled(stat: Stat): boolean {
    const piece = stat.located || "";
    if (!piece) return false;
    const record = loadRemovals(this.scopeKey())[piece];
    return Boolean(record && Object.keys(record).length);
  }

  private async rememberCopies(): Promise<void> {
    if (!this.volume) return;
    // The event log can lag our own commit: the volume's head never does.
    const head = (await this.volume.headPiece?.().catch(() => "")) || (await this.volume.history()).at(-1)?.pieceCid;
    if (!head) return;
    rememberConfirmedCopies(this.scopeKey(), head);
  }

  /**
   * After Delete forever: remove the pieces holding the deleted files' current bytes (released by
   * this save), plus versions past the retention window (30 days / newest 100). Everything else stays
   * browsable in Manage versions.
   */
  private async scheduleUnreferenced(before: ReadonlySet<string> = new Set()): Promise<void> {
    if (!this.volume) return;
    const live = new Set(await this.volume.referencedPieces());
    const history = await this.volume.history();
    const released = [...before].filter((piece) => !live.has(piece));
    const eligible = [...new Set([...released, ...versionsEligibleForRemoval(history, live)])];
    const scope = this.scopeKey();
    const catalog = loadCopyCatalog(scope);
    const checkpoint = loadCheckpoint(scope);
    const records = loadRemovals(scope);
    const adapters = this.removalAdapters ?? localRemovalAdapters();
    const unresolved: string[] = [];
    for (const piece of eligible) {
      const datasetIds = datasetIdsForRemoval({
        copies: catalog[piece],
        pieceCid: piece,
        checkpoint,
        openDatasetId: this.openDatasetId,
      });
      if (!datasetIds.length) {
        unresolved.push(piece);
        continue;
      }
      const file = { pieceCid: piece, datasetIds, checkpoints: { ...(records[piece] ?? {}) } };
      await schedulePieceRemovals(file, async (datasetId, next) => {
        const current = { ...(records[piece] ?? {}) };
        if (next) current[datasetId] = next;
        else delete current[datasetId];
        records[piece] = current;
        saveRemovals(scope, records);
      }, adapters);
    }
    if (unresolved.length) {
      this.toast(
        unresolved.length === 1
          ? "Couldn't schedule storage removal for a deleted file — no dataset is on record."
          : `Couldn't schedule storage removal for ${unresolved.length} deleted files — no dataset is on record.`,
      );
    }
  }

  private async recoverPendingUpload(): Promise<void> {
    const saved = loadCheckpoint(this.scopeKey());
    if (!saved || saved.phase === "complete" || saved.phase === "failed") return;
    const next = await recoverReplication(saved, async () => "pending");
    saveCheckpoint(this.scopeKey(), next);
    if (next.error) this.toast(next.error);
    this.render();
  }

  private async discardStaged(): Promise<void> {
    if (this.#baseline) {
      this.origins = { ...this.#baseline.origins };
      this.stars = new Set(this.#baseline.stars);
      this.writeOrigins();
      this.writeStars();
    }
    this.staged = [];
    this.#draft = null;
    this.#baseline = null;
    this.restoreNote = "";
    this.persistStaged();
    await this.refresh();
  }
}

async function describeShare(bytes: Uint8Array): Promise<{ ipfs: string; importedCar: boolean }> {
  try {
    const roots = readCarRoots(bytes);
    const root = roots[0];
    if (!root) throw new CarArchiveError("The CAR archive needs at least one root CID for Drive to track and retrieve it.");
    return { ipfs: root, importedCar: true };
  } catch (error) {
    if (error instanceof CarArchiveError) throw error;
    return { ipfs: await contentCid(bytes), importedCar: false };
  }
}

function localRemovalAdapters(): RemovalAdapters {
  return {
    async listPieceIds() {
      return ["1"];
    },
    async scheduled() {
      return new Set();
    },
    async submit() {
      return { hash: "0xlocal" };
    },
    async resolve(_datasetId, checkpoint) {
      return { status: "success", hash: checkpoint.transactionHash ?? "0xlocal" };
    },
  };
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false;
  for (let i = 0; i < a.byteLength; i += 1) if (a[i] !== b[i]) return false;
  return true;
}

function placeLabel(path: string): string {
  const parts = path.split("/").filter(Boolean);
  return ["My Folders", ...parts].join(" / ");
}

function remap(path: string, from: string, to: string): string {
  if (path === from) return to;
  if (path.startsWith(`${from}/`)) return to + path.slice(from.length);
  return path;
}

function errorText(error: unknown): string {
  console.error("ProvenStorage error", error);
  if (error instanceof CasConflictError) {
    return error.paths.length
      ? `Couldn't save. Conflicting changes at ${error.paths.join(", ")}.`
      : "Couldn't save because of a conflicting edit.";
  }
  return friendlyError(error) || "Something went wrong.";
}

function readJson<T>(key: string): T | null {
  const raw = localStorage.getItem(key);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function toBlob(bytes: Uint8Array, mime: string): Blob {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new Blob([copy], { type: mime });
}

function captureFocus(root: HTMLElement): { testid: string; start: number; end: number } | null {
  const element = document.activeElement as HTMLInputElement | null;
  if (!element || !root.contains(element)) return null;
  const testid = element.getAttribute("data-testid");
  if (!testid) return null;
  const length = typeof element.value === "string" ? element.value.length : 0;
  let start = length;
  let end = length;
  try {
    start = element.selectionStart ?? length;
    end = element.selectionEnd ?? length;
  } catch {
    // Elements without text selection (select, div[tabindex]) keep focus only.
  }
  return { testid, start, end };
}

function restoreFocus(root: HTMLElement, saved: { testid: string; start: number; end: number } | null): void {
  if (!saved) return;
  const element = root.querySelector<HTMLInputElement>(`[data-testid="${saved.testid}"]`);
  if (!element) return;
  element.focus();
  try {
    element.setSelectionRange?.(saved.start, saved.end);
  } catch {
    // Not a text field.
  }
}
