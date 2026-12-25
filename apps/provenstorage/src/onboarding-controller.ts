import { retryTransient } from "fil-folders";
import type { ChainReport } from "./chain-step.js";
import type { DriveApp } from "./drive-app.js";
import { canEnter, isSessionPermissionError, type WalletPanel } from "./onboarding-logic.js";
import { isSponsored } from "./sponsored.js";
import type { OnboardingIO } from "./onboarding-io.js";
import { INTENTS, withWalletIntent } from "./wallet-prompts.js";
import { storeEncrypt, storeVolumeName, type ChainChoice, type Session } from "./session.js";
import { isNoPrfError, PRIVATE_FALLBACK_NOTICE } from "./private/key-source.js";
import { newDatasetId } from "./create-recovery.js";
import { friendlyError } from "./friendly-error.js";
import { patchOp } from "./ops.js";
import { shouldPeekOnResume } from "./boot-owner.js";
import { clearCheckoutPending, markCheckoutPending } from "./checkout-pending.js";

export async function prepareOnboarding(app: DriveApp, io: OnboardingIO): Promise<void> {
  app.setKnownVisitor(io.knownVisitor?.() ?? true);
  try {
    app.setWallets(await io.discover());
  } catch {
    app.setWallets([]);
  }
  app.onConnect = async (input) => {
    await io.connect({ rdns: app.walletRdns || null, chain: input.chain });
    if (input.create && isSponsored()) {
      // "Create a new storage folder": the new passkey goes straight to Stripe Checkout (no setup screen in between).
      // After Checkout the settling card shows while the account becomes usable; see checkout-pending.ts.
      app.setConnectStatus("Taking you to checkout…");
      markCheckoutPending(input.chain);
      try {
        await io.fixPayments(input.chain, (step) => app.noteChain(step), false);
      } catch (error) {
        clearCheckoutPending(input.chain);
        throw error;
      }
      // Normally the page is already leaving for Stripe. If payment was in fact ready (a returning account), carry on as a sign-in.
      const ready = await io.snapshot(input).catch(() => null);
      if (!ready?.paymentsReady) return;
      clearCheckoutPending(input.chain);
      await continueOnboarding(app, io, input, true);
      return;
    }
    // Lazy session key: Connect only shows the (public) drive; the key is authorized (and funded) at the first save.
    // Only when nothing can be shown without it (encrypted volume, no public read) does Connect ask for it.
    const peeked = await peekDrive(app, io, input.encrypt);
    await continueOnboarding(app, io, input, !peeked);
  };
  app.onRetryLoad = async () => {
    const peeked = await peekDrive(app, io);
    if (peeked || app.volume) return;
    const input = { chain: app.chain, volumeName: app.volumeName, encrypt: app.encryptPref };
    let panel = app.panel;
    if (isSponsored() && panel?.paymentsReady) {
      // New device or cleared site data: no session key in this browser. Retry registers one
      // (joins an in-flight authorize) before reopening, instead of reopening into the same error.
      panel = await io.snapshot(input).catch(() => panel);
      if (panel && !panel.sessionReady && panel.selectedDatasetId) {
        try {
          await io.authorize(app.chain, false, (step) => app.noteChain(step));
          panel = await io.snapshot(input);
          app.showPanel(panel);
        } catch (error) {
          console.error("ProvenStorage authorize", error);
          app.notePublicReadError(error instanceof Error ? error.message : "The session key was not authorized.");
          return;
        }
      }
    }
    // Session already set up: Retry reopens the writable folders too (no new signature).
    if (panel && canEnter(panel)) await openDrive(app, io, input).catch(() => undefined);
  };
  app.onPickDataset = (id) => io.selectDataset(id, app.chain);
  app.onSwitchDataset = async (id) => {
    const chain = app.chain;
    const volumeName = app.volumeName;
    io.selectDataset(id, chain);
    const wasWritable = Boolean(app.volume && !app.readOnly);
    app.resetForDataset();
    const panel = await io.snapshot({ chain, volumeName });
    app.showPanel(panel);
    // Writable session: reopen on the new dataset. Otherwise browse it read-only from chain.
    if (wasWritable && canEnter(panel)) {
      await openDrive(app, io, { chain, volumeName, encrypt: app.encryptPref });
      return;
    }
    const peeked = await peekDrive(app, io);
    if (!peeked && !app.volume && canEnter(panel)) await openDrive(app, io, { chain, volumeName, encrypt: app.encryptPref });
  };
  app.onSetupAction = async (action, value) => {
    const chain = app.chain;
    const volumeName = app.volumeName;
    const encrypt = app.encryptPref;
    const report = (step: ChainReport) => app.noteChain(step);
    if (action === "authorize" || action === "refresh-session") await io.authorize(chain, action === "refresh-session", report);
    else if (action === "refresh-panel") {
      // The wallet menu just opened: re-read balances and dataset piece counts instead of showing cached values.
      app.showPanel(await io.snapshot({ chain, volumeName }));
      return;
    }
    else if (action === "refund-session") {
      await refundSession(app, io);
      return;
    }
    else if (action === "fix-payments") {
      try {
        await io.fixPayments(chain, report, false);
      } catch (error) {
        app.failChain("payment", error instanceof Error ? error.message : "Payment could not start.");
        throw error;
      }
      await continueOnboarding(app, io, { chain, volumeName, encrypt }, true);
      return;
    }
    else if (action === "add-funds") {
      try {
        await io.fixPayments(chain, report, true);
      } catch (error) {
        app.failChain("payment", error instanceof Error ? error.message : "Payment could not start.");
        throw error;
      }
      app.showPanel(await io.snapshot({ chain, volumeName }));
      return;
    }
    else if (action === "create-dataset" || action === "create-private-dataset") {
      const visibility = datasetVisibilityFor(action, value);
      const op = app.beginOp({ kind: "dataset", label: visibility === "private" ? "Create private dataset" : "Create dataset", stage: "pending" });
      const beforeIds = new Set(((await io.snapshot({ chain, volumeName }).catch(() => null))?.datasets ?? []).map((dataset) => dataset.id));
      try {
        const run = async (v: "public" | "private") => {
          // First write for a new account: authorize the session key now (lazy, not at Connect).
          if (!(await io.snapshot({ chain, volumeName })).sessionReady) await io.authorize(chain, false, report);
          await app.ensureSession();
          try {
            await withWalletIntent(INTENTS.createDataset, () => io.createDataset({ chain, volumeName, visibility: v }));
          } catch (error) {
            if (!isSessionPermissionError(error)) throw error;
            await app.waitForRenewal();
            await withWalletIntent(INTENTS.createDataset, () => io.createDataset({ chain, volumeName, visibility: v }));
          }
        };
        try {
          await run(visibility);
        } catch (error) {
          if (visibility !== "private" || !isNoPrfError(error)) throw error;
          await run("public");
          app.privateFallbackNotice = PRIVATE_FALLBACK_NOTICE;
        }
        app.finishOp(op);
        // Creating a dataset used to leave the previous volume attached while the menu
        // highlighted the new one, so the next upload landed in the old dataset.
        const created = await io.snapshot({ chain, volumeName });
        app.showPanel(created);
        if (canEnter(created) && created.selectedDatasetId && created.selectedDatasetId !== app.openDatasetId) {
          app.resetForDataset();
          await openDrive(app, io, { chain, volumeName, encrypt });
        }
        return;
      } catch (error) {
        console.error("ProvenStorage dataset", error);
        // The sponsor may already have created the dataset when the client lost the response.
        const recovered = await retryTransient(() => io.snapshot({ chain, volumeName })).catch(() => null);
        const adoptedId = recovered ? newDatasetId(beforeIds, recovered.datasets) : undefined;
        if (recovered && adoptedId) {
          io.selectDataset(adoptedId, chain);
          const created = await io.snapshot({ chain, volumeName });
          app.finishOp(op);
          app.showPanel(created);
          if (canEnter(created) && created.selectedDatasetId && created.selectedDatasetId !== app.openDatasetId) {
            app.resetForDataset();
            await openDrive(app, io, { chain, volumeName, encrypt });
          }
          return;
        }
        const message = isSessionPermissionError(error)
          ? "Session expired — Renew (1 signature)"
          : friendlyError(error) || "Dataset was not created.";
        app.failOp(op, message);
        if (recovered) app.showPanel(recovered, message);
        throw error;
      }
    }
    else if (action === "terminate-dataset") {
      const id = (await io.snapshot({ chain, volumeName })).selectedDatasetId;
      if (!id || !/^\d+$/.test(id) || !io.terminateDataset) return;
      const ok = typeof globalThis.confirm !== "function" || globalThis.confirm(`Delete dataset #${id}? The provider stops storing it and its files can no longer be read. This can't be undone.`);
      if (!ok) return;
      const op = app.beginOp({ kind: "dataset", label: `Delete dataset #${id}`, stage: "pending" });
      try {
        await app.ensureSession();
        await io.terminateDataset(chain, id);
        app.finishOp(op);
      } catch (error) {
        app.failOp(op, error instanceof Error ? error.message : "Dataset was not deleted.");
        throw error;
      }
      const picked = await io.snapshot({ chain, volumeName });
      if (canEnter(picked)) await openDrive(app, io, { chain, volumeName, encrypt });
      else app.showPanel(picked);
      return;
    }
    else if (action === "select-dataset" && value) {
      io.selectDataset(value, chain);
      const picked = await io.snapshot({ chain, volumeName });
      if (canEnter(picked)) await openDrive(app, io, { chain, volumeName, encrypt });
      else app.showPanel(picked);
      return;
    } else if (action === "open-drive") {
      await openDrive(app, io, { chain, volumeName, encrypt });
      return;
    }
    const panel = await io.snapshot({ chain, volumeName });
    if (app.volume && !app.readOnly) {
      app.showPanel(panel);
      return;
    }
    if (canEnter(panel) && action !== "select-dataset") await openDrive(app, io, { chain, volumeName, encrypt });
    else app.showPanel(panel);
  };
  if (io.exportController && isSponsored()) app.onExportController = async (input) => {
    if (!io.exportController) throw new Error("Export LimitedController is not available for this wallet.");
    const chain = app.chain;
    const op = app.beginOp({ kind: "session", label: "Export LimitedController: authorize controller key", stage: "signing" });
    try {
      const bundle = await io.exportController(chain, { volumeName: app.volumeName, ...input }, (text, hash) => {
        patchOp(op, { stage: "confirming", detail: text, ...(hash ? { txHash: hash } : {}) });
      });
      app.finishOp(op);
      return bundle;
    } catch (error) {
      app.failOp(op, friendlyError(error) || (error instanceof Error ? error.message : "The controller key was not authorized."));
      throw error;
    }
  };
  app.onDisconnect = () => {
    io.disconnect();
    app.detachToConnect();
  };
  app.onEnsureSession = () => io.sessionGate(app.chain);
  app.onNeedSession = async () => {
    const chain = app.chain;
    const volumeName = app.volumeName;
    const encrypt = app.encryptPref;
    try {
      const panel = await io.snapshot({ chain, volumeName });
      if (!panel.paymentsReady) {
        app.showPanel(panel);
        throw new Error("Enable storage payment first (wallet menu).");
      }
      if (!panel.sessionReady) await io.authorize(chain, false, (step) => app.noteChain(step));
      const ready = await io.snapshot({ chain, volumeName });
      if (!canEnter(ready)) {
        app.showPanel(ready);
        throw new Error("Wallet setup is not finished.");
      }
      await openDrive(app, io, { chain, volumeName, encrypt });
    } catch (error) {
      console.error("ProvenStorage session setup", error);
      app.sessionSetupFailed(error instanceof Error ? error.message : "The session key was not authorized.");
    }
  };
  app.onRenewSession = async () => {
    await io.authorize(app.chain, true, (step) => app.noteChain(step));
    if (app.volume) {
      const session = await io.reopen({ chain: app.chain, volumeName: app.volumeName, encrypt: app.encrypted });
      if (session) app.replaceVolume(session.volume, session.cas);
    }
    app.showPanel(await io.snapshot({ chain: app.chain, volumeName: app.volumeName }));
  };
}

/** "Disconnect session and refund": sweep the key's leftover gas back to the wallet, forget the key. */
async function refundSession(app: DriveApp, io: OnboardingIO): Promise<void> {
  if (!io.refundSession) throw new Error("Refund is not available for this wallet.");
  const { refunded } = await io.refundSession(app.chain, (step) => app.noteChain(step));
  const amount = Number(refunded) / 1e18;
  const unit = app.chain === "mainnet" ? "FIL" : "tFIL";
  app.demoteToReadOnly();
  app.showPanel(await io.snapshot({ chain: app.chain, volumeName: app.volumeName }));
  app.notice(refunded > 0n
    ? `Session disconnected. ${amount.toFixed(4)} ${unit} refunded to your wallet.`
    : "Session disconnected. Nothing left to refund.");
}

/**
 * Folders are public: show the preferred dataset's drive read-only with no signature,
 * while payment approval and session authorization finish behind it.
 */
export async function peekDrive(app: DriveApp, io: OnboardingIO, encrypt = app.encryptPref): Promise<boolean> {
  if (!io.peek || app.volume || encrypt) return false;
  try {
    const session = await io.peek({ chain: app.chain, volumeName: app.volumeName });
    if (!session || app.volume) return false;
    app.attachReadOnly({
      volume: session.volume,
      owner: session.owner,
      chain: session.chain,
      encrypted: false,
      volumeName: session.volumeName,
      cas: session.cas,
      felarumiUrl: app.felarumiUrl,
      felanumioUrl: app.felanumioUrl,
      feladeckUrl: app.feladeckUrl,
      provenboardUrl: app.provenboardUrl,
      ...(app.panel ? { panel: app.panel } : {}),
    });
    return true;
  } catch (error) {
    console.warn("ProvenStorage public read", error);
    app.notePublicReadError(error instanceof Error ? error.message : String(error));
    return false;
  }
}

/** Reload path. No `eth_requestAccounts` and no signature when the session key is still valid. */
export async function resumeOnboarding(app: DriveApp, io: OnboardingIO): Promise<boolean> {
  const chain = app.chain;
  // Restore the passkey/wallet first. Starting peek beforehand used the dummy 0x000… passkey
  // address, hung on "Finding your folders…", and blocked the writable open (r5n reload).
  const found = await io.silent(chain);
  if (!found) return false;
  const panel = await io.snapshot({ chain, volumeName: app.volumeName });
  const selected = panel.datasets.find((dataset) => dataset.id === panel.selectedDatasetId);
  if (shouldPeekOnResume({ encrypt: app.encryptPref, canEnter: canEnter(panel), selectedVisibility: selected?.visibility })) {
    await peekDrive(app, io);
  }
  if (!panel.sessionReady && !(isSponsored() && canEnter(panel))) {
    // Always paint the latest setup state (credits, authorize). After a Stripe return, a racing
    // connect snapshot can have already shown "Buy storage credits" before the payment landed.
    // Sponsored + payments + dataset: open the drive immediately; the session key lands in the background.
    app.showPanel(panel);
    return false;
  }
  if (!canEnter(panel)) {
    app.showPanel(panel);
    return true;
  }
  await openDrive(app, io, { chain, volumeName: app.volumeName, encrypt: app.encryptPref });
  return true;
}

async function continueOnboarding(
  app: DriveApp,
  io: OnboardingIO,
  input: { chain: ChainChoice; volumeName: string; encrypt: boolean },
  autoAuthorize: boolean,
): Promise<void> {
  let panel = await io.snapshot(input);
  // Storage payment comes first: show "Enable storage payment" before any upload can fail on it.
  if (!panel.paymentsReady) {
    app.showPanel(panel);
    return;
  }
  if (autoAuthorize && !panel.sessionReady && panel.selectedDatasetId) {
    // Show the wallet & setup state while the session-key transaction is pending (it can take minutes);
    // otherwise the menu has no setup section and the runway says "Connect a wallet" while connected.
    app.showPanel(panel);
    if (isSponsored()) {
      // Don't hold the drive open on SKR login / assign inclusion. authorize continues in the background;
      // enter waits (bounded) only for this browser's key to be stored, then the menu refreshes.
      const authorizing = io.authorize(input.chain, false, (step) => app.noteChain(step));
      app.showPanel({ ...panel, sessionPending: true });
      void authorizing.then(
        async () => app.showPanel(await io.snapshot(input)),
        async (error) => {
          console.error("ProvenStorage authorize", error);
          const message = error instanceof Error ? error.message : "The session key was not authorized.";
          app.showPanel(await io.snapshot(input).catch(() => panel), message);
        },
      ).catch(() => undefined);
    } else {
      try {
        await io.authorize(input.chain, false, (step) => app.noteChain(step));
        panel = await io.snapshot(input);
      } catch (error) {
        console.error("ProvenStorage authorize", error);
        app.showPanel(panel, error instanceof Error ? error.message : "The session key was not authorized.");
        return;
      }
    }
  }
  if (canEnter(panel)) await openDrive(app, io, input);
  else app.showPanel(await io.snapshot(input));
}

async function openDrive(
  app: DriveApp,
  io: OnboardingIO,
  input: { chain: ChainChoice; volumeName: string; encrypt: boolean },
): Promise<void> {
  const openGeneration = app.openGeneration;
  if (!app.panel) {
    try {
      app.showPanel(await io.snapshot(input));
    } catch {
      // The connect screen still hosts the renew banner if the snapshot cannot be read.
    }
  }
  let session: Session;
  try {
    // Opening and reading must not wait for a live save session or a reconnect
    // signature (r5p). If this browser still has a usable local session key,
    // enter proceeds. If the session is truly required and missing, prompt the
    // one reconnect signature instead of spinning on "Finding your folders…".
    session = await io.enter(input);
  } catch (error) {
    if (isSessionPermissionError(error)) {
      app.promptExpiredSession();
    } else {
      app.notePublicReadError(error instanceof Error ? error.message : String(error));
    }
    throw error;
  }
  if (app.openGeneration !== openGeneration) return;
  storeVolumeName(session.volumeName);
  storeEncrypt(session.chain, session.owner, session.volumeName, session.encrypted);
  const panel = await io.snapshot(input);
  app.attach({ ...sessionToOptions(app, session, panel), datasetId: session.datasetId ?? panel.selectedDatasetId, openGeneration });
}

function sessionToOptions(app: DriveApp, session: Session, panel: WalletPanel) {
  return {
    volume: session.volume,
    owner: session.owner,
    chain: session.chain,
    encrypted: session.encrypted,
    volumeName: session.volumeName,
    cas: session.cas,
    removalAdapters: session.removalAdapters,
    felarumiUrl: app.felarumiUrl,
    felanumioUrl: app.felanumioUrl,
    feladeckUrl: app.feladeckUrl,
    provenboardUrl: app.provenboardUrl,
    encryptPref: session.encrypted,
    panel,
    onConnect: app.onConnect,
    onSetupAction: app.onSetupAction,
    onDisconnect: app.onDisconnect,
  };
}

/** Create-dataset defaults to private; public only when the user picked it. */
export function datasetVisibilityFor(action: string, value?: string): "public" | "private" {
  if (action === "create-private-dataset") return "private";
  return value === "public" ? "public" : "private";
}
