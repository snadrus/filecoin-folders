import "./stale-chunks.js";
import "@fontsource/roboto/400.css";
import "@fontsource/roboto/500.css";
import "material-symbols/outlined.css";
import { DriveApp, type DriveAppOptions } from "./drive-app.js";
import { readNetworkPreference } from "./network.js";
import { prepareOnboarding, resumeOnboarding } from "./onboarding-controller.js";
import { felBases, openMockSession, storedVolumeName, type Session } from "./session.js";
import { installDeckHost } from "./deck-host.js";
import { installPdfHost } from "./pdf-host.js";
import { installBoardHost } from "./board-host.js";
import { installSaveTrace } from "./save-trace.js";
import { isSponsored } from "./sponsored.js";
import { applyTheme } from "./theme.js";
import "./styles.css";
import "./preview/preview.css";

applyTheme();
installSaveTrace();

const root = document.querySelector<HTMLElement>("#app");
if (!root) throw new Error("missing #app");

const bases = felBases();

function optionsFrom(session: Session, previous: DriveApp): DriveAppOptions {
  return {
    volume: session.volume,
    owner: session.owner,
    chain: session.chain,
    encrypted: session.encrypted,
    volumeName: session.volumeName,
    cas: session.cas,
    removalAdapters: session.removalAdapters,
    felarumiUrl: previous.felarumiUrl,
    felanumioUrl: previous.felanumioUrl,
    feladeckUrl: previous.feladeckUrl,
    provenboardUrl: previous.provenboardUrl,
    encryptPref: session.encrypted,
    onConnect: previous.onConnect,
    onDisconnect: previous.onDisconnect,
  };
}

function bootMessage(error: unknown, fallback: string): string {
  console.error("ProvenStorage boot", error);
  return error instanceof Error && error.message ? error.message : fallback;
}

let app: DriveApp;
try {
  app = new DriveApp({
    volume: null,
    owner: "",
    chain: readNetworkPreference(),
    encrypted: false,
    volumeName: storedVolumeName(),
    cas: { takeMerged: () => false },
    felarumiUrl: bases.felarumi,
    felanumioUrl: bases.felanumio,
    feladeckUrl: bases.feladeck,
    provenboardUrl: bases.felaboard,
    encryptPref: false,
  });
} catch (error) {
  // A corrupt cached preference must never blank the page: drop ProvenStorage keys and start clean.
  console.error("ProvenStorage boot", error);
  for (const key of Object.keys(localStorage)) if (key.startsWith("fifolders:") && !key.includes("session")) localStorage.removeItem(key);
  app = new DriveApp({
    volume: null,
    owner: "",
    chain: "calibration",
    encrypted: false,
    volumeName: "default",
    cas: { takeMerged: () => false },
    felarumiUrl: bases.felarumi,
    felanumioUrl: bases.felanumio,
    feladeckUrl: bases.feladeck,
    provenboardUrl: bases.felaboard,
    encryptPref: false,
  });
}

// Mount first so the UI is always visible; resume runs behind it and may show the renew banner.
app.mount(root);
installDeckHost(app);
installPdfHost(app);
installBoardHost(app);
if (import.meta.env.VITE_E2E === "1") (window as unknown as { __ffapp?: DriveApp }).__ffapp = app;
// Background failures (wallet extensions, SDK polling) are reported, never fatal.
window.addEventListener("error", (event) => app.reportBackgroundError(event.error ?? event.message));
window.addEventListener("unhandledrejection", (event) => app.reportBackgroundError(event.reason));

async function boot(): Promise<void> {
  const onboard = new URLSearchParams(location.search).get("onboard") === "1";
  if (import.meta.env.VITE_E2E === "1" && !onboard) {
    const session = await openMockSession();
    app.attach(optionsFrom(session, app));
    return;
  }
  const io = onboard
    ? (await import("./mock-onboarding.js")).createMockOnboarding(new URLSearchParams(location.search))
    : (await import("./live-onboarding.js")).createLiveOnboarding();
  if (!onboard) {
    // First-time visitor (no saved passkey): warm Stripe.js and the sponsor connection while they read the landing card.
    const { hasSavedPasskey } = await import("./live-onboarding.js");
    if (isSponsored() && !hasSavedPasskey()) void import("./first-visit-warm.js").then((m) => m.warmFirstVisit(readNetworkPreference()));
  }
  await prepareOnboarding(app, io);
  io.onWalletChange?.((change) => app.walletSwitched(change, () => resumeOnboarding(app, io)));
  try {
    await resumeOnboarding(app, io);
  } catch (error) {
    app.showBootError(bootMessage(error, "Could not resume the wallet session."));
  }
}

void boot().catch((error) => app.showBootError(bootMessage(error, "ProvenStorage could not start.")));
