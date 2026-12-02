/** /share/?cid=…&name=…&by=…: friendly guest page for a shared file. */
import "../stale-chunks.js";
import "@fontsource/roboto/400.css";
import "@fontsource/roboto/500.css";
import "../identity/identity.css";
import { avatarHtml, cachedIdentity } from "provenperson/view";
import { details } from "provenperson/people";
import { fileUrl, parseShare, shareChainMismatch, shareMismatchHref, shareMismatchHtml, sharePageHtml } from "./share-page.js";

const root = document.querySelector<HTMLElement>("#share-app")!;
const params = parseShare(location.search);
const mismatch = Boolean(params && shareChainMismatch(params.chain));
if (params && mismatch) {
  const dest = shareMismatchHref(location.href);
  if (dest) location.replace(dest);
}

function ownerInfo() {
  if (!params?.owner) return null;
  const d = details(params.owner.toLowerCase());
  return { name: d?.name ?? "", avatar: avatarHtml(cachedIdentity(params.owner.toLowerCase()), 40), hasIdentity: Boolean(d?.hasIdentity) };
}

function paint(): void {
  if (params && mismatch) {
    root.innerHTML = `<div class="wrap"><header><h1>Shared file</h1></header>${shareMismatchHtml(params.chain, shareMismatchHref(location.href))}</div>`;
    document.title = "Wrong network · ProvenStorage";
    return;
  }
  root.innerHTML = `<div class="wrap"><header><h1>Shared file</h1></header>${sharePageHtml(params, ownerInfo())}</div>`;
  if (params) document.title = `${params.name} · ProvenStorage`;
  root.querySelector<HTMLButtonElement>("[data-testid=share-download]")?.addEventListener("click", () => void download());
}

async function download(): Promise<void> {
  if (!params || mismatch) return;
  const status = root.querySelector<HTMLElement>("[data-testid=share-status]");
  if (status) status.textContent = "Downloading…";
  try {
    const res = await fetch(fileUrl(params));
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const blob = await res.blob();
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = params.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
    if (status) status.textContent = `Downloaded ${params.name}.`;
  } catch {
    // Gateway blocked the fetch (CORS/offline): fall back to the gateway's own download with the real name.
    const url = new URL(fileUrl(params));
    if (!params.direct) url.searchParams.set("download", "true");
    location.href = url.href;
    if (status) status.textContent = "Opening the download…";
  }
}

if (mismatch) {
  paint();
} else if (/(^|[#&])v=p[fg]1(&|$)/.test(location.hash)) {
  // Private link: everything needed is in the fragment.
  void import("../private/share-page.js").then(({ mountPrivateShare }) => mountPrivateShare(root));
} else paint();
if (!mismatch && params?.owner && import.meta.env.VITE_E2E !== "1") {
  void import("../person.js")
    .then(({ resolvePerson }) => resolvePerson(params.owner, params.chain))
    .then(() => paint())
    .catch(() => undefined);
}
