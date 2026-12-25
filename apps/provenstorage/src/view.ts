import { CONTROLLER_EXPIRY_CHOICES } from "./limited-controller.js";
import type { SharedLink } from "./shared-with-me.js";
import { fileEventLabel, type FileEvent } from "./file-activity.js";
import { visibilityBadge } from "./private/visibility.js";
import { isDriveSource } from "./drive-pieces.js";
import { LEGACY_NAME_KEY, SESSION_NAME_KEYS, WALLET_KEY, avatarHtml, cachedIdentity, isAddress, pickDisplayName, type ResolvedIdentity } from "provenperson/view";
import { friendlyError, isOutOfCreditError } from "./friendly-error.js";
import { SPONSORED_FIRST_PURCHASE_NOTE, DEFAULT_SPONSOR_LIMITS, isSponsored, sponsoredPurchaseUsd } from "./sponsored.js";
import type { HistoryEntry, Stat } from "fil-folders";
import type { ChainStepView } from "./chain-step.js";
import { felaboardSvg, feladeckSvg, felanumioSvg, felarumiSvg, logoSvg } from "./icons.js";
import { identiconSvg } from "./identicon.js";
import { datasetLabel, latestDatasetId, type SessionGate, type WalletPanel } from "./onboarding-logic.js";
import {
  type FelKind,
  type NavId,
  type SortKey,
  type ViewMode,
  escapeHtml,
  FOLDER_COLORS,
  felKind,
  guessMime,
  folderColorHex,
  formatBytes,
  formatWhen,
  materialIcon,
  shortAddress,
  LOCATION_FILTERS,
  MODIFIED_FILTERS,
  TYPE_FILTERS,
  locationFilterLabel,
  parentPath,
  statusCount,
  type FolderBranch,
  recentGroup,
  isTrashPath,
  modifiedFilterLabel,
  typeFilterLabel,
  type LocationFilter,
  type ModifiedFilter,
  type TypeFilter,
} from "./model.js";
import { gatewayUrl, groupByFolder } from "./drive-pieces.js";
import type { UnixfsEntry } from "./unixfs.js";
import { DOCS_COSTS_URL, type Runway } from "./pricing.js";
import { volumeLabel } from "./session.js";
import type { PreviewData } from "./preview/build.js";
import { previewActionsHtml, previewBodyHtml } from "./preview/body.js";

export interface UploadRow {
  id: string;
  name: string;
  progress: number;
  status: "uploading" | "waiting" | "done" | "error";
}

export interface ToastRow {
  id: string;
  text: string;
  action?: string;
  actionLabel?: string;
}

export interface PreviewState extends PreviewData {
  /** No source had the bytes right now: show "unavailable" with Retry for this path. */
  unavailable?: string;
  /** Bytes are on their way: show "Opening…" at once, never a silent wait. */
  loading?: boolean;
  /** Image scale. 1 fits the preview. */
  zoom?: number;
  /** Clockwise quarter-turns, in degrees. */
  rotation?: number;
}

export interface DialogState {
  title: string;
  submit: string;
  value: string;
  testid: string;
  folders?: { path: string; label: string }[];
  dest?: string;
  note?: string;
  label?: string;
  /** Confirm-only dialog: no name field. */
  bare?: boolean;
}

export interface ContextItem {
  action?: string;
  href?: string;
  icon: string;
  label: string;
  cid?: string;
  path?: string;
}

export interface FileActions {
  trash: boolean;
  directory: boolean;
  starred: boolean;
  /** One item, or the open folder when nothing is selected. */
  canShare: boolean;
  count: number;
  /** Nothing is selected, and the open place is a folder, including My Folders. */
  place: boolean;
  /** The open folder is inside My Folders, so it can be renamed, moved, or trashed. */
  nested: boolean;
  /** The one selected file already has an offline copy. */
  offline?: boolean;
  /** The one selected file is a PDF that ProvenSign can open. */
  pdf?: boolean;
}

export interface ContextState {
  x: number;
  y: number;
  trash: boolean;
  directory: boolean;
  starred: boolean;
  offline?: boolean;
  /** The target file is a PDF that ProvenSign can open. */
  pdf?: boolean;
  /** Bottom-sheet heading on phones: the file name, or "N items". */
  title?: string;
  /** Loose pieces and UnixFS entries: actions launched from the row's ⋮. */
  items?: ContextItem[];
}

export interface ActivityRow {
  id: string;
  label: string;
  status: "pending" | "sent" | "retrying" | "done" | "error";
  /** Visible Transaction log state for unconfirmed work. */
  state?: "sent" | "retrying" | "confirmed" | "failed";
  /** Secondary detail: cost, error, stage. Never in the title. */
  detail?: string;
  /** Done rows: ms already elapsed of the 10 s auto-dismiss. */
  elapsedMs?: number;
}

export interface LooseRow {
  pieceCid: string;
  name: string;
  size: number;
  uploaded: number;
  mime: string;
  folder?: string;
  ipfsRoot?: string;
  origin?: "drive";
  unixfs?: "file" | "directory" | "car";
  children?: UnixfsEntry[];
  expanded?: boolean;
}

export interface CostView {
  perTiB: string;
  fourGiB: string;
  proving: string;
  reserve: string;
  cdnReserve: string;
  createFee: string;
  addPieces: string;
  datasetNote: string;
  depositNote: string;
}

export interface ViewModel {
  connected: boolean;
  costsOpen: boolean;
  costs: CostView;
  chainSteps: ChainStepView[];
  activity: ActivityRow[];
  activityPending: boolean;
  runway: Runway;
  loose: LooseRow[];
  /** "N pieces: X in folders, Y manifests, Z loose" so the dataset count reconciles. */
  looseSummary: string;
  /** Loose view still resolving pieces, e.g. "Reading pieces 3 of 12…". */
  looseProgress?: string;
  txlogOpen: boolean;
  offlineOnly?: boolean;
  offlinePaths?: string[];
  /** Phones/tablets: the nav is a drawer behind the app bar's menu button. */
  drawerOpen?: boolean;
  badges: Record<string, string>;
  chain: "calibration" | "mainnet";
  mainnetBlocked: boolean;
  volumeName: string;
  /** Dataset the open volume is bound to (empty while loading or on the connect screen). */
  openDatasetId?: string;
  encrypt: boolean;
  encrypted: boolean;
  owner: string;
  nav: NavId;
  sharedLinks?: SharedLink[];
  sharedNote?: string;
  sharedSettled?: boolean;
  /** Paths that open another file or folder. */
  shortcutPaths?: string[];
  canBack?: boolean;
  canForward?: boolean;
  cwdLabel: string;
  crumbs: { label: string; path: string }[];
  query: string;
  filtering?: boolean;
  advancedOpen?: boolean;
  nameFilter?: string;
  contentQuery?: string;
  sizeFilter?: string;
  modifiedFrom?: string;
  modifiedTo?: string;
  /** Path to a snippet from inside the file, for the current search. */
  contentSnippets?: Record<string, string>;
  /** Search type chip. Ignored until there is a query. */
  typeFilter?: TypeFilter;
  /** Search modified chip. Ignored until there is a query. */
  modifiedFilter?: ModifiedFilter;
  /** Search location chip. Ignored until there is a query. */
  locationFilter?: LocationFilter;
  view: ViewMode;
  sortKey: SortKey;
  sortDir: 1 | -1;
  /** When false, folders sort in with files. Default is folders first. */
  foldersFirst?: boolean;
  entries: Stat[];
  selected: string[];
  /** Paths dimmed after Ctrl+X, until they are pasted or copied over. */
  cut?: string[];
  stars: Set<string>;
  folderColors?: Record<string, string>;
  storageUsed: number;
  /** Sidebar folder tree. Missing means the caller has no tree yet. */
  folderTree?: FolderBranch[];
  newMenu: boolean;
  /** File menu in the list toolbar (Share and the other file actions). */
  fileMenu?: boolean;
  /** What the File menu acts on. Missing in older callers: the menu stays closed. */
  fileActions?: FileActions;
  /** Share dialog. A link anyone can copy. No per-person roles. */
  share?: { name: string; url: string; note: string } | null;
  /** Keyboard shortcut list (Ctrl+/). */
  shortcutsOpen?: boolean;
  accountMenu: boolean;
  toolsMenu?: boolean;
  /** Export LimitedController confirm dialog (null = closed). */
  /** Show the Tools item (a sponsored account with an exporter wired). */
  controllerExportAvailable?: boolean;
  controllerExport?: { expiry: string; includeOwner: boolean; busy: boolean; error: string } | null;
  /** User's choice for the Transaction log's "On-chain details"; undefined = use the default. Survives re-renders. */
  chainDetailsOpen?: boolean;
  context: ContextState | null;
  dialog: DialogState | null;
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
    contains?: string;
    openedAt?: number;
    description?: string;
    events?: FileEvent[];
  } | null;
  downloads: {
    active: { id: string; name: string; stage: string } | null;
    pending: { id: string; name: string }[];
    error: string | null;
    finished: { name: string; path?: string }[];
  };
  preview: PreviewState | null;
  /** Another file sits before or after the one in the preview. */
  previewPrev?: boolean;
  previewNext?: boolean;
  uploads: UploadRow[];
  /** null = automatic (open while uploading or on errors, collapsed once all are done, like Drive). */
  uploadsOpen?: boolean | null;
  offline?: boolean;
  toasts: ToastRow[];
  walletPrompts: WalletPromptView[];
  /** Copies participants saved while the owner was away; the owner can bring each into their drive. */
  participantCopies?: { id: string; title: string; from: string; mode: "version" | "side" }[];
  /** Shown while the drive is browsable but wallet setup still runs. */
  setupNote: string;
  loadState?: "idle" | "loading" | "ok" | "error";
  loadStep?: string;
  /** Landing card status while "Create a new storage folder" / Sign in is in flight. */
  connectStatus?: string;
  /** Post-Checkout settling card: shown while the account settles; the drive replaces it the moment it is usable. */
  settling?: boolean;
  loadSlow?: boolean;
  loadError?: string;
  setupStep: { action: string; label: string } | null;
  dropPath: string | null;
  dragging: boolean;
  felarumiUrl: string;
  felanumioUrl: string;
  feladeckUrl: string;
  provenboardUrl?: string;
  connectError: string;
  wallets: { rdns: string; name: string }[];
  walletRdns: string;
  panel: WalletPanel | null;
  setupError: string;
  /** Set when a passkey without PRF fell back to a public first dataset. */
  privateFallbackNotice?: string;
  /** Re-open the connect screen with Connect full wallet expanded. */
  preferFullWallet?: boolean;
  /** False: this browser never opened or created a drive, so the landing page shows only Create. Undefined/true: sign-in first. */
  knownVisitor?: boolean;
  stagedCount: number;
  restoreNote: string;
  autoSaveUploads: boolean;
  convertOffice?: boolean;
  /** Non-blocking session renewal. `expired` waits for Renew before the action retries. */
  sessionPrompt: Exclude<SessionGate, "ok"> | null;
}

export function renderApp(model: ViewModel): string {
  return renderScreen(model) + renderWalletPrompts(model.walletPrompts);
}

/** Wallet-waiting toasts on every screen, so a hidden MetaMask pop-up is never a mystery. */
function renderWalletPrompts(prompts: WalletPromptView[]): string {
  if (!prompts.length) return "";
  return `<div class="wallet-prompts" data-testid="wallet-prompts" aria-live="assertive">${prompts
    .map((prompt) =>
      prompt.state === "waiting"
        ? `<div class="toast wallet-toast" data-testid="wallet-prompt" data-state="waiting"><span class="spinner" aria-hidden="true"></span><span>Check your wallet — <strong data-testid="wallet-prompt-title">${escapeHtml(prompt.title)}</strong>${prompt.detail ? `<small data-testid="wallet-prompt-detail"> ${escapeHtml(prompt.detail)}</small>` : ""}</span></div>`
        : `<div class="toast wallet-toast" data-testid="wallet-prompt" data-state="rejected">Signature rejected — ${escapeHtml(prompt.title)}
            <button type="button" data-action="wallet-retry" data-id="${prompt.id}" data-testid="wallet-retry">Retry</button>
            <button type="button" data-action="wallet-cancel" data-id="${prompt.id}" data-testid="wallet-cancel" aria-label="Cancel">×</button></div>`,
    )
    .join("")}</div>`;
}

export interface WalletPromptView {
  id: number;
  what: string;
  title: string;
  detail: string;
  state: "waiting" | "rejected";
}

/** True while the post-Checkout settling card should stand in for the landing / the "Opening…" shell (never over a setup problem). */
function settlingScreen(model: ViewModel): boolean {
  if (model.connected || !model.settling) return false;
  const panel = model.panel;
  if (!panel) return true;
  const ready = Boolean(panel.selectedDatasetId && panel.paymentsReady && (panel.sessionReady || isSponsored()));
  return ready && !model.setupError && model.loadState !== "error";
}

function renderScreen(model: ViewModel): string {
  if (settlingScreen(model)) return renderSettling(model);
  if (!model.connected) return model.panel ? renderSetupShell(model) : renderConnect(model);
  return `<div class="shell" data-drawer="${model.drawerOpen ? "open" : "closed"}">
    ${renderTop(model)}
    ${privateFallbackBanner(model)}
    ${renderNav(model)}
    ${renderDrawerScrim(model)}
    <main class="workspace" aria-label="Files">
      ${renderBrowser(model)}
      ${model.details ? renderDetails(model.details, model.owner, model.stars.has(model.details.stat.path), model.query, model.offlinePaths?.includes(model.details.stat.path) ?? false) : ""}
    </main>
    <button class="fab" data-testid="new-fab" data-action="new-toggle" type="button" aria-label="New: folder, upload, ProvenPen, ProvenGrid, ProvenDeck, or ProvenBoard" ${model.mainnetBlocked ? "disabled" : ""}><span class="material-symbols-outlined" aria-hidden="true">add</span></button>
    ${model.newMenu || model.context || model.accountMenu || model.fileMenu ? `<div class="sheet-scrim" data-testid="sheet-scrim" aria-hidden="true"></div>` : ""}
    ${model.newMenu ? renderNewMenu() : ""}
    ${model.costsOpen ? renderCosts() : ""}
    ${renderToolsModal(model)}
    ${renderControllerExport(model)}
    ${model.txlogOpen ? renderTxlog(model) : ""}
    ${model.accountMenu ? renderAccount(model) : ""}
    ${model.context ? renderContext(model.context) : ""}
    ${model.share ? renderShare(model.share) : ""}
    ${model.shortcutsOpen ? renderShortcuts() : ""}
    ${model.advancedOpen ? renderAdvancedSearch(model) : ""}
    ${model.dialog ? renderDialog(model.dialog) : ""}
    ${model.preview ? renderPreview(model.preview, Boolean(model.previewPrev), Boolean(model.previewNext)) : ""}
    ${renderToasts(model.toasts)}
    ${renderUploads(model)}
    ${model.offline ? `<div class="offline-chip" data-testid="offline-chip" role="status">You're offline. You can browse what's loaded; reconnect to upload or save changes.</div>` : ""}
  </div>`;
}

/** After Checkout: show payment-received status while the account settles. The drive replaces this card the moment it is usable. */
function renderSettling(model: ViewModel): string {
  const status = model.loadStep || "Setting up your storage account…";
  return `<div class="connect">
    <div class="connect-card" data-testid="settling">
      ${logoSvg(56)}
      <h1>Payment received</h1>
      <p class="lede">We're finishing setting up your storage. This only takes a few seconds.</p>
      <p class="note connect-status" data-testid="settling-status" role="status"><span class="spinner" aria-hidden="true"></span> <span>${escapeHtml(status)}</span></p>
    </div>
  </div>`;
}

function renderConnect(model: ViewModel): string {
  return `<div class="connect">
    <form class="connect-card" data-testid="connect">
      ${logoSvg(56)}
      <h1>ProvenStorage</h1>
      ${isSponsored()
        ? `<p class="lede">${model.knownVisitor === false ? "Store your files on Filecoin." : "Sign in to your folders on Filecoin."}</p>${sponsoredSignIn(model)}`
        : `<p class="lede">A Folder on Filecoin. Files live in pieces. The registry head is the current snapshot.</p>
      <label class="field">Folder name
        <input data-testid="volume-name" name="volume" value="${escapeHtml(volumeLabel(model.volumeName))}" autocomplete="off" />
      </label>
      ${walletPicker(model)}
      <label class="check"><input data-testid="encrypt" name="encrypt" type="checkbox" ${model.encrypt ? "checked" : ""}/> Encrypt this Folder</label>
      <button class="primary" data-testid="connect-wallet" type="submit">Connect wallet</button>`}
      <p class="note" data-testid="mainnet-note" ${model.mainnetBlocked ? "" : "hidden"}>Registry not deployed</p>
      ${model.connectStatus && !model.connectError ? `<p class="note connect-status" data-testid="connect-status" role="status"><span class="spinner" aria-hidden="true"></span> <span>${escapeHtml(model.connectStatus)}</span></p>` : ""}
      ${model.connectError ? `<p class="error" data-testid="connect-error">${escapeHtml(friendlyError(model.connectError))}</p>` : ""}
    </form>
  </div>`;
}

const isPasskeyRdns = (rdns: string) => rdns === "passkey" || rdns.startsWith("passkey:");

/**
 * Gasless landing: sign in with an existing passkey is first and primary; creating a named volume is second;
 * a full wallet (and wallet-only options like encryption) stays under "Connect full wallet".
 */
const SIGN_IN_LABEL = "Sign in to an existing storage folder";

function sponsoredSignIn(model: ViewModel): string {
  const passkeys = model.wallets.filter((wallet) => isPasskeyRdns(wallet.rdns));
  const wallets = model.wallets.filter((wallet) => !isPasskeyRdns(wallet.rdns));
  const saved = passkeys.some((wallet) => wallet.rdns === "passkey");
  const button = (rdns: string, label: string, primary: boolean, testid: string) =>
    passkeys.some((wallet) => wallet.rdns === rdns) ? `<button class="${primary ? "primary" : ""}" type="submit" name="wallet" value="${rdns}" data-testid="${testid}">${label}</button>` : "";
  const walletOptions = wallets.map((wallet) => `<option value="${escapeHtml(wallet.rdns)}" ${wallet.rdns === model.walletRdns ? "selected" : ""}>${escapeHtml(wallet.name)}</option>`).join("");
  const canCreate = passkeys.some((wallet) => wallet.rdns === "passkey:new");
  const signIn = saved
    ? `${button("passkey", SIGN_IN_LABEL, true, "passkey-continue")}${button("passkey:existing", "Use a passkey from another device", false, "passkey-existing")}`
    : button("passkey:existing", SIGN_IN_LABEL, true, "passkey-existing");
  const price = sponsoredPurchaseUsd(DEFAULT_SPONSOR_LIMITS, true);
  const signInBox = `<div class="connect-option passkey-signin" data-testid="passkey-signin">
      ${signIn}
      ${passkeys.length ? `<p class="note">Use the passkey (Face ID, Touch ID, Windows Hello or a security key) that already owns your storage account.</p>` : `<p class="note" data-testid="passkey-unavailable">This browser has no passkey support. Connect a full wallet below.</p>`}
    </div>`;
  const createBox = canCreate
    ? `<div class="connect-option create-box" data-testid="create-volume">
      <h2 class="connect-option-title" data-testid="create-title">Create a new storage folder, just $${price}</h2>
      <p class="note create-pitch" data-testid="create-pitch">No need for a crypto wallet.</p>
      <p class="note create-setup-fee" data-testid="create-setup-fee">${escapeHtml(SPONSORED_FIRST_PURCHASE_NOTE)}</p>
      <p class="note processing-fees" data-testid="create-processing-fees">Processing fees apply</p>
      ${button("passkey:new", "Create a new storage folder", true, "passkey-new")}
    </div>`
    : "";
  const advanced = `<details class="advanced" data-testid="advanced" ${passkeys.length && !model.preferFullWallet ? "" : "open"}>
      <summary>Connect full wallet</summary>
      ${wallets.length ? `<label class="field">Wallet <select name="wallet-pick" data-testid="wallet-pick">${walletOptions}</select></label>` : `<p class="note">No browser wallet found.</p>`}
      <label class="check"><input data-testid="encrypt" name="encrypt" type="checkbox" ${model.encrypt ? "checked" : ""}/> Encrypt this Folder (wallet only)</label>
      <button type="submit" name="wallet" value="" data-testid="connect-wallet">Connect full wallet</button>
    </details>`;
  // A browser that has never opened or created a drive sees only Create; sign-in sits behind a small link.
  if (model.knownVisitor === false && canCreate)
    return `${createBox}
    <details class="have-drive" data-testid="have-drive" ${model.connectError || model.preferFullWallet ? "open" : ""}>
      <summary data-testid="have-drive-link">I already have folders</summary>
      ${signInBox}
      ${advanced}
    </details>`;
  return `${signInBox}${createBox}
    ${advanced}`;
}

/** Gasless mode: available USDFC credit and a card top-up (Stripe Checkout). */
function sponsoredCredits(model: ViewModel, buttonClass: string): string {
  const panel = model.panel;
  if (!panel) return "";
  const ready = panel.paymentsReady;
  const status = ready ? `<p class="account-line status ok" data-testid="payment-status">Storage payment ready</p>` : "";
  const balance = ready ? `<p class="account-line status ok" data-testid="credit-balance">Storage credits: ${escapeHtml(panel.deposit)} USDFC available</p>` : "";
  return `${status}${balance}
    <button type="button" class="${ready ? "" : buttonClass}" data-action="${ready ? "add-funds" : "fix-payments"}" data-testid="${ready ? "add-credits" : "fix-payments"}">${ready ? "Add credits" : "Buy storage credits"}</button>
    <p class="note">${escapeHtml(model.costs.depositNote)}</p>`;
}

function walletPicker(model: ViewModel): string {
  if (model.wallets.length < 2) return "";
  const options = model.wallets
    .map(
      (wallet) =>
        `<option value="${escapeHtml(wallet.rdns)}" ${wallet.rdns === model.walletRdns ? "selected" : ""}>${escapeHtml(wallet.name)}</option>`,
    )
    .join("");
  return `<label class="field">${isSponsored() ? "Sign in with" : "Wallet"}
    <select name="wallet" data-testid="wallet-pick">${options}</select>
  </label>`;
}

/** Connected wallet, drive not open yet: the drive frame with setup as a pop-up only when it needs the user. */
function renderSetupShell(model: ViewModel): string {
  const panel = model.panel;
  if (!panel) return "";
  const picked = panel.datasets.find((dataset) => dataset.id === panel.selectedDatasetId);
  // Sponsored: open as soon as payment is bound and a dataset is picked. The session key may still be landing.
  const ready = Boolean(panel.selectedDatasetId && panel.paymentsReady && (panel.sessionReady || isSponsored()));
  // A lapsed session on a set-up wallet is a Transaction log entry ("Reconnect wallet session"), not a setup pop-up.
  const reconnectOnly = Boolean(panel.selectedDatasetId && panel.paymentsReady && !panel.sessionReady && model.sessionPrompt && !isSponsored());
  const needsUser = (!ready && !reconnectOnly) || Boolean(model.setupError);
  return `<div class="shell" data-drawer="${model.drawerOpen ? "open" : "closed"}">
    ${renderTop(model)}
    ${renderNav(model)}
    ${renderDrawerScrim(model)}
    <main class="workspace">
      ${!picked
        ? `<div class="empty" data-testid="drive-pending">Pick a dataset to open your folders.</div>`
        : model.loadState === "error"
          ? `<div class="empty" data-testid="load-error" role="alert">Could not open your folders. Your files are safe on chain.${model.loadError ? ` <small>${escapeHtml(model.loadError)}</small>` : ""} <button type="button" data-action="retry-load" data-testid="retry-load">Retry</button></div>`
          : `<div class="empty" data-testid="drive-pending" role="status"><span class="spinner" aria-hidden="true"></span> <span data-testid="load-step">${escapeHtml(model.loadStep || `Opening ${datasetLabel(picked)}…`)}</span>${model.loadSlow ? `<p class="load-slow" data-testid="load-slow">This is taking longer than usual. Your files are safe on chain. <button type="button" data-action="retry-load" data-testid="retry-load">Retry</button></p>` : ""}</div>`}
    </main>
    ${needsUser ? `<div class="costs-backdrop setup-backdrop">${renderSetup(model)}</div>` : ""}
    ${model.costsOpen ? renderCosts() : ""}
    ${renderToolsModal(model)}
    ${renderControllerExport(model)}
    ${model.txlogOpen ? renderTxlog(model) : ""}
    ${model.accountMenu ? renderAccount(model) : ""}
    ${renderToasts(model.toasts)}
  </div>`;
}

function renderSetup(model: ViewModel): string {
  const panel = model.panel;
  if (!panel) return "";
  const payment = isSponsored()
    ? sponsoredCredits(model, "primary")
    : panel.paymentsReady
    ? `<p class="status ok" data-testid="payment-status">Storage payment ready</p>`
    : `<button class="primary" type="button" data-testid="fix-payments" data-action="fix-payments">Enable storage payment</button>
       <p class="note">${escapeHtml(model.costs.depositNote)}</p>`;
  const session = panel.sessionReady
    ? `<p class="status ok" data-testid="session-status">Session key ready${panel.sessionExpiry ? ` until ${escapeHtml(panel.sessionExpiry)}` : ""}</p>
       <button type="button" data-testid="session-refresh" data-action="refresh-session">Refresh session key</button>`
    : isSponsored() && panel.paymentsReady && panel.sessionPending
    ? `<p class="status" data-testid="session-status" role="status">Registering this browser on Filecoin… You can open your folders now.</p>`
    : `<button class="primary" type="button" data-testid="authorize-session" data-action="authorize">Authorize session key</button>
       <p class="note">One wallet confirmation. Uploads and registry commits then stay in the browser.</p>`;
  const datasets = panel.datasets
    .map(
      (dataset) =>
        `<label class="dataset"><input type="radio" name="dataset" data-testid="dataset-choice" value="${escapeHtml(dataset.id)}" ${dataset.id === panel.selectedDatasetId ? "checked" : ""}/> <span>${escapeHtml(datasetLabel(dataset))}</span> ${visibilityBadge(dataset.visibility)}</label>`,
    )
    .join("");
  const create = `${datasetVisibilityPicker()}
        <button class="${panel.createPrimary ? "primary" : ""}" type="button" data-testid="create-dataset" data-action="create-dataset">Create dataset</button>
        <p class="note">${escapeHtml(model.costs.datasetNote)}</p>`;
  const open =
    panel.selectedDatasetId && panel.paymentsReady && (panel.sessionReady || isSponsored())
      ? `<button class="primary" type="button" data-testid="open-drive" data-action="open-drive">Open folders</button>`
      : "";
  const legacy = panel.legacyRegistry
    ? `<p class="note" data-testid="legacy-registry">This FolderRegistry has no session-key entry. Commits still ask the wallet until you deploy the new contract and set VITE_FOLDER_REGISTRY.</p>`
    : "";
  const failed = Boolean(model.setupError);
  return `<div class="costs-modal setup-modal" role="dialog" aria-modal="true">
    <div class="setup-card" data-testid="setup">
      ${logoSvg(56)}
      <h1>ProvenStorage</h1>
      <p class="account-line" data-testid="setup-address">${escapeHtml(/^0x[0-9a-fA-F]{40}$/.test(panel.address) ? panel.address : "Your account is created when your payment goes through.")}</p>
      ${isSponsored() ? "" : `<p class="balances" data-testid="balances"><span>${escapeHtml(panel.fil)} FIL</span><span>${escapeHtml(panel.usdfc)} USDFC</span></p>`}
      ${model.setupError ? `<p class="error" data-testid="setup-error" role="alert">${escapeHtml(friendlyError(model.setupError))}${isOutOfCreditError(model.setupError) ? ` <button type="button" data-action="add-funds" data-testid="add-credits-from-error">Add credits</button>` : ""}</p>` : ""}
      ${legacy}
      ${failed ? renderChainSteps(model.chainSteps) : ""}
      ${payment}
      ${session}
      <div class="datasets" data-testid="datasets">
        <p class="note">Dataset for this wallet. Every Folder stores its pieces here.</p>
        ${datasets || `<p class="note">No datasets yet.</p>`}
        ${create}
      </div>
      ${open}
      <p class="note" data-testid="wallet-signatures">Wallet signatures ${panel.signatures}. Connect prompts ${panel.connectPrompts}.</p>
      ${privateFallbackBanner(model)}
    </div>
  </div>`;
}

function renderSessionEntry(model: ViewModel): string {
  if (!model.sessionPrompt) return "";
  const expired = model.sessionPrompt === "expired";
  return `<div class="activity-item session-entry" data-testid="session-renew" data-prompt="${model.sessionPrompt}" data-status="pending" role="status">
    <span class="spinner small" aria-hidden="true"></span>
    <span class="activity-text"><span class="activity-title">Reconnect wallet session</span>
      <span class="note">${expired ? "Your save session ended. One wallet signature reconnects it." : "Your save session ends soon. One wallet signature keeps it going."}</span></span>
    <button type="button" data-testid="session-renew-button" data-action="renew-session">Reconnect</button>
  </div>`;
}

function activityState(item: ActivityRow): "sent" | "retrying" | "confirmed" | "failed" {
  if (item.state) return item.state;
  if (item.status === "error") return "failed";
  if (item.status === "done") return "confirmed";
  if (item.status === "retrying") return "retrying";
  return "sent";
}

function renderActivityItem(item: ActivityRow): string {
  const state = activityState(item);
  const busy = state === "sent" || state === "retrying";
  const mark = busy ? `<span class="spinner small" aria-hidden="true"></span>` : `<span class="activity-mark" aria-hidden="true"></span>`;
  const stateLabel = state === "sent" ? "Sent" : state === "retrying" ? "Retrying" : state === "confirmed" ? "Confirmed" : "Failed";
  return `<div class="activity-item" data-testid="activity-item" data-status="${item.status}" data-state="${state}">
    ${mark}
    <span class="activity-text"><span class="activity-title">${escapeHtml(item.label)}</span><span class="note" data-testid="activity-state">${stateLabel}${item.detail ? ` · ${escapeHtml(item.detail)}` : ""}</span></span>
    ${state === "failed" ? `<button type="button" data-action="retry-activity" data-id="${escapeHtml(item.id)}" data-testid="retry-activity">Retry</button><button type="button" class="activity-dismiss" data-action="dismiss-activity" data-id="${escapeHtml(item.id)}" data-testid="dismiss-activity" aria-label="Dismiss">×</button>` : ""}
    ${item.status === "done" ? `<span class="activity-progress" data-testid="activity-progress" style="animation-delay:-${Math.max(0, Math.round(item.elapsedMs ?? 0))}ms"></span>` : ""}
  </div>`;
}

/** Pending work behind the single Transaction log entry (ops, wallet prompts, session renewal). */
export function txlogPending(model: ViewModel): number {
  return model.activity.filter((item) => item.status === "pending" || item.status === "sent" || item.status === "retrying").length + (model.sessionPrompt ? 1 : 0);
}

function readKey(store: () => Storage, key: string): string | null {
  try {
    return store().getItem(key);
  } catch {
    return null;
  }
}

/**
 * Tell ProvenPen/ProvenGrid (same origin) who "you" are: they read your ProvenPerson from `fipen:wallet` and otherwise fall
 * back to a random per-browser guest name. Without this a passkey/sponsored account showed one name here and another there.
 */
export function rememberSelf(owner: string): void {
  if (!isAddress(owner)) return;
  try {
    if (localStorage.getItem(WALLET_KEY) !== owner.toLowerCase()) localStorage.setItem(WALLET_KEY, owner.toLowerCase());
  } catch {
    // Storage blocked: the editors keep their guest name.
  }
}

/** The wallet as a person (provenperson/view), same precedence as ProvenPen/ProvenGrid: identity → session name → legacy name → guest name. */
export function personOf(owner: string): ResolvedIdentity {
  const who = cachedIdentity(owner);
  if (who.identity) return who;
  const sessionName = SESSION_NAME_KEYS.map((k) => readKey(() => sessionStorage, k)).find(Boolean) ?? null;
  return { ...who, displayName: pickDisplayName({ sessionName, legacyName: readKey(() => localStorage, LEGACY_NAME_KEY), wallet: owner }) };
}

function renderTop(model: ViewModel): string {
  const isWallet = /^0x[0-9a-fA-F]{40}$/.test(model.owner);
  const who = isWallet ? personOf(model.owner) : null;
  // Before the sponsor binds the account there is no address to name: say so instead of printing "Passkey 0x…".
  const label = who?.displayName || model.panel?.ens || (isWallet || !model.owner ? shortAddress(model.owner) : "New account");
  const secondary = isWallet ? model.panel?.ens || shortAddress(model.owner) : "";
  const pending = txlogPending(model);
  const attention = model.activity.some((item) => item.status === "error");
  return `<header class="topbar" aria-label="ProvenStorage">
    <button type="button" class="menu-button" data-action="toggle-drawer" data-testid="menu-button" aria-label="Menu" aria-expanded="${model.drawerOpen ? "true" : "false"}">
      <span class="material-symbols-outlined menu-folder" aria-hidden="true">folder</span>
      ${pending || attention ? `<span class="menu-dot ${pending ? "" : "error"}" data-testid="menu-dot" aria-hidden="true"></span>` : ""}
    </button>
    ${pending ? `<button type="button" class="menu-pending" data-action="toggle-txlog" data-testid="menu-pending" aria-label="${pending} pending — open the Transaction log"><span class="slow-spinner" aria-hidden="true"></span><span class="menu-pending-count">${pending}</span></button>` : ""}
    <div class="brand">${logoSvg(28)} <span>ProvenStorage</span></div>
    <label class="search${model.query.trim() ? " has-query" : ""}" data-testid="search-box">
      <span class="material-symbols-outlined" aria-hidden="true">search</span>
      <input data-testid="search" type="search" placeholder="Search in ProvenStorage" aria-label="Search in ProvenStorage" value="${escapeHtml(model.query)}" />
      ${model.query.trim() || model.filtering ? `<button type="button" class="clear-search" data-action="clear-search" data-testid="clear-search" aria-label="Clear search"><span class="material-symbols-outlined" aria-hidden="true">close</span></button>` : ""}
    </label>
    <button type="button" class="search-filter" data-action="advanced-open" data-testid="search-filter" aria-label="Advanced search" title="Advanced search"><span class="material-symbols-outlined" aria-hidden="true">tune</span></button>
    ${model.activityPending ? `<span class="activity-dot" data-testid="activity-indicator" title="Saving"></span>` : ""}
    ${renderStaged(model)}
    <button class="account" data-action="account" data-testid="account" type="button" title="${escapeHtml(isWallet ? model.owner : "")}">${who ? avatarHtml(who, 28) : identiconSvg(model.owner)}<span class="account-text"><span data-testid="account-label">${escapeHtml(label)}</span>${secondary ? `<small data-testid="account-address">${escapeHtml(secondary)}</small>` : ""}</span></button>
    ${model.connected ? `<span class="sr-only" data-testid="wallet-signatures">${model.panel?.signatures ?? 0}</span>` : ""}
  </header>`;
}

function renderStaged(model: ViewModel): string {
  if (!model.stagedCount) return "";
  const label = model.stagedCount === 1 ? "Save 1 change" : `Save ${model.stagedCount} changes`;
  return `<div class="staged-changes" data-testid="staged-changes">
    <button class="primary" type="button" data-testid="save-changes" data-action="save-changes">${label}</button>
    <button class="ghost" type="button" data-testid="discard-changes" data-action="discard-changes">Discard</button>
  </div>`;
}

function renderChainSteps(steps: ChainStepView[]): string {
  if (!steps.length) return "";
  return `<ol class="chain-steps" data-testid="chain-steps">${steps
    .map(
      (step) => `<li data-phase="${step.phase}" data-testid="chain-step">
        <span>${escapeHtml(step.title)}</span>
        ${step.detail ? `<span class="note">${escapeHtml(step.detail)}</span>` : ""}
        ${step.href ? `<a data-testid="tx-link" href="${escapeHtml(step.href)}" target="_blank" rel="noreferrer">${escapeHtml(step.id)}</a>` : ""}
      </li>`,
    )
    .join("")}</ol>`;
}

function renderNav(model: ViewModel): string {
  const runway = model.runway;
  const pending = txlogPending(model);
  const errors = model.activity.some((item) => item.status === "error");
  const txlog = `<button type="button" class="place txlog-toggle ${model.txlogOpen ? "on" : ""}" data-action="toggle-txlog" data-testid="txlog-toggle" data-pending="${pending}">
      ${pending ? `<span class="spinner small" data-testid="txlog-spinner" aria-hidden="true"></span>` : `<span class="material-symbols-outlined" aria-hidden="true">receipt_long</span>`} Transaction log
      ${pending ? `<span class="badge" data-testid="txlog-count">${pending}</span>` : errors ? `<span class="badge error" data-testid="txlog-count">!</span>` : ""}
    </button>`;
  return `<aside class="nav" data-testid="nav-drawer">
    <div class="drawer-head">${logoSvg(28)} <span>ProvenStorage</span></div>
    <button class="new" data-testid="new-button" data-action="new-toggle" type="button" ${model.mainnetBlocked ? "disabled" : ""}>
      <span class="material-symbols-outlined" aria-hidden="true">add</span> New
    </button>
    <nav class="places" aria-label="Folders">
      ${navItem("drive", "folder", "My Folders", model.nav)}
      ${renderFolderTree(model)}
      ${navItem("recent", "schedule", "Recent", model.nav)}
      ${navItem("starred", "star", "Starred", model.nav)}
      ${navItem("shared", "group", "Shared with me", model.nav)}
      ${navItem("loose", "inventory_2", "Loose pieces", model.nav)}
      ${navItem("storage", "database", "Storage", model.nav)}
      ${navItem("trash", "delete", "Trash", model.nav)}
    </nav>
    ${txlog}
    <nav class="places suite" aria-label="More apps">
    </nav>
    <div class="storage storage-open ${runway.low ? "low" : ""}" data-testid="storage-runway" data-action="show-costs" role="button" tabindex="0" title="What it costs">
      <p class="runway-headline" data-testid="runway-headline">${runwayHtml(runway.headline, runway.datasetLabel)}</p>
      ${runway.detail ? `<p class="runway-detail" data-testid="runway-detail">${runwayHtml(runway.detail, runway.datasetLabel)}</p>` : ""}
      <p class="storage-used" data-testid="storage-used">${escapeHtml(formatBytes(model.storageUsed))} stored</p>
      <p class="processing-fees" data-testid="processing-fees">Processing fees apply</p>
      ${runway.showAdd ? `<button type="button" class="primary slim" data-action="add-funds" data-testid="add-funds">Add funds</button>` : ""}
    </div>
    <span class="sr-only" data-testid="open-dataset" data-dataset-id="${escapeHtml(model.openDatasetId ?? "")}"></span>
    <input data-testid="file-input" class="sr-only" type="file" multiple aria-label="Upload files" tabindex="-1" />
    <input data-testid="folder-input" class="sr-only" type="file" multiple webkitdirectory aria-label="Upload folder" tabindex="-1" />
  </aside>`;
}

/** Wallet-menu dataset picker: every dataset the wallet owns, current one checked, newest marked. */
function renderDatasetSection(model: ViewModel): string {
  const panel = model.panel;
  if (!panel || !panel.datasets.length) return "";
  const current = panel.selectedDatasetId;
  const latest = latestDatasetId(panel.datasets);
  const ordered = [...panel.datasets].sort((a, b) => {
    const rank = (d: typeof a) => (d.drive ? 0 : isDriveSource(d.source) ? 1 : 2);
    if (rank(a) !== rank(b)) return rank(a) - rank(b);
    const na = /^\d+$/.test(a.id), nb = /^\d+$/.test(b.id);
    if (na && nb) return BigInt(b.id) > BigInt(a.id) ? 1 : BigInt(b.id) < BigInt(a.id) ? -1 : 0;
    return na ? 1 : nb ? -1 : 0;
  });
  const items = ordered
    .map((dataset) => {
      const on = dataset.id === current;
      const label = /^\d+$/.test(dataset.id) ? `#${dataset.id}` : "Pending";
      const bits = [`${dataset.pieceCount} pieces`];
      if (dataset.size && dataset.size !== "—") bits.push(dataset.size);
      if (dataset.created && dataset.created !== "—") bits.push(dataset.created);
      return `<button type="button" role="menuitemradio" aria-checked="${on}" class="dataset-item ${on ? "on" : ""} ${dataset.drive || isDriveSource(dataset.source) ? "is-drive" : "not-drive"}" data-drive="${dataset.drive ? "1" : "0"}" data-action="switch-dataset" data-id="${escapeHtml(dataset.id)}" data-testid="dataset-item">
        <span class="material-symbols-outlined dataset-check" aria-hidden="true">${on ? "check" : ""}</span>
        <span class="dataset-text"><span class="dataset-id">Dataset ${escapeHtml(label)}${dataset.id === latest ? ` <span class="dataset-tag" data-testid="dataset-latest">latest</span>` : ""}</span>
        ${dataset.drive ? `<span class="dataset-drive" data-testid="dataset-drive"><span class="material-symbols-outlined" aria-hidden="true">folder</span> ProvenStorage folders${dataset.driveName ? ` · ${escapeHtml(volumeLabel(dataset.driveName))}` : ""}</span>` : ""}
        ${isDriveSource(dataset.source) ? `<span class="dataset-drive fcdrive" data-testid="dataset-filecoin-drive"><span class="material-symbols-outlined" aria-hidden="true">cloud</span> Filecoin Drive</span>` : ""}
        ${visibilityBadge(dataset.visibility)}
        <span class="dataset-meta">${escapeHtml(bits.join(" · "))}</span></span>
      </button>`;
    })
    .join("");
  return `<section class="account-section dataset-section" id="wallet-datasets" data-testid="dataset-menu" role="menu" aria-label="Datasets">
    <p class="section-title">Datasets</p>
    ${items}
  </section>`;
}

function runwayHtml(text: string, datasetLabel: string): string {
  const phrase = `Dataset total ${datasetLabel}`;
  if (!text.includes(phrase) || datasetLabel === "0 B") return escapeHtml(text);
  const [before, after] = text.split(phrase);
  return `${escapeHtml(before ?? "")}<span data-testid="dataset-total">${escapeHtml(phrase)}</span>${escapeHtml(after ?? "")}`;
}

function renderFolderTree(model: ViewModel): string {
  const nodes = model.folderTree ?? [];
  if (!nodes.length) return "";
  const rows = nodes
    .map((node) => {
      const twist = node.childCount
        ? `<button type="button" class="tree-twist" data-action="tree-toggle" data-path="${encodeURIComponent(node.path)}" data-testid="tree-toggle" aria-expanded="${node.expanded ? "true" : "false"}" aria-label="${node.expanded ? "Collapse" : "Expand"} ${escapeHtml(node.name)}"><span class="material-symbols-outlined" aria-hidden="true">${node.expanded ? "expand_more" : "chevron_right"}</span></button>`
        : `<span class="tree-twist" aria-hidden="true"></span>`;
      const current = model.cwdLabel === node.path ? " current" : "";
      const color = folderColorHex(model.folderColors?.[node.path] ?? "");
      const tint = color ? ` style="color:${color}"` : "";
      const expanded = node.childCount ? ` aria-expanded="${node.expanded ? "true" : "false"}"` : "";
      return `<div class="tree-row${current}" role="treeitem"${expanded} data-testid="tree-node" data-path="${encodeURIComponent(node.path)}" data-type="dir" style="padding-left:${8 + node.depth * 16}px">
        ${twist}
        <button type="button" class="tree-open" data-action="tree-open" data-path="${encodeURIComponent(node.path)}" data-testid="tree-open"><span class="material-symbols-outlined"${tint} aria-hidden="true">folder</span><span class="tree-name">${escapeHtml(node.name)}</span></button>
      </div>`;
    })
    .join("");
  return `<div class="folder-tree" data-testid="folder-tree" role="tree" aria-label="Folder tree">${rows}</div>`;
}

function navItem(id: NavId, icon: string, label: string, current: NavId): string {
  return `<button type="button" class="place ${id === current ? "on" : ""}" data-testid="nav-${id}" data-action="nav" data-nav="${id}">
    <span class="material-symbols-outlined" aria-hidden="true">${icon}</span> ${label}
  </button>`;
}

function renderDrawerScrim(model: ViewModel): string {
  return model.drawerOpen ? `<div class="drawer-scrim" data-action="close-drawer" data-testid="drawer-scrim"></div>` : "";
}

function renderNewMenu(): string {
  return `<div class="menu anchored" data-menu="new" data-testid="new-menu" role="menu" aria-label="Create new">
    <div class="sheet-title">Create new</div>
    <button type="button" data-action="new-folder"><span class="material-symbols-outlined" aria-hidden="true">create_new_folder</span> New folder</button>
    <button type="button" data-action="upload-file"><span class="material-symbols-outlined" aria-hidden="true">upload_file</span> File upload</button>
    <button type="button" data-action="upload-folder"><span class="material-symbols-outlined" aria-hidden="true">drive_folder_upload</span> Folder upload</button>
    <button type="button" data-action="upload-camera"><span class="material-symbols-outlined" aria-hidden="true">photo_camera</span> Camera</button>
    <button type="button" data-action="new-felarumi">${felarumiSvg()} ProvenPen document</button>
    <button type="button" data-action="new-felanumio">${felanumioSvg()} ProvenGrid spreadsheet</button>
    <button type="button" data-action="new-feladeck">${feladeckSvg()} ProvenDeck presentation</button>
    <button type="button" data-action="new-felaboard">${felaboardSvg()} ProvenBoard whiteboard</button>
    <div class="sheet-title">From a template</div>
    <button type="button" data-action="new-template" data-template="meeting">Meeting notes</button>
    <button type="button" data-action="new-template" data-template="proposal">Project proposal</button>
    <button type="button" data-action="new-template" data-template="pen-blank">Blank document</button>
    <button type="button" data-action="new-template" data-template="budget">Budget</button>
    <button type="button" data-action="new-template" data-template="tasks">Task tracker</button>
    <button type="button" data-action="new-template" data-template="grid-blank">Blank spreadsheet</button>
    <button type="button" data-action="new-template" data-template="deck-blank">Blank</button>
    <button type="button" data-action="new-template" data-template="deck-pitch">Pitch Deck</button>
    <button type="button" data-action="new-template" data-template="deck-update">Project Update</button>
  </div>`;
}

/** Toolbar File menu. Share is here, not only in Details. Phone layout turns this into a bottom sheet. */
function renderFileMenu(actions: FileActions | undefined): string {
  const item = (action: string, icon: string, label: string, disabled = false) =>
    `<button type="button" data-action="${action}" ${disabled ? "disabled" : ""}><span class="material-symbols-outlined" aria-hidden="true">${icon}</span> ${label}</button>`;
  const a = actions ?? { trash: false, directory: true, starred: false, canShare: false, count: 0, place: false, nested: false };
  const none = a.count === 0;
  const place = none && a.place;
  const nested = none && a.nested;
  const body = a.trash
    ? `${item("restore", "restore_from_trash", "Restore", none)}
    ${item("delete-forever", "delete_forever", "Delete forever", none)}
    ${item("details", "info", "Details", none)}`
    : `${item("share", "share", "Share", !a.canShare)}
    ${a.pdf ? item("annotate-sign", "draw", "Annotate & sign") : ""}
    ${item("open-tab", "tab", "Open in new tab", none && !place)}
    ${item("download", "download", "Download", none && !place)}
    ${item("toggle-offline", "offline_pin", a.offline ? "Remove offline copy" : "Make available offline", a.directory || (none && !place))}
    ${item("rename", "edit", "Rename", none && !nested)}
    ${item("move", "drive_file_move", "Move to", none && !nested)}
    ${item("copy", "content_copy", "Make a copy", none && !nested)}
    ${item("add-shortcut", "shortcut", "Add shortcut", none && !nested)}
    ${item("copy-name", "content_copy", "Copy name", none && !nested)}
    ${item("copy-path", "folder", "Copy path", none && !nested)}
    ${item("star", "star", a.starred ? "Unstar" : "Star", none && !nested)}
    ${item("trash", "delete", "Move to trash", none && !nested)}
    ${a.directory ? "" : item("versions", "history", "Manage versions", none)}
    ${item("details", "info", "Details", none && !place)}`;
  return `<div class="menu file-menu" data-menu="file" data-testid="file-menu-panel" role="menu" aria-label="File">${body}</div>`;
}

/** Copy-link dialog. General access is the link itself; there is no Viewer / Commenter / Editor list. */
function renderShare(share: { name: string; url: string; note: string }): string {
  const link = share.url
    ? `<div class="cid-row">
        <a data-testid="share-link" href="${escapeHtml(share.url)}">${escapeHtml(share.url)}</a>
        <button type="button" data-testid="copy-share" data-action="copy-share-dialog">Copy link</button>
      </div>`
    : `<p data-testid="share-unavailable">No link for this item yet.</p>`;
  return `<div class="backdrop" data-testid="share-dialog">
    <div class="dialog share-dialog" role="dialog" aria-modal="true" aria-label="Share ${escapeHtml(share.name)}">
      <h2>Share “${escapeHtml(share.name)}”</h2>
      <p class="note" data-testid="share-note">${escapeHtml(share.note)}</p>
      ${link}
      <div class="dialog-actions">
        <button type="button" class="primary" data-action="close-share">Close</button>
      </div>
    </div>
  </div>`;
}

const SHORTCUTS: [string, string][] = [
  ["Search", "/"],
  ["Open a search result", "Enter"],
  ["Find", "Ctrl+F"],
  ["Keyboard shortcuts", "Ctrl+/"],
  ["Tools", "Ctrl+Shift+S"],
  ["Share", ". or Ctrl+Alt+A"],
  ["Copy link", "Ctrl+Alt+L"],
  ["Move to trash", "Delete or #"],
  ["Move selection", "↑ ↓, and ← → in grid"],
  ["Move without selecting", "Ctrl+↑ ↓"],
  ["First or last file", "Home / End"],
  ["Page up or down", "Page Up / Page Down"],
  ["Toggle selection", "Space or Shift+Space"],
  ["Select all", "Ctrl+A"],
  ["Copy", "Ctrl+C"],
  ["Copy name", "Ctrl+Shift+C"],
  ["Cut", "Ctrl+X"],
  ["Paste", "Ctrl+V"],
  ["Open", "Enter"],
  ["Open in a new tab", "Ctrl+Enter"],
  ["Preview", "P or Ctrl+Alt+P"],
  ["Print", "Ctrl+P"],
  ["Zoom an image", "+ or −"],
  ["Previous or next file", "← → while previewing"],
  ["Rename", "F2"],
  ["Item menu", "Shift+F10 or Alt+A"],
  ["Open folder menu", "Alt+Shift+A"],
  ["Star", "S or Ctrl+Alt+S"],
  ["Download", "Shift+D"],
  ["Move to", "Z or Ctrl+Alt+M"],
  ["Details", "I, Alt+Enter, or Alt+V, then D"],
  ["Close details", "Esc"],
  ["Activity", "Alt+V, then A"],
  ["List or grid", "V or Alt+V, then L"],
  ["Sort menu", "Alt+R"],
  ["Upload files", "Shift+U"],
  ["Upload a folder", "Shift+I"],
  ["New menu", "Alt+N"],
  ["New folder", "Alt+C, then F"],
  ["ProvenPen document", "Alt+C, then T"],
  ["ProvenGrid spreadsheet", "Alt+C, then S"],
  ["ProvenDeck presentation", "Alt+C, then P"],
  ["ProvenBoard whiteboard", "Alt+C, then B"],
  ["Upload file", "Alt+C, then U"],
  ["Upload folder", "Alt+C, then I"],
  ["Go to My Folders", "G or Alt+G, then N or D"],
  ["Go to Recent", "G or Alt+G, then R"],
  ["Go to Starred", "G or Alt+G, then S"],
  ["Go to Trash", "G or Alt+G, then T"],
  ["Go to files", "Alt+G, then I"],
  ["Page content", "Alt+G, then C"],
  ["Go to downloads", "Alt+G, then A"],
  ["Go to uploads", "Alt+G, then U"],
  ["Last message", "Alt+G, then K"],
  ["Back", "Alt+Left"],
  ["Forward", "Alt+Right"],
  ["Parent folder", "Alt+Up"],
  ["Undo the last move, rename, trash, or star", "Ctrl+Z"],
  ["Redo a move or a rename", "Ctrl+Y"],
  ["Jump to a name", "Type the name"],
  ["Play or pause", "Space while previewing"],
];

function renderShortcuts(): string {
  const rows = SHORTCUTS.map(
    ([label, keys]) => `<div>${escapeHtml(label)}</div><kbd>${escapeHtml(keys)}</kbd>`,
  ).join("");
  return `<div class="backdrop" data-testid="shortcuts-dialog">
    <div class="dialog shortcuts-dialog" role="dialog" aria-modal="true" aria-label="Keyboard shortcuts">
      <h2>Keyboard shortcuts</h2>
      <p class="note">On a Mac, Command replaces Ctrl and Option replaces Alt.</p>
      <div class="shortcut-list">${rows}</div>
      <div class="dialog-actions">
        <button type="button" class="primary" data-action="close-shortcuts">Close</button>
      </div>
    </div>
  </div>`;
}

function countLabel(model: ViewModel): string {
  if (model.selected.length) {
    const text = model.selected.length === 1 ? "1 selected" : `${model.selected.length} selected`;
    return `<span class="selection-count" data-testid="selection-count" role="status" aria-live="polite" aria-atomic="true">${text}</span>`;
  }
  const text = statusCount(model.entries, model.query);
  return text ? `<span class="selection-count" data-testid="item-count" role="status" aria-live="polite" aria-atomic="true">${escapeHtml(text)}</span>` : "";
}

/** Combined size of the files in view. Hidden while a selection is showing its own total. */
function viewBytes(model: ViewModel): string {
  if (model.selected.length || model.nav === "loose") return "";
  let bytes = 0;
  let files = 0;
  for (const entry of model.entries) {
    if (entry.type === "dir") continue;
    bytes += entry.size;
    files += 1;
  }
  if (!files) return "";
  return `<span class="selection-count" data-testid="view-bytes">${escapeHtml(formatBytes(bytes))}</span>`;
}

function renderRows(model: ViewModel): string {
  if (model.nav === "loose") return renderLooseList(model.loose);
  if (model.nav !== "recent") return model.entries.map((entry, index) => renderEntry(entry, model, index)).join("");
  let last = "";
  return model.entries
    .map((entry, index) => {
      const group = recentGroup(entry.mtime);
      const head = group === last ? "" : `<div class="recent-group" data-testid="recent-group">${escapeHtml(group)}</div>`;
      last = group;
      return head + renderEntry(entry, model, index);
    })
    .join("");
}

function renderSharedPanel(model: ViewModel): string {
  const links = model.sharedLinks ?? [];
  const form = `<form class="shared-add" data-testid="shared-add"><input data-testid="shared-input" name="link" type="url" placeholder="Paste a share link" autocomplete="off" /><button type="submit">Add</button></form>`;
  const rows = links
    .map(
      (link) => `<div class="shared-row" data-testid="shared-row">
        <span class="shared-name" data-testid="shared-name">${escapeHtml(link.name)}</span>
        <span data-testid="shared-kind">${escapeHtml(link.kind)}</span>
        <time data-testid="shared-opened">${escapeHtml(formatWhen(link.openedAt))}</time>
        <a data-testid="shared-open" href="${escapeHtml(link.url)}" target="_blank" rel="noreferrer">Open</a>
        <button type="button" data-action="shared-copy" data-url="${encodeURIComponent(link.url)}" data-testid="shared-copy">Copy link</button>
        <button type="button" data-action="shared-remove" data-url="${encodeURIComponent(link.url)}" data-testid="shared-remove">Remove</button>
      </div>`,
    )
    .join("");
  const empty = links.length
    ? ""
    : `<p class="empty" data-testid="empty" role="status">Nothing shared with you yet</p><p class="empty-hint">Paste a share link to keep it here.</p>`;
  const note = model.sharedNote ? `<p class="note" data-testid="shared-note">${escapeHtml(model.sharedNote)}</p>` : "";
  return `<div class="shared-panel" data-testid="shared-panel" data-settled="${model.sharedSettled ? "1" : "0"}">${form}${note}${rows}${empty}</div>`;
}

function renderAdvancedSearch(model: ViewModel): string {
  const typeOptions = TYPE_FILTERS.map((filter) => `<option value="${filter}" ${filter === (model.typeFilter ?? "") ? "selected" : ""}>${escapeHtml(typeFilterLabel(filter))}</option>`).join("");
  const modifiedOptions = MODIFIED_FILTERS.map((filter) => `<option value="${filter}" ${filter === (model.modifiedFilter ?? "") ? "selected" : ""}>${escapeHtml(modifiedFilterLabel(filter))}</option>`).join("");
  const location = model.locationFilter ?? "";
  const loc = (value: string, label: string) => `<option value="${value}" ${location === value ? "selected" : ""}>${label}</option>`;
  const size = model.sizeFilter ?? "";
  const sized = (value: string, label: string) => `<option value="${value}" ${size === value ? "selected" : ""}>${label}</option>`;
  return `<div class="backdrop" data-testid="advanced-search"><form class="dialog advanced-search" data-testid="advanced-form" role="dialog" aria-modal="true" aria-label="Advanced search">
    <h2>Advanced search</h2>
    <label class="field">File type<select data-testid="advanced-type">${typeOptions}</select></label>
    <label class="field">Item name<input data-testid="advanced-name" value="${escapeHtml(model.nameFilter ?? "")}" /></label>
    <label class="field">Words inside text files<input data-testid="advanced-words" value="${escapeHtml(model.contentQuery ?? "")}" /></label>
    <label class="field">Date modified<select data-testid="advanced-modified">${modifiedOptions}</select></label>
    <label class="field">From<input type="date" data-testid="advanced-from" value="${escapeHtml(model.modifiedFrom ?? "")}" /></label>
    <label class="field">To<input type="date" data-testid="advanced-to" value="${escapeHtml(model.modifiedTo ?? "")}" /></label>
    <label class="field">Location<select data-testid="advanced-location">${loc("", "Anywhere")}${loc("folder", "This folder")}${loc("starred", "Starred")}${loc("trash", "Trash")}</select></label>
    <label class="field">Size<select data-testid="advanced-size">${sized("", "Any size")}${sized("small", "Under 1 MB")}${sized("medium", "1–10 MB")}${sized("large", "Over 10 MB")}</select></label>
    <div class="dialog-actions"><button type="button" data-action="advanced-close">Cancel</button><button type="submit" class="primary" data-testid="advanced-apply">Search</button></div>
  </form></div>`;
}

function renderBrowser(model: ViewModel): string {
  const crumbs = model.query.trim() || model.filtering
    ? `<span data-testid="search-crumb" aria-current="page">Search results</span>`
    : model.crumbs
    .map((crumb, index) => {
      const sep = index ? `<span class="crumb-sep">/</span>` : "";
      const path = encodeURIComponent(crumb.path);
      const label = escapeHtml(crumb.label);
      const here = index === model.crumbs.length - 1;
      const item = here
        ? `<span data-testid="breadcrumb" data-current="true" aria-current="page" data-path="${path}">${label}</span>`
        : `<button type="button" data-testid="breadcrumb" data-action="crumb" data-path="${path}">${label}</button>`;
      return sep + item;
    })
    .join("");
  const rows = renderRows(model);
  const filled = model.nav === "shared" ? 1 : model.nav === "loose" ? model.loose.length : model.entries.length;
  const empty =
    model.loadState === "error"
      ? `<div class="empty" data-testid="load-error" role="alert">Could not load your folders from Filecoin. Your files are safe on chain.${model.loadError ? ` <small>${escapeHtml(model.loadError)}</small>` : ""} <button type="button" data-action="retry-load" data-testid="retry-load">Retry</button></div>`
      : model.loadState === "loading" && !filled && model.nav === "loose"
        ? `<div class="empty loose-skeleton" data-testid="drive-loading" role="status"><p data-testid="loose-loading"><span class="spinner" aria-hidden="true"></span> ${escapeHtml(model.looseProgress || "Finding loose pieces…")}</p>${'<span class="skeleton-bar"></span>'.repeat(4)}</div>`
      : model.loadState === "loading" && !filled
        ? `<div class="empty" data-testid="drive-loading" role="status"><span class="spinner" aria-hidden="true"></span> <span data-testid="load-step">${escapeHtml(model.loadStep || "Loading your folders from Filecoin…")}</span>${model.loadSlow ? `<p class="load-slow" data-testid="load-slow">This is taking longer than usual. Your files are safe on chain. <button type="button" data-action="retry-load" data-testid="retry-load">Retry</button></p>` : ""}</div>`
        : filled
          ? ""
          : renderEmpty(model);
  const blocked = model.mainnetBlocked
    ? `<p class="banner" data-testid="mainnet-banner">Registry not deployed</p>`
    : "";
  const restored = model.restoreNote ? `<p class="restore-banner" data-testid="staged-restore">${escapeHtml(model.restoreNote)}</p>` : "";
  // The setup note sits at the top of the file list (a sibling in the flex row squeezed the list into a column).
  return `<section class="browser ${model.dragging ? "dragover" : ""}" data-testid="browser" data-view="${model.view}">
      ${model.setupNote ? `<div class="setup-note" data-testid="setup-note" role="status"><span class="spinner" aria-hidden="true"></span>${escapeHtml(model.setupNote)}${
        model.setupStep
          ? ` <button type="button" class="text-button" data-action="account" data-testid="setup-open-wallet">Wallet</button>`
          : ""
      }</div>` : ""}
    ${restored}
    <div class="toolbar">
      <div class="history">
        <button type="button" data-testid="back" data-action="back" aria-label="Back" title="Back" ${model.canBack ? "" : "disabled"}><span class="material-symbols-outlined" aria-hidden="true">arrow_back</span></button>
        <button type="button" data-testid="forward" data-action="forward" aria-label="Forward" title="Forward" ${model.canForward ? "" : "disabled"}><span class="material-symbols-outlined" aria-hidden="true">arrow_forward</span></button>
      </div>
      <nav class="crumbs" data-testid="breadcrumbs" aria-label="${model.query.trim() ? "Search results" : "Folder path"}">${crumbs}</nav>
      <div class="tools">
        <div class="file-slot">
          <button type="button" class="file-menu-button" data-testid="file-menu" data-action="file-toggle" aria-haspopup="menu" aria-expanded="${model.fileMenu ? "true" : "false"}" aria-label="File">
            <span class="material-symbols-outlined" aria-hidden="true">draft</span><span class="file-menu-label">File</span>
          </button>
          ${model.fileMenu ? renderFileMenu(model.fileActions) : ""}
        </div>
        ${model.nav === "trash" && model.entries.length ? `<button type="button" class="empty-trash" data-testid="empty-trash" data-action="empty-trash">Empty trash</button>` : ""}
        ${countLabel(model)}
        ${viewBytes(model)}
        ${selectAllButton(model)}
        <label class="sort-label">Sort
          <select data-testid="sort-select" data-action="sort-select">
            ${sortOption("name", "Name", model.sortKey)}
            ${sortOption("mtime", "Last modified", model.sortKey)}
            ${sortOption("opened", "Last opened", model.sortKey)}
            ${sortOption("size", "File size", model.sortKey)}
          </select>
        </label>
        <button type="button" data-testid="sort-dir" data-action="sort-dir" title="Reverse sort" aria-label="Reverse sort"><span class="material-symbols-outlined" aria-hidden="true">${model.sortDir < 0 ? "arrow_downward" : "arrow_upward"}</span></button>
        <button type="button" data-testid="folders-on-top" data-action="folders-on-top" aria-pressed="${model.foldersFirst !== false}" title="Folders on top" aria-label="Folders on top"><span class="material-symbols-outlined" aria-hidden="true">folder</span></button>
        <button type="button" data-testid="offline-filter" data-action="offline-filter" aria-pressed="${model.offlineOnly ? "true" : "false"}" title="Offline" aria-label="Offline"><span class="material-symbols-outlined" aria-hidden="true">offline_pin</span></button>
        <button type="button" data-testid="view-list" data-action="view-list" aria-pressed="${model.view === "list"}" title="List" aria-label="List view"><span class="material-symbols-outlined" aria-hidden="true">view_list</span></button>
        <button type="button" data-testid="view-grid" data-action="view-grid" aria-pressed="${model.view === "grid"}" title="Grid" aria-label="Grid view"><span class="material-symbols-outlined" aria-hidden="true">grid_view</span></button>
        <button type="button" data-testid="details-toggle" data-action="details-toggle" aria-pressed="${model.details ? "true" : "false"}" title="Info" aria-label="Info"><span class="material-symbols-outlined" aria-hidden="true">info</span></button>
      </div>
    </div>
    ${renderSelectionBar(model)}
    ${model.query.trim() || model.filtering || model.nav === "storage" ? renderSearchChips(model) : ""}
    ${blocked}
    ${renderParticipantCopies(model)}
    ${
      model.nav === "shared"
        ? renderSharedPanel(model)
        : model.view === "list"
        ? `<div class="list" role="table" aria-label="Files">
            <div class="row head ${model.nav === "loose" ? "loose-head" : "files-head"}" role="row">
              ${sortHead("name", "Name", model)}
              ${model.nav === "loose" ? `<span class="cell head-cell">Type</span>` : ""}
              ${sortHead("mtime", "Last modified", model)}
              ${sortHead("size", "File size", model)}
            </div>
            ${rows}
          </div>`
        : `<div class="grid" role="grid" aria-label="Files">${rows}</div>`
    }
    ${model.nav === "loose" && filled && model.loadState === "loading" ? `<p class="note loose-pending" data-testid="loose-loading"><span class="spinner small" aria-hidden="true"></span> ${escapeHtml(model.looseProgress || "Loading more pieces…")}</p>` : ""}
    ${model.nav === "loose" && model.looseSummary && filled && model.loadState !== "loading" ? `<p class="note" data-testid="loose-summary">${escapeHtml(model.looseSummary)}</p>` : ""}
    ${empty}
  </section>`;
}

function renderSelectionBar(model: ViewModel): string {
  const actions = model.fileActions;
  if (!model.selected.length || !actions) return "";
  const button = (action: string, icon: string, label: string) =>
    `<button type="button" data-action="${action}" data-testid="batch-${action}"><span class="material-symbols-outlined" aria-hidden="true">${icon}</span> ${label}</button>`;
  const body = actions.trash
    ? `${button("restore", "restore_from_trash", "Restore")}${button("delete-forever", "delete_forever", "Delete forever")}`
    : `${button("copy", "content_copy", "Make a copy")}${button("download", "download", "Download")}${button("star", "star", actions.starred ? "Unstar" : "Star")}${button("move", "drive_file_move", "Move to")}${button("copy-link", "link", "Copy link")}${button("copy-name", "title", "Copy name")}${button("copy-path", "folder", "Copy path")}${button("trash", "delete", "Trash")}`;
  const chosen = new Set(model.selected);
  let bytes = 0;
  let files = 0;
  for (const entry of model.entries) {
    if (!chosen.has(entry.path) || entry.type === "dir") continue;
    bytes += entry.size;
    files += 1;
  }
  const size = files ? `<span data-testid="batch-size">${escapeHtml(formatBytes(bytes))}</span>` : "";
  return `<div class="selection-bar" data-testid="selection-bar" role="toolbar" aria-label="Selection actions"><span data-testid="batch-count">${model.selected.length} selected</span>${size}${body}</div>`;
}

function renderSearchChips(model: ViewModel): string {
  const types = TYPE_FILTERS.map((filter) => {
    const on = filter === (model.typeFilter ?? "");
    return `<button type="button" data-action="type-filter" data-type="${filter}" data-testid="type-${filter || "any"}" aria-pressed="${on ? "true" : "false"}">${escapeHtml(typeFilterLabel(filter))}</button>`;
  }).join("");
  const modified = MODIFIED_FILTERS.map((filter) => {
    const on = filter === (model.modifiedFilter ?? "");
    return `<button type="button" data-action="modified-filter" data-modified="${filter}" data-testid="modified-${filter || "any"}" aria-pressed="${on ? "true" : "false"}">${escapeHtml(modifiedFilterLabel(filter))}</button>`;
  }).join("");
  const locations = LOCATION_FILTERS.map((filter) => {
    const on = filter === (model.locationFilter ?? "");
    return `<button type="button" data-action="location-filter" data-location="${filter}" data-testid="location-${filter || "any"}" aria-pressed="${on ? "true" : "false"}">${escapeHtml(locationFilterLabel(filter))}</button>`;
  }).join("");
  const label = model.nav === "storage" && !model.query.trim() ? "Storage filters" : "Search filters";
  return `<div class="type-chips" data-testid="type-chips" role="toolbar" aria-label="${label}">${types}${modified}${locations}</div>`;
}

function selectAllButton(model: ViewModel): string {
  if (!model.entries.length) return "";
  const n = model.entries.filter((entry) => model.selected.includes(entry.path)).length;
  const state = n === 0 ? "false" : n === model.entries.length ? "true" : "mixed";
  const icon = state === "true" ? "check_box" : state === "mixed" ? "indeterminate_check_box" : "check_box_outline_blank";
  return `<button type="button" class="select-all" data-testid="select-all" data-action="select-all" role="checkbox" aria-checked="${state}" aria-label="Select all" title="Select all"><span class="material-symbols-outlined" aria-hidden="true">${icon}</span></button>`;
}

function sortOption(key: SortKey, label: string, current: SortKey): string {
  return `<option value="${key}" ${key === current ? "selected" : ""}>${label}</option>`;
}

function sortHead(key: SortKey, label: string, model: ViewModel): string {
  const arrow =
    model.sortKey === key
      ? `<span class="material-symbols-outlined sort-arrow" aria-hidden="true">${model.sortDir < 0 ? "arrow_downward" : "arrow_upward"}</span>`
      : "";
  return `<button type="button" class="cell head-cell" role="columnheader" data-testid="sort-${key}" data-action="sort" data-sort="${key}" aria-sort="${model.sortKey === key ? (model.sortDir < 0 ? "descending" : "ascending") : "none"}">${label}${arrow}</button>`;
}

/** Marks the search text inside a file name. The query is matched without regard to case. */
function highlightName(name: string, query: string): string {
  const needle = query.trim().toLowerCase();
  if (!needle) return escapeHtml(name);
  const lower = name.toLowerCase();
  let out = "";
  let i = 0;
  while (i < name.length) {
    const at = lower.indexOf(needle, i);
    if (at < 0) {
      out += escapeHtml(name.slice(i));
      break;
    }
    out += escapeHtml(name.slice(i, at));
    out += `<mark class="hit" data-testid="search-hit">${escapeHtml(name.slice(at, at + needle.length))}</mark>`;
    i = at + needle.length;
  }
  return out;
}

function renderEntry(entry: Stat, model: ViewModel, index = 0): string {
  const selected = model.selected.includes(entry.path);
  // Roving tabindex: Tab reaches the file list once (the last-selected row, else the first row); ↑/↓ move within it.
  const focusTarget = model.selected.length ? model.selected.at(-1) === entry.path : index === 0;
  const kind = felKind(entry.name) ?? "";
  const drop = model.dropPath === entry.path ? "true" : "false";
  const cut = model.cut?.includes(entry.path) ? "true" : "false";
  const icon = entryIcon(entry, kind as FelKind | "", entry.type === "dir" ? folderColorHex(model.folderColors?.[entry.path] ?? "") : "");
  const starred = model.stars.has(entry.path);
  const star = `<button type="button" class="row-star" data-action="row-star" data-testid="row-star" aria-pressed="${starred ? "true" : "false"}" aria-label="${starred ? "Remove from Starred" : "Add to Starred"}"><span class="material-symbols-outlined${starred ? " filled" : ""} star" aria-hidden="true">star</span></button>`;
  const badge = model.badges[entry.path] ? `<span class="badge" data-testid="save-badge">${escapeHtml(model.badges[entry.path] ?? "")}</span>` : "";
  const adopted = entry.type === "file" && entry.format === "unixfs"
    ? `<span class="badge fcdrive-badge" data-testid="adopted-badge" title="Referenced from a Filecoin Drive piece; stored unencrypted">Filecoin Drive · plaintext</span>`
    : "";
  const where = model.nav === "recent" || model.nav === "starred" || model.nav === "storage" || model.query.trim() ? locationOf(entry.path) : "";
  const trashQuick = model.nav === "storage" && entry.type === "file"
    ? `<button type="button" class="row-trash" data-action="storage-trash" data-testid="storage-trash" aria-label="Move ${escapeHtml(entry.name)} to trash"><span class="material-symbols-outlined" aria-hidden="true">delete</span></button>`
    : "";
  const whereButton = (className: string, testid: string) =>
    `<button type="button" class="${className}" data-testid="${testid}" data-action="open-where" data-path="${encodeURIComponent(parentPath(entry.path))}" aria-label="Show this folder">${highlightName(where, model.query)}</button>`;
  const whereHtml = where ? whereButton("where", "entry-where") : "";
  const needle = model.contentQuery?.trim() || model.query.trim();
  const snippet = needle ? model.contentSnippets?.[entry.path] : "";
  const snippetHtml = snippet ? `<span class="content-hit" data-testid="content-hit">${highlightName(snippet, needle)}</span>` : "";
  const offlineBadge = model.offlinePaths?.includes(entry.path) ? `<span class="offline-badge" data-testid="offline-badge">Offline</span>` : "";
  const shortcut = model.shortcutPaths?.includes(entry.path) ? `<span class="shortcut-badge" data-testid="shortcut-badge">Shortcut</span>` : "";
  const name = `${icon}<span class="name">${highlightName(entry.name, model.query)}</span>${offlineBadge}${shortcut}${snippetHtml}${whereHtml}${adopted}${badge}${star}`;
  const located = where ? ` · ${whereButton("where-link", "entry-where-line")}` : "";
  const body =
    model.view === "grid"
      ? name
      : `<span class="cell name-cell">${name}</span><span class="cell meta-line">${escapeHtml(formatWhen(entry.mtime))}${entry.type === "dir" ? "" : ` · ${escapeHtml(formatBytes(entry.size))}`}${located}</span><span class="cell mtime">${escapeHtml(formatWhen(entry.mtime))}</span><span class="cell size">${entry.type === "dir" ? "—" : escapeHtml(formatBytes(entry.size))}</span>`;
  const more = `${trashQuick}<button type="button" class="row-more" data-action="row-more" data-testid="row-more" aria-label="More actions for ${escapeHtml(entry.name)}"><span class="material-symbols-outlined" aria-hidden="true">more_vert</span></button>`;
  const inner = model.view === "grid" ? `<div class="grid-cell" role="gridcell">${body}${more}</div>` : `${body}${more}`;
  return `<div class="entry ${model.view}" role="row" data-testid="entry" tabindex="${focusTarget ? 0 : -1}" aria-selected="${selected ? "true" : "false"}" aria-label="${escapeHtml(entry.name)}" data-path="${encodeURIComponent(entry.path)}" data-type="${entry.type}" data-kind="${kind}" data-selected="${selected ? "true" : "false"}" data-drop="${drop}" data-cut="${cut}" data-saving="${badge ? "true" : "false"}" draggable="true">${inner}</div>`;
}

/** Filecoin Drive pieces group under their folder path; other loose pieces list flat after them. */
function renderLooseList(rows: LooseRow[]): string {
  const drive = rows.filter((row) => row.origin === "drive");
  const other = rows.filter((row) => row.origin !== "drive");
  if (!drive.length) return other.map((piece) => renderLoose(piece)).join("");
  const groups = groupByFolder(drive)
    .map(
      (group) => `<div class="loose-group" data-testid="loose-folder" data-folder="${escapeHtml(group.folder)}">
        <div class="loose-folder"><span class="material-symbols-outlined" aria-hidden="true">folder</span> ${escapeHtml(group.folder ? `/${group.folder}` : "/ (root)")} <span class="badge">Filecoin Drive</span>
          <button type="button" class="text-button" data-action="loose-adopt-folder" data-folder="${escapeHtml(group.folder)}" data-testid="loose-adopt-folder">Add this folder</button></div>
        ${group.rows.map((piece) => renderLoose(piece)).join("")}
      </div>`,
    )
    .join("");
  const rest = other.length ? `<div class="loose-group"><div class="loose-folder"><span class="material-symbols-outlined" aria-hidden="true">inventory_2</span> Other pieces</div>${other.map((piece) => renderLoose(piece)).join("")}</div>` : "";
  const all = `<div class="loose-adopt-all"><button type="button" class="primary slim" data-action="loose-adopt-all" data-testid="loose-adopt-all">Add all Filecoin Drive files to your folders</button></div>`;
  return all + groups + rest;
}

function renderUnixfsEntries(piece: LooseRow, entries: UnixfsEntry[], prefix: string, depth: number): string {
  return entries
    .map((entry) => {
      const path = prefix ? `${prefix}/${entry.name}` : entry.name;
      const isDir = entry.kind === "directory";
      return `<div class="entry list unixfs-entry" role="row" data-testid="unixfs-entry" style="padding-left:${24 + depth * 20}px">
        <span class="cell name-cell"><span class="material-symbols-outlined file-icon" aria-hidden="true">${isDir ? "folder" : "draft"}</span><span class="name">${escapeHtml(entry.name)}</span></span>
        <span class="cell owner"><code class="cid">${escapeHtml(shortCid(entry.cid))}</code></span>
        <span class="cell mtime"></span>
        <span class="cell size">${isDir ? "—" : escapeHtml(formatBytes(entry.size))}</span>
        <span class="cell loose-actions">
          ${isDir ? "" : `<button type="button" data-action="loose-entry-download" data-cid="${escapeHtml(piece.pieceCid)}" data-path="${escapeHtml(path)}" data-testid="unixfs-download">Download</button>`}
          ${piece.ipfsRoot ? `<a href="${escapeHtml(gatewayUrl(piece.ipfsRoot, path))}" target="_blank" rel="noreferrer" data-testid="unixfs-gateway">Gateway</a>` : ""}
        </span>
        <button type="button" class="row-more" data-action="loose-more" data-testid="row-more" aria-label="More actions for ${escapeHtml(entry.name)}" data-cid="${escapeHtml(piece.pieceCid)}" data-name="${escapeHtml(entry.name)}" data-path="${escapeHtml(path)}" ${isDir ? "" : `data-download="1"`} ${piece.ipfsRoot ? `data-gateway="${escapeHtml(gatewayUrl(piece.ipfsRoot, path))}"` : ""}><span class="material-symbols-outlined" aria-hidden="true">more_vert</span></button>
      </div>${isDir && entry.children ? renderUnixfsEntries(piece, entry.children, path, depth + 1) : ""}`;
    })
    .join("");
}

function shortCid(cid: string): string {
  return cid.length > 16 ? `${cid.slice(0, 8)}…${cid.slice(-6)}` : cid;
}

function renderLoose(piece: LooseRow): string {
  const when = piece.uploaded ? formatWhen(piece.uploaded) : "—";
  if (piece.origin === "drive") {
    const dir = piece.unixfs === "directory";
    const kind = dir ? "Folder (UnixFS)" : piece.unixfs === "car" ? "Imported CAR" : piece.mime;
    return `<div class="entry list loose-drive" role="row" data-testid="loose-row" data-origin="drive" data-cid="${escapeHtml(piece.pieceCid)}">
      <span class="cell name-cell">
        ${dir ? `<button type="button" class="expander" data-action="loose-expand" data-cid="${escapeHtml(piece.pieceCid)}" data-testid="loose-expand" aria-expanded="${Boolean(piece.expanded)}"><span class="material-symbols-outlined" aria-hidden="true">${piece.expanded ? "expand_more" : "chevron_right"}</span></button>` : ""}
        <span class="material-symbols-outlined file-icon" aria-hidden="true">${dir ? "folder_zip" : piece.unixfs === "car" ? "deployed_code" : "draft"}</span>
        <span class="name-stack"><span class="name">${escapeHtml(piece.name)}</span>
        ${piece.ipfsRoot ? `<small class="cid" data-testid="loose-ipfs" title="${escapeHtml(piece.ipfsRoot)}">IPFS ${escapeHtml(shortCid(piece.ipfsRoot))}</small>` : ""}</span>
      </span>
      <span class="cell owner">${escapeHtml(kind)}</span>
      <span class="cell mtime">${escapeHtml(when)}</span>
      <span class="cell size">${escapeHtml(formatBytes(piece.size))}</span>
      <span class="cell loose-actions">
        <button type="button" data-action="loose-download" data-cid="${escapeHtml(piece.pieceCid)}" data-testid="loose-download">${dir ? "Download CAR" : "Download"}</button>
        <button type="button" data-action="loose-adopt" data-cid="${escapeHtml(piece.pieceCid)}" data-testid="loose-adopt">Add to folders</button>
        ${dir ? "" : `<button type="button" data-action="loose-open" data-cid="${escapeHtml(piece.pieceCid)}" data-testid="loose-open">Open</button>`}
        ${piece.ipfsRoot ? `<a href="${escapeHtml(gatewayUrl(piece.ipfsRoot))}" target="_blank" rel="noreferrer" data-testid="loose-gateway">Gateway</a>` : ""}
      </span>
      <button type="button" class="row-more" data-action="loose-more" data-testid="row-more" aria-label="More actions for ${escapeHtml(piece.name)}" data-cid="${escapeHtml(piece.pieceCid)}" data-name="${escapeHtml(piece.name)}" data-download="1" data-adopt="1" ${dir ? "" : `data-open="1"`} ${piece.ipfsRoot ? `data-gateway="${escapeHtml(gatewayUrl(piece.ipfsRoot))}"` : ""}><span class="material-symbols-outlined" aria-hidden="true">more_vert</span></button>
    </div>${dir && piece.expanded && piece.children ? renderUnixfsEntries(piece, piece.children, "", 1) : ""}`;
  }
  return `<div class="entry list" role="row" data-testid="loose-row" data-cid="${escapeHtml(piece.pieceCid)}">
    <span class="cell name-cell"><span class="name">${escapeHtml(piece.name)}</span></span>
    <span class="cell owner">${escapeHtml(piece.mime)}</span>
    <span class="cell mtime">${escapeHtml(when)}</span>
    <span class="cell size">${escapeHtml(formatBytes(piece.size))}</span>
    <span class="cell loose-actions">
      <button type="button" data-action="loose-download" data-cid="${escapeHtml(piece.pieceCid)}" data-testid="loose-download">Download</button>
      <button type="button" data-action="loose-open" data-cid="${escapeHtml(piece.pieceCid)}" data-testid="loose-open">Open</button>
    </span>
    <button type="button" class="row-more" data-action="loose-more" data-testid="row-more" aria-label="More actions for ${escapeHtml(piece.name)}" data-cid="${escapeHtml(piece.pieceCid)}" data-name="${escapeHtml(piece.name)}" data-download="1" data-open="1"><span class="material-symbols-outlined" aria-hidden="true">more_vert</span></button>
  </div>`;
}

function entryIcon(entry: Stat, kind: FelKind | "", color = ""): string {
  if (kind === "felarumi") return felarumiSvg();
  if (kind === "felanumio") return felanumioSvg();
  if (kind === "feladeck") return feladeckSvg();
  if (kind === "felaboard") return felaboardSvg();
  const paint = color ? ` style="color:${escapeHtml(color)}"` : "";
  return `<span class="material-symbols-outlined file-icon"${paint} aria-hidden="true">${materialIcon(entry)}</span>`;
}

/** Drive-style empty state: icon, headline, one line of what to do next. */
function renderEmpty(model: ViewModel): string {
  const hint: Record<string, [string, string]> = {
    loose: ["inventory_2", "Pieces in this dataset that no folder points to show up here — for example files saved with Filecoin Drive. Select them and use “Add to folders” to file them without re-uploading."],
    trash: ["delete", "Items you remove stay here until you delete them forever."],
    starred: ["star", "Star files to find them here quickly."],
    shared: ["group", "Paste a share link to keep it here."],
    recent: ["schedule", "Files you open or change show up here."],
    storage: ["database", "Files are listed with the largest first. Move one to trash to free space."],
  };
  // The first thing a new visitor does is upload: one click here instead of New, then Upload files.
  const firstUpload = model.nav === "drive" && !model.query.trim() && !model.mainnetBlocked;
  const [icon, line] = model.query.trim() ? ["search", "Try a different name."] : (hint[model.nav] ?? ["folder_open", "Drop files here or use New to add files and folders."]);
  const actions = firstUpload
    ? `<div class="empty-actions"${model.newMenu ? ` aria-hidden="true"` : ""}><button type="button" class="primary empty-upload" data-action="upload-file" data-testid="empty-upload"><span class="material-symbols-outlined" aria-hidden="true">upload_file</span> Upload files</button><button type="button" class="empty-new" data-action="new-folder" data-testid="empty-new-folder"><span class="material-symbols-outlined" aria-hidden="true">create_new_folder</span> New folder</button></div>`
    : "";
  return `<div class="empty-state"><span class="material-symbols-outlined empty-icon" aria-hidden="true">${icon}</span>
    <p class="empty" data-testid="empty" role="status">${model.nav === "loose" && !model.query.trim() ? `No loose pieces${model.looseSummary ? `<small class="empty-stats">${escapeHtml(model.looseSummary)}</small>` : ""}` : escapeHtml(emptyCopy(model))}</p><p class="empty-hint">${escapeHtml(line)}</p>${actions}</div>`;
}

function emptyCopy(model: ViewModel): string {
  if (model.query.trim()) return "No results";
  if (model.nav === "trash") return "Trash is empty";
  if (model.nav === "starred") return "No starred items";
  if (model.nav === "shared") return "Nothing shared with you yet";
  if (model.nav === "recent") return "Nothing recent";
  if (model.nav === "loose") return model.looseSummary ? `No loose pieces (${model.looseSummary})` : "No loose pieces";
  if (model.nav === "storage") return "No files yet";
  return "This folder is empty";
}

function renderContext(context: ContextState): string {
  const item = (action: string, icon: string, label: string, disabled = false) =>
    `<button type="button" data-action="${action}" ${disabled ? "disabled" : ""}><span class="material-symbols-outlined" aria-hidden="true">${icon}</span> ${label}</button>`;
  const title = context.title ? `<div class="sheet-title" data-testid="sheet-title">${escapeHtml(context.title)}</div>` : "";
  if (context.items?.length) {
    const body = context.items.map((it) => {
      const attrs = `${it.cid ? ` data-cid="${escapeHtml(it.cid)}"` : ""}${it.path ? ` data-path="${escapeHtml(it.path)}"` : ""}`;
      return it.href
        ? `<a class="menu-link" href="${escapeHtml(it.href)}" target="_blank" rel="noreferrer"${attrs}><span class="material-symbols-outlined" aria-hidden="true">${it.icon}</span> ${escapeHtml(it.label)}</a>`
        : `<button type="button" data-action="${it.action ?? ""}"${attrs}><span class="material-symbols-outlined" aria-hidden="true">${it.icon}</span> ${escapeHtml(it.label)}</button>`;
    }).join("");
    return `<div class="menu floating" data-menu="context" data-testid="context-menu" role="menu" aria-label="Actions" style="left:${context.x}px;top:${context.y}px">${title}${body}</div>`;
  }
  const trashItems = context.trash
    ? `${item("restore", "restore_from_trash", "Restore")}${item("delete-forever", "delete_forever", "Delete forever")}${item("copy-name", "content_copy", "Copy name")}${item("copy-path", "folder", "Copy path")}`
    : `${item("trash", "delete", "Move to trash")}`;
  if (context.trash) {
    // Like Drive's Trash: only restore, delete forever, or look at it.
    return `<div class="menu floating" data-menu="context" data-testid="context-menu" role="menu" aria-label="Actions" style="left:${context.x}px;top:${context.y}px">
    ${title}${trashItems}
    ${item("details", "info", "Details")}
  </div>`;
  }
  return `<div class="menu floating" data-menu="context" data-testid="context-menu" role="menu" aria-label="Actions" style="left:${context.x}px;top:${context.y}px">
    ${title}${item("open", "open_in_new", "Open")}
    ${context.pdf ? item("annotate-sign", "draw", "Annotate & sign") : ""}
    ${item("open-tab", "tab", "Open in new tab")}
    ${item("share", "share", "Share")}
    ${item("download", "download", "Download")}
    ${context.directory ? "" : item("toggle-offline", "offline_pin", context.offline ? "Remove offline copy" : "Make available offline")}
    ${item("rename", "edit", "Rename")}
    ${item("move", "drive_file_move", "Move to")}
    ${item("copy", "content_copy", "Make a copy")}
    ${item("add-shortcut", "shortcut", "Add shortcut")}
    ${item("copy-name", "content_copy", "Copy name")}
    ${item("copy-path", "folder", "Copy path")}
    ${item("star", "star", context.starred ? "Unstar" : "Star")}
    ${trashItems}
    ${context.directory ? "" : item("versions", "history", "Manage versions")}
    ${item("details", "info", "Details")}
    ${context.directory ? renderFolderColors() : ""}
  </div>`;
}

function renderFolderColors(): string {
  const swatches = FOLDER_COLORS.map(
    (color) =>
      `<button type="button" class="color-swatch" data-action="folder-color" data-color="${color.id}" data-testid="folder-color-${color.id}" aria-label="${escapeHtml(color.label)}" style="background:${color.hex}"></button>`,
  ).join("");
  return `<div class="folder-colors" data-testid="folder-colors">${swatches}<button type="button" class="color-clear" data-action="folder-color" data-color="" data-testid="folder-color-clear" aria-label="Default color">Default</button></div>`;
}

function historyMillis(timestamp: number): number {
  return timestamp * (timestamp < 10_000_000_000 ? 1000 : 1);
}

function locationOf(path: string): string {
  const parts = path.split("/").filter(Boolean);
  parts.pop();
  return ["My Folders", ...parts].join(" / ");
}

function fileKind(stat: { type: string; name: string; mime?: string }): string {
  if (stat.type === "dir") return "Folder";
  const editor = felKind(stat.name);
  if (editor === "felarumi") return "ProvenPen document";
  if (editor === "felanumio") return "ProvenGrid spreadsheet";
  if (editor === "feladeck") return "ProvenDeck presentation";
  if (editor === "felaboard") return "ProvenBoard whiteboard";
  const mime = guessMime(stat.name, stat.mime);
  if (mime === "application/pdf") return "PDF";
  if (mime.startsWith("image/")) return "Image";
  if (mime.startsWith("video/")) return "Video";
  if (mime.startsWith("audio/")) return "Audio";
  if (mime.startsWith("text/") || mime === "application/json") return "Text";
  return "File";
}

function renderDetails(details: ViewModel["details"] & object, owner: string, starred: boolean, query: string, offline: boolean): string {
  const isWallet = /^0x[0-9a-fA-F]{40}$/.test(owner);
  const who = isWallet ? personOf(owner) : null;
  const ownerLabel = who?.displayName || (owner ? shortAddress(owner) : "You");
  const stamps = details.history.map((entry) => entry.timestamp).filter((stamp) => stamp > 0);
  const created = formatWhen(stamps.length ? Math.min(...stamps.map(historyMillis)) : details.stat.mtime);
  const modified = formatWhen(details.stat.mtime);
  const history = [...details.history].reverse();
  const rows = history.length
    ? history
        .map(
          (entry) =>
            `<li><span>v${entry.version.toString()}</span> ${escapeHtml(entry.change ?? "commit")} <time>${escapeHtml(formatWhen(entry.timestamp * (entry.timestamp < 10_000_000_000 ? 1000 : 1)))}</time></li>`,
        )
        .join("")
    : `<li>No commits for this item yet</li>`;
  return `<aside class="details" data-testid="details" aria-label="Details">
    <header><h2>${highlightName(details.stat.name, query)}</h2><span class="detail-actions">${isTrashPath(details.stat.path) || details.stat.path === "/" ? "" : `<button type="button" class="detail-star" data-action="star-details" data-testid="star-details" aria-pressed="${starred ? "true" : "false"}" aria-label="${starred ? "Remove from Starred" : "Add to Starred"}"><span class="material-symbols-outlined${starred ? " filled" : ""}" aria-hidden="true">star</span></button>`}${isTrashPath(details.stat.path) || details.stat.path === "/" ? "" : `<button type="button" data-action="link-details" data-testid="link-details" aria-label="Copy link"><span class="material-symbols-outlined" aria-hidden="true">link</span></button>`}<button type="button" data-action="download-details" data-testid="download-details" aria-label="Download"><span class="material-symbols-outlined" aria-hidden="true">download</span></button>${details.stat.type === "dir" ? "" : `<button type="button" data-action="toggle-offline" data-testid="offline-details" aria-pressed="${offline ? "true" : "false"}" aria-label="${offline ? "Remove offline copy" : "Make available offline"}"><span class="material-symbols-outlined" aria-hidden="true">offline_pin</span></button>`}${isTrashPath(details.stat.path) ? "" : `<button type="button" data-action="rename-details" data-testid="rename-details" aria-label="Rename"><span class="material-symbols-outlined" aria-hidden="true">edit</span></button>`}<button type="button" data-action="close-details" aria-label="Close details"><span class="material-symbols-outlined" aria-hidden="true">close</span></button></span></header>
    <p class="meta">${escapeHtml(fileKind(details.stat))} · ${details.stat.type === "dir" ? "—" : escapeHtml(formatBytes(details.stat.size))}</p>
    <dl class="detail-facts" data-testid="detail-facts">
      <dt>Type</dt><dd data-testid="detail-type">${escapeHtml(fileKind(details.stat))}</dd>
      <dt>Owner</dt><dd data-testid="detail-owner">${escapeHtml(ownerLabel)}</dd>
      <dt>Created</dt><dd data-testid="detail-created">${escapeHtml(created)}</dd>
      <dt>Modified</dt><dd data-testid="detail-modified">${escapeHtml(modified)}</dd>
      <dt>Opened</dt><dd data-testid="detail-opened">${escapeHtml(details.openedAt ? formatWhen(details.openedAt) : "—")}</dd>
      <dt>Location</dt><dd data-testid="detail-location"><button type="button" class="where-link" data-action="open-location" data-path="${encodeURIComponent(parentPath(details.stat.path))}" data-select="${encodeURIComponent(details.stat.path)}">${highlightName(locationOf(details.stat.path), query)}</button></dd>
      <dt>Description</dt><dd><textarea class="detail-description" data-testid="detail-description" rows="3" maxlength="2000" placeholder="Add a description">${escapeHtml(details.description ?? "")}</textarea></dd>
      ${details.contains ? `<dt>Contains</dt><dd data-testid="detail-contains">${escapeHtml(details.contains)}</dd>` : ""}
    </dl>
    <label>Activity</label>
    <ul class="activity-log" data-testid="activity">
      ${(details.events ?? [])
        .map(
          (event) =>
            `<li data-testid="activity-${event.kind}">${escapeHtml(fileEventLabel(event))} · ${escapeHtml(formatWhen(event.when))}</li>`,
        )
        .join("")}
      <li data-testid="activity-modified">You modified this · ${escapeHtml(modified)}</li>
      <li data-testid="activity-created">You created this · ${escapeHtml(created)}</li>
    </ul>
    <label>Piece CID</label>
    <div class="cid-row">
      <code data-testid="piece-cid">${escapeHtml(details.pieceCid || "—")}</code>
      <button type="button" data-testid="copy-cid" data-action="copy-cid" ${details.pieceCid ? "" : "disabled"}>Copy</button>
    </div>
    <label>Version</label>
    <p data-testid="volume-version">${details.version.toString()}</p>
    ${details.stat.ipfs ? `<label>IPFS root</label><code data-testid="ipfs-cid">${escapeHtml(details.stat.ipfs)}</code>` : ""}
    ${details.stat.importedCar ? `<p data-testid="imported-car">Imported CAR · stored unchanged</p>` : ""}
    <label>Copies</label>
    <p data-testid="copy-count">${details.copies}</p>
    ${details.providers.length ? `<p data-testid="copy-providers">${escapeHtml(details.providers.join(", "))}</p>` : ""}
    ${details.indexing ? `<label>Indexing</label><p data-testid="indexing-status">${escapeHtml(details.indexing)}</p>${details.stat.ipfs ? `<button type="button" data-testid="check-indexing" data-action="check-indexing" data-cid="${escapeHtml(details.stat.ipfs)}">Check indexing</button>` : ""}` : ""}
    ${
      details.shareUrl
        ? `<label>${details.stat.type === "dir" || (details.previewable && !details.stat.importedCar) ? "Share" : "Piece link"}</label>
      <div class="cid-row">
        <a data-testid="share-link" href="${escapeHtml(details.shareUrl)}">${escapeHtml(details.shareUrl)}</a>
        <button type="button" data-testid="copy-share" data-action="copy-share">Copy link</button>
      </div>
      ${details.previewable && !details.stat.importedCar ? `<a data-testid="gateway-preview" href="${escapeHtml(details.directUrl ?? details.shareUrl)}" target="_blank" rel="noreferrer">Gateway preview</a>` : ""}
      <div class="qr" data-testid="share-qr">${details.qr ?? ""}</div>`
        : ""
    }
    <label>History</label>
    <ul class="history" data-testid="history">${rows}</ul>
  </aside>`;
}

function downloadRows(model: ViewModel): string {
  const queue = model.downloads;
  const active = queue.active
    ? `<p data-testid="download-active">${escapeHtml(queue.active.name)} · ${escapeHtml(queue.active.stage)}</p>`
    : "";
  const finished = queue.finished
    .map((item) =>
      item.path
        ? `<p data-testid="download-finished"><button type="button" data-action="open-download" data-path="${encodeURIComponent(item.path)}" data-testid="open-download">${escapeHtml(item.name)}</button></p>`
        : `<p data-testid="download-finished">${escapeHtml(item.name)}</p>`,
    )
    .join("");
  const pending = queue.pending
    .map(
      (item) =>
        `<li data-testid="download-queued">${escapeHtml(item.name)} <button type="button" data-testid="cancel-download" data-action="cancel-download" data-id="${encodeURIComponent(item.id)}">Cancel</button></li>`,
    )
    .join("");
  const error = queue.error ? `<p class="error" data-testid="download-error">${escapeHtml(queue.error)}</p>` : "";
  return `${active}${finished}${error}<ul>${pending}</ul>`;
}

function renderDialog(dialog: DialogState): string {
  const folders = dialog.bare
    ? ""
    : dialog.folders
    ? `<label class="field">Folder
        <select data-testid="move-dest" name="dest">${dialog.folders
          .map(
            (folder) =>
              `<option value="${encodeURIComponent(folder.path)}" ${folder.path === dialog.dest ? "selected" : ""}>${escapeHtml(folder.label)}</option>`,
          )
          .join("")}</select>
      </label>
      <div class="move-new">
        <input data-testid="move-new-name" name="folder-name" placeholder="New folder" autocomplete="off" />
        <button type="button" data-action="move-new-folder" data-testid="move-new-folder">New folder</button>
      </div>`
    : `<label class="field">${escapeHtml(dialog.label ?? "Name")}
        <input data-testid="dialog-input" name="name" value="${escapeHtml(dialog.value)}" autocomplete="off" />
      </label>`;
  return `<div class="backdrop" data-testid="dialog">
    <form class="dialog" role="dialog" aria-label="${escapeHtml(dialog.title)}">
      <h2>${escapeHtml(dialog.title)}</h2>
      ${folders}
      ${dialog.note ? `<p class="note" data-testid="dialog-note">${escapeHtml(dialog.note)}</p>` : ""}
      <div class="dialog-actions">
        <button type="button" data-action="close-dialog">Cancel</button>
        <button class="primary" type="submit" data-testid="${dialog.testid}">${escapeHtml(dialog.submit)}</button>
      </div>
    </form>
  </div>`;
}

function renderPreview(preview: PreviewState, prev: boolean, next: boolean): string {
  let body = `<p>No preview for this file.</p>`;
  if (preview.loading) body = `<p class="preview-loading" data-testid="preview-loading" role="status"><span class="spinner" aria-hidden="true"></span> Opening…</p>`;
  else if (preview.unavailable) body = `<div class="unavailable" data-testid="preview-unavailable" role="alert"><p><strong>This file is unavailable right now.</strong> Its storage providers didn't answer. Your file is still recorded on chain.</p><button type="button" class="primary" data-action="retry-open" data-path="${escapeHtml(preview.unavailable)}" data-testid="retry-open">Retry</button></div>`;
  else body = previewBodyHtml(preview);
  const zoom = preview.zoom ?? 1;
  const rotation = preview.rotation ?? 0;
  const image = preview.kind === "image" && !preview.loading && !preview.unavailable;
  if (image && (zoom > 1 || rotation)) {
    const width = zoom > 1 ? `width:${Math.round(zoom * 100)}%;max-width:none;height:auto;max-height:none;` : "";
    const turn = rotation ? `transform:rotate(${rotation}deg);` : "";
    body = body.replace("<img ", `<img style="${width}${turn}" `);
  }
  const copyButton = preview.kind === "text" && preview.text !== undefined
    ? `<button type="button" data-action="preview-copy" data-testid="preview-copy" aria-label="Copy text"><span class="material-symbols-outlined" aria-hidden="true">content_copy</span></button>`
    : "";
  const zoomButtons = image
    ? `<button type="button" data-action="preview-zoom" data-dir="out" data-testid="preview-zoom-out" aria-label="Zoom out" ${zoom <= 1 ? "disabled" : ""}><span class="material-symbols-outlined" aria-hidden="true">remove</span></button><button type="button" data-action="preview-zoom" data-dir="in" data-testid="preview-zoom-in" aria-label="Zoom in" ${zoom >= 3 ? "disabled" : ""}><span class="material-symbols-outlined" aria-hidden="true">add</span></button><button type="button" data-action="preview-rotate" data-testid="preview-rotate" aria-label="Rotate"><span class="material-symbols-outlined" aria-hidden="true">rotate_right</span></button>`
    : "";
  const annotate = preview.kind === "pdf" && !preview.loading && !preview.unavailable
    ? `<button type="button" data-action="annotate-sign" data-testid="annotate-sign">Annotate &amp; sign</button>`
    : "";
  const step = (action: string, testid: string, label: string, icon: string, enabled: boolean) =>
    `<button type="button" class="preview-step" data-action="${action}" data-testid="${testid}" aria-label="${label}" ${enabled ? "" : "disabled"}><span class="material-symbols-outlined" aria-hidden="true">${icon}</span></button>`;
  return `<div class="backdrop preview-backdrop" data-testid="preview">
    ${step("preview-prev", "preview-prev", "Previous", "chevron_left", prev)}
    <div class="preview" role="dialog" aria-label="${escapeHtml(preview.name)}">
      <header><h2>${escapeHtml(preview.name)}</h2><span class="preview-actions">${annotate}${zoomButtons}${copyButton}${previewActionsHtml(preview)}<button type="button" data-action="preview-print" data-testid="preview-print" aria-label="Print"><span class="material-symbols-outlined" aria-hidden="true">print</span></button><button type="button" data-action="preview-tab" data-testid="preview-tab" aria-label="Open in a new tab"><span class="material-symbols-outlined" aria-hidden="true">open_in_new</span></button><button type="button" data-action="preview-fullscreen" data-testid="preview-fullscreen" aria-label="Full screen"><span class="material-symbols-outlined" aria-hidden="true">fullscreen</span></button><button type="button" data-action="close-preview" aria-label="Close preview"><span class="material-symbols-outlined" aria-hidden="true">close</span></button></span></header>
      <div class="preview-body${image ? " preview-body-image" : ""}${image && zoom > 1 ? " zoomed" : ""}">${body}</div>
    </div>
    ${step("preview-next", "preview-next", "Next", "chevron_right", next)}
  </div>`;
}


/** Create dataset, session refresh, and both disconnects live in one Tools popup.
 *  "Disconnect session key" forgets this browser's session key (and refunds leftover tFIL on a full wallet).
 *  "Disconnect account" signs out of the drive. They are different actions. */
function renderTools(model: ViewModel): string {
  return `<div class="tools-slot">
    <button type="button" data-action="open-tools" data-testid="tools-toggle" aria-haspopup="dialog" aria-expanded="${model.toolsMenu ? "true" : "false"}">Tools</button>
  </div>`;
}

/** Tools opens as a modal pop-up (same backdrop/modal styling as "What it costs"), outside the account menu. */
function renderToolsModal(model: ViewModel): string {
  if (!model.toolsMenu) return "";
  const panel = model.panel;
  const sessionReady = Boolean(panel?.sessionReady);
  const sessionBtn = sessionReady
    ? `<button type="button" data-action="refresh-session" data-testid="session-refresh">Refresh session key</button>
       <button type="button" data-action="refund-session" data-testid="refund-session" title="Forget this browser's session key${isSponsored() ? "" : " and send leftover tFIL/FIL back to your wallet"}">${isSponsored() ? "Disconnect session key" : "Disconnect session key and refund"}</button>`
    : "";
  // Destructive and rarely wanted: lives only in this pop-up (not the main menu), still behind its own confirmation.
  const picked = panel?.datasets.find((x) => x.id === panel.selectedDatasetId);
  const terminate = picked && /^\d+$/.test(picked.id) && panel?.sessionReady
    ? `<hr class="tools-sep" /><button type="button" class="danger slim" data-action="terminate-dataset" data-testid="terminate-dataset" title="Ends storage for this dataset. Its files can no longer be read.">Delete dataset #${escapeHtml(picked.id)}</button>`
    : "";
  return `<div class="costs-backdrop tools-backdrop" data-action="tools-close" data-testid="tools-backdrop">
    <div class="costs-modal tools-modal tools-menu" role="dialog" aria-modal="true" aria-labelledby="tools-title" data-menu="tools" data-testid="tools-menu">
      <button type="button" class="close" data-action="tools-close" data-testid="tools-close" aria-label="Close">×</button>
      <h2 id="tools-title">Tools</h2>
      ${datasetVisibilityPicker()}
      <button type="button" data-action="create-dataset" data-testid="create-dataset">Create dataset</button>
      <p class="note">${escapeHtml(model.costs.datasetNote)}</p>
      ${sessionBtn}
      ${model.controllerExportAvailable ? `<button type="button" data-action="export-controller" data-testid="export-controller" title="Download a key file that lets desktop software add and remove files here until it expires">Export LimitedController</button>` : ""}
      <button type="button" data-action="disconnect" data-testid="disconnect">Disconnect account</button>
      ${terminate}
    </div>
  </div>`;
}

function renderAccount(model: ViewModel): string {
  const panel = model.panel;
  const step = model.setupStep;
  const setup = panel
    ? `<section class="account-section" data-testid="wallet-setup">
      <p class="section-title">Wallet</p>
      ${isSponsored() ? "" : `<p class="account-line">${escapeHtml(panel.fil)} FIL · ${escapeHtml(panel.usdfc)} USDFC</p>`}
      ${isSponsored()
        ? sponsoredCredits(model, "primary slim")
        : panel.paymentsReady
        ? `<p class="account-line status ok" data-testid="payment-status">Storage payment approved</p>`
        : `<button type="button" class="primary slim" data-action="fix-payments" data-testid="fix-payments">${escapeHtml(step?.action === "fix-payments" ? step.label : "Enable storage payment")}</button>
           <p class="note">${escapeHtml(model.costs.depositNote)}</p>`}
      <p class="account-line" data-testid="session-status">${panel.sessionReady ? `Session key ready${panel.sessionExpiry ? ` until ${escapeHtml(panel.sessionExpiry)}` : ""}` : "Session key missing"}</p>
      ${panel.sessionReady
        ? ""
        : isSponsored() && panel.paymentsReady && panel.sessionPending
        ? `<p class="account-line" data-testid="session-progress" role="status">Registering this browser on Filecoin… first save waits until the key lands.</p>`
        : `<button type="button" class="primary slim" data-action="authorize" data-testid="authorize-session">${escapeHtml(step?.action === "authorize" ? step.label : "Authorize session key")}</button>
           <p class="note" data-testid="session-lazy-note">Not needed to browse. Your first save asks for it (1 signature).</p>`}
      ${step && step.action !== "fix-payments" && step.action !== "authorize" ? `<button type="button" class="primary slim" data-action="${step.action}" data-testid="setup-step">${escapeHtml(step.label)}</button>` : ""}
      ${privateFallbackBanner(model)}
      <p class="account-line">Folder ${escapeHtml(volumeLabel(model.volumeName))} · encryption ${model.encrypted ? "on" : "off"}</p>
    </section>`
    : "";
  return `<div class="menu account-menu" data-menu="account" data-testid="account-menu">
    <p class="account-line">${escapeHtml(panel?.ens || (/^0x[0-9a-fA-F]{40}$/.test(model.owner) ? model.owner : "Your account is being set up"))}</p>
    ${renderIdentity(model.owner)}
    ${renderDatasetSection(model)}
    ${setup}
    <label class="check"><input data-testid="autosave-uploads" type="checkbox" ${model.autoSaveUploads ? "checked" : ""}/> Auto-save uploads</label>
    <label class="check"><input data-testid="convert-office" type="checkbox" ${model.convertOffice ? "checked" : ""}/> Convert Word, Excel, and CSV into ProvenPen and ProvenGrid</label>
    ${renderTools(model)}
  </div>`;
}

/** Identity lives on its own page (/identity/); the drive shows it and links there. */
function renderIdentity(owner: string): string {
  if (!/^0x[0-9a-fA-F]{40}$/.test(owner)) return "";
  const who = personOf(owner);
  const back = typeof location === "undefined" ? "" : `?return=${encodeURIComponent(location.href)}`;
  return `<div class="identity-line" data-testid="identity-summary">
      ${avatarHtml(who, 28)}
      <span><strong data-testid="identity-name">${escapeHtml(who.displayName)}</strong>${who.identity ? "" : `<small> · guest name</small>`}</span>
      <a href="./identity/${back}" data-testid="identity-edit">${who.identity ? "Edit identity" : "Set up identity"}</a>
    </div>
    <p class="note">Your name in ProvenPen and ProvenGrid.</p>`;
}

function renderTxlog(model: ViewModel): string {
  return `<section class="txlog" data-testid="txlog" aria-label="Transaction log">
    <header>Transaction log<button type="button" class="close" data-action="toggle-txlog" aria-label="Close">×</button></header>
    <div class="activity" data-testid="activity">${renderSessionEntry(model)}${model.activity.map(renderActivityItem).join("")}</div>
    ${model.chainSteps.length ? `<details class="txlog-details" data-testid="txlog-details"${(model.chainDetailsOpen ?? !(model.activity.length || model.sessionPrompt)) ? " open" : ""}><summary>On-chain details</summary>${renderChainSteps(model.chainSteps)}</details>` : ""}
    ${!model.activity.length && !model.sessionPrompt && !model.chainSteps.length ? `<p class="note">Nothing yet. Saves and wallet requests show up here.</p>` : ""}
  </section>`;
}

/** Confirm dialog for "Export LimitedController": expiry choice and opt-in owner key. Private-folder keys are always included. */
function renderControllerExport(model: ViewModel): string {
  const state = model.controllerExport;
  if (!state) return "";
  const options = CONTROLLER_EXPIRY_CHOICES.map((choice) => `<option value="${choice.id}"${choice.id === state.expiry ? " selected" : ""}>${escapeHtml(choice.label)}</option>`).join("");
  const disabled = state.busy ? " disabled" : "";
  return `<div class="costs-backdrop controller-backdrop" data-action="controller-cancel" data-testid="controller-backdrop">
    <div class="costs-modal controller-modal" role="dialog" aria-modal="true" aria-labelledby="controller-title" data-testid="controller-export">
      <button type="button" class="close" data-action="controller-cancel" data-testid="controller-close" aria-label="Close"${disabled}>×</button>
      <h2 id="controller-title">Export LimitedController</h2>
      <p class="lede">This downloads a file with a new key for these folders, plus the API address, this wallet, the main dataset, and the private-folder keys needed to upload and download private files.</p>
      <p class="note" data-testid="controller-warning"><strong>Anyone who holds the file can add and remove files in these folders until the key expires, and can read and write your private files</strong> (the private-folder key does not expire with the controller key). It cannot withdraw USDFC. Keep it as private as a password.</p>
      <label class="check">Key expires after
        <select name="controller-expiry" data-testid="controller-expiry"${disabled}>${options}</select>
      </label>
      <label class="check"><input type="checkbox" name="controller-owner" data-testid="controller-owner"${state.includeOwner ? " checked" : ""}${disabled}/> Include owner key (full control)</label>
      ${state.includeOwner
        ? `<p class="note danger-note" role="alert" data-testid="controller-owner-warning"><strong>Whoever holds the file gets full owner control of these folders with no expiry.</strong> That includes the raw passkey output and the owner signing key. USDFC still cannot be withdrawn (the contract refuses). Treat this file like your passkey.</p>`
        : `<p class="note" data-testid="controller-owner-note">The owner key is not included. The controller can change files until it expires, including private files, but it cannot act as the passkey owner.</p>`}
      ${state.error ? `<p class="note error" role="alert" data-testid="controller-error">${escapeHtml(state.error)}</p>` : ""}
      ${state.busy ? `<p class="note" role="status" data-testid="controller-busy"><span class="spinner" aria-hidden="true"></span> Waiting for your passkey, then the chain…</p>` : ""}
      <div class="actions">
        <button type="button" data-action="controller-cancel" data-testid="controller-cancel"${disabled}>Cancel</button>
        <button type="button" class="primary" data-action="controller-confirm" data-testid="controller-confirm"${disabled}>Export controller file</button>
      </div>
    </div>
  </div>`;
}

function renderCosts(): string {
  return `<div class="costs-backdrop" data-action="costs-close" data-testid="costs-backdrop">
    <div class="costs-modal" role="dialog" aria-modal="true" aria-labelledby="costs-title" data-testid="costs">
      <button type="button" class="close" data-action="costs-close" data-testid="costs-close" aria-label="Close">×</button>
      <h2 id="costs-title">What it costs</h2>
      <p class="lede">ProvenPen documents and ProvenGrid spreadsheets are included — you only pay Filecoin storage.</p>
      <p><strong>Per month:</strong></p>
      <ul class="cost-list">
        <li>$2.50/TiB = a penny for 4 GB</li>
        <li>$0.12 per dataset ($0.50 at start)</li>
        <li>A penny per piece added</li>
      </ul>
      <p class="note"><a href="${DOCS_COSTS_URL}" target="_blank" rel="noreferrer">How Filecoin storage is priced</a></p>
    </div>
  </div>`;
}

function renderToasts(toasts: ToastRow[]): string {
  if (!toasts.length) return "";
  return `<div class="toasts" data-testid="toasts" aria-live="polite">${toasts
    .map((toast) => `<div class="toast" data-testid="toast" role="status">${escapeHtml(toast.text)}${toast.action ? `<button type="button" class="toast-action" data-action="${escapeHtml(toast.action)}" data-testid="toast-action">${escapeHtml(toast.actionLabel ?? "Open")}</button>` : ""}<button type="button" data-action="dismiss-toast" data-id="${toast.id}" aria-label="Dismiss">×</button></div>`)
    .join("")}</div>`;
}

function renderUploads(model: ViewModel): string {
  const uploads = model.uploads;
  const queue = model.downloads;
  const hasDownloads = Boolean(queue.active || queue.pending.length || queue.error || queue.finished.length);
  if (!uploads.length && !hasDownloads) return "";
  const active = uploads.some((item) => item.status === "uploading");
  const failed = uploads.filter((item) => item.status === "error").length;
  const done = uploads.filter((item) => item.status === "done").length;
  const waiting = uploads.filter((item) => item.status === "waiting").length;
  const downloaded = queue.finished.length;
  const title = active
    ? `Uploading ${uploads.filter((item) => item.status === "uploading").length}`
    : queue.active
      ? `Downloading ${queue.active.name}`
      : waiting
        ? `${waiting} upload${waiting === 1 ? "" : "s"} waiting for wallet setup`
        : failed
          ? `${failed} upload${failed === 1 ? "" : "s"} failed`
          : queue.error
            ? "A download failed"
            : [done ? `${done} upload${done === 1 ? "" : "s"} complete` : "", downloaded ? `${downloaded} download${downloaded === 1 ? "" : "s"} complete` : ""].filter(Boolean).join(", ") || "Transfers";
  const expanded = (model.uploadsOpen ?? null) ?? (active || waiting > 0 || failed > 0 || Boolean(queue.active) || queue.pending.length > 0 || Boolean(queue.error));
  const toggle = `<button type="button" data-action="toggle-uploads" data-testid="toggle-uploads" aria-expanded="${expanded}" aria-label="${expanded ? "Collapse" : "Expand"} transfers"><span class="material-symbols-outlined" aria-hidden="true">${expanded ? "expand_more" : "expand_less"}</span></button>`;
  const uploadRows = !expanded
    ? ""
    : uploads
        .map(
          (item) => `<div class="upload-row" data-status="${item.status}">
          ${item.status === "done" ? `<button type="button" data-action="open-upload" data-path="${encodeURIComponent(item.id)}" data-testid="open-upload">${escapeHtml(item.name)}</button>` : `<span>${escapeHtml(item.name)}</span>`}${item.status === "waiting" ? `<span class="note" data-testid="upload-waiting">Waiting for wallet setup</span>` : item.status === "uploading" ? `<span class="note" data-testid="upload-note">Saving to Filecoin, about a minute. Keep this page open.</span>` : ""}
          <progress value="${item.progress}" max="100"></progress>
        </div>`,
        )
        .join("");
  const downloads = hasDownloads ? `<div class="download-queue" data-testid="download-queue">${expanded ? downloadRows(model) : ""}</div>` : "";
  return `<section class="uploads" data-testid="upload-panel" data-collapsed="${expanded ? "false" : "true"}">
    <header><span data-testid="upload-title">${title}</span><span class="upload-actions">${toggle}<button type="button" data-action="dismiss-uploads" aria-label="Close transfers">×</button></span></header>
    ${uploadRows}${downloads}
  </section>`;
}

function renderParticipantCopies(model: ViewModel): string {
  const copies = model.participantCopies ?? [];
  if (!copies.length || model.nav !== "drive") return "";
  const rows = copies
    .map(
      (copy) => `<li class="copy-row" data-testid="participant-copy">
        <span class="material-symbols-outlined" aria-hidden="true">file_copy</span>
        <span class="copy-what"><strong>${escapeHtml(copy.title || "Untitled")}</strong> — ${escapeHtml(copy.from)} saved a copy while you were away${copy.mode === "version" ? "" : " (it changed since, so it goes beside the original)"}</span>
        <button type="button" class="text-btn" data-action="copy-take" data-copy-id="${escapeHtml(copy.id)}">${copy.mode === "version" ? "Save as new version" : "Copy to my folders"}</button>
        <button type="button" class="text-btn" data-action="copy-dismiss" data-copy-id="${escapeHtml(copy.id)}">Dismiss</button>
      </li>`,
    )
    .join("");
  return `<section class="participant-copies" data-testid="participant-copies" aria-label="Participant copies">
    <h3>Participant copies</h3>
    <ul>${rows}</ul>
  </section>`;
}

/** The choice survives re-renders (a progress tick used to snap Public back to Private before Create dataset was clicked). */
let datasetVisibilityChoice: "private" | "public" = "private";
export function setDatasetVisibilityChoice(value: string): void {
  datasetVisibilityChoice = value === "public" ? "public" : "private";
}

/** Default is private; public stays choosable. */
function datasetVisibilityPicker(): string {
  const pub = datasetVisibilityChoice === "public";
  return `<div class="visibility-pick" role="radiogroup" aria-label="Dataset visibility">
    <label class="check"><input type="radio" name="dataset-visibility" value="private" data-testid="visibility-private" ${pub ? "" : "checked"}/> Private — only people you share a link with can read it</label>
    <label class="check"><input type="radio" name="dataset-visibility" value="public" data-testid="visibility-public" ${pub ? "checked" : ""}/> Public</label>
  </div>`;
}

function privateFallbackBanner(model: ViewModel): string {
  if (!model.privateFallbackNotice) return "";
  return `<p class="note private-fallback" data-testid="private-fallback-notice" role="status">${escapeHtml(model.privateFallbackNotice)} <button type="button" class="text-btn" data-action="connect-full-wallet" data-testid="connect-full-wallet">Connect a full wallet for privacy</button></p>`;
}
