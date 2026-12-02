/** /provenconnect/: the trusted libProven connector popup. See docs/LIBPROVEN.md and snadrus/libproven docs/DESIGN.md. */
import "../stale-chunks.js";
import "@fontsource/roboto/400.css";
import "@fontsource/roboto/500.css";
import "./provenconnect.css";
import { ProvenConnector, type ConnectorUI } from "./connector.js";
import { grantStore } from "./grants.js";
import type { Grant, ScopeRequest } from "./protocol.js";

const root = document.getElementById("connect-app")!;
const grants = grantStore();
const activity: string[] = [];

const esc = (text: string) => text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const short = (address: string) => `${address.slice(0, 6)}…${address.slice(-4)}`;

function frame(body: string): void {
  root.innerHTML = `<div class="pc"><p class="brand"><strong>ProvenStorage</strong> · ${esc(location.host)}</p>${body}</div>`;
}

function scopeList(scope: Pick<ScopeRequest, "folder" | "access" | "profile" | "orgs" | "sign">): string {
  const folder = scope.folder === "/" ? `<strong>your whole drive</strong>` : `the folder <code>${esc(scope.folder)}</code>`;
  return `<ul>
    <li data-testid="pc-scope-folder">${scope.access === "readwrite" ? "Read and save files in" : "Read files in"} ${folder} (nothing outside it)</li>
    ${scope.profile ? `<li data-testid="pc-scope-profile">See your profile name and picture</li>` : ""}
    ${scope.orgs ? `<li data-testid="pc-scope-orgs">See your organizations and their members' names</li>` : ""}
    ${scope.sign ? `<li data-testid="pc-scope-sign">Ask you to sign messages. You will see and approve each one. Payments, transfers and approvals are always refused.</li>` : ""}
  </ul>`;
}

function waitClick(ids: string[]): Promise<string> {
  return new Promise((resolve) => {
    for (const id of ids) document.querySelector<HTMLElement>(`[data-testid="${id}"]`)?.addEventListener("click", () => resolve(id), { once: true });
  });
}

let connectedView: () => void = () => undefined;

const ui: ConnectorUI = {
  async needSignIn({ origin, appName }) {
    frame(`<section class="card" data-testid="pc-signin">
      <h1>Sign in to ProvenStorage first</h1>
      <p><span class="origin">${esc(origin)}</span> (${esc(appName)}) wants to use your ProvenStorage. This browser is not signed in yet.</p>
      <p class="note">Open ProvenStorage, sign in with your passkey, then come back and choose “I've signed in”.</p>
      <div class="row"><button data-testid="pc-signin-cancel">Cancel</button><a href="../" target="_blank" rel="noopener"><button data-testid="pc-signin-open">Open ProvenStorage</button></a><button class="primary" data-testid="pc-signin-retry">I've signed in</button></div>
    </section>`);
    const choice = await waitClick(["pc-signin-cancel", "pc-signin-retry"]);
    if (choice === "pc-signin-cancel") throw new Error("cancelled");
    frame(`<section class="card" data-testid="pc-checking"><p>Checking your sign-in…</p></section>`);
  },
  async consent({ origin, appName, request, account }) {
    frame(`<section class="card" data-testid="pc-consent">
      <h1>Allow this site?</h1>
      <p><span class="origin" data-testid="pc-origin">${esc(origin)}</span> <span class="note">calls itself “${esc(appName)}”</span></p>
      <p>It asks to:</p>${scopeList(request)}
      ${request.access === "readwrite" ? `<label><input type="checkbox" data-testid="pc-readonly" /> Only let it read</label>` : ""}
      <p class="note">Signed in as ${esc(short(account))}. It never gets your keys, and you can remove its access here at any time.</p>
      <div class="row"><button data-testid="pc-deny">Deny</button><button class="primary" data-testid="pc-allow">Allow</button></div>
    </section>`);
    const choice = await waitClick(["pc-deny", "pc-allow"]);
    if (choice !== "pc-allow") return null;
    const readOnly = document.querySelector<HTMLInputElement>('[data-testid="pc-readonly"]')?.checked ?? false;
    return { folder: request.folder, access: readOnly ? "read" : request.access, profile: Boolean(request.profile), orgs: Boolean(request.orgs), sign: Boolean(request.sign) };
  },
  async confirmSign({ origin, kind, text, verdict }) {
    frame(`<section class="card" data-testid="pc-sign">
      <h1>Signature request</h1>
      <p><span class="origin">${esc(origin)}</span> asks you to sign this ${kind === "message" ? "message" : "structured data"} with your passkey:</p>
      <pre data-testid="pc-sign-text">${esc(text)}</pre>
      ${verdict.level === "warn" ? `<p class="warn" data-testid="pc-sign-warning">${esc(verdict.reasons.join(" "))}</p>` : ""}
      <p class="note">This signature only proves you approved this text for this site. It cannot move funds.</p>
      <div class="row"><button data-testid="pc-sign-reject">Reject</button><button class="primary" data-testid="pc-sign-approve">Sign</button></div>
    </section>`);
    const choice = await waitClick(["pc-sign-reject", "pc-sign-approve"]);
    connectedView();
    return choice === "pc-sign-approve";
  },
  blockedSign({ origin, text, reasons }) {
    frame(`<section class="card" data-testid="pc-blocked">
      <h1>Request refused</h1>
      <p><span class="origin">${esc(origin)}</span> asked for a signature that could authorize a payment, transfer or approval, so ProvenStorage refused it:</p>
      <ul>${reasons.map((reason) => `<li>${esc(reason)}</li>`).join("")}</ul>
      <pre>${esc(text.slice(0, 4000))}</pre>
      <div class="row"><button class="primary" data-testid="pc-blocked-ok">OK</button></div>
    </section>`);
    void waitClick(["pc-blocked-ok"]).then(() => connectedView());
  },
  connected(grant, account) {
    connectedView = () => {
      frame(`<section class="card" data-testid="pc-connected">
        <h1>Connected</h1>
        <p><span class="origin">${esc(grant.origin)}</span> can now:</p>${scopeList(grant)}
        <p class="note">Signed in as ${esc(short(account))}. Keep this window open while you use the site.</p>
        <div class="row"><button class="danger" data-testid="pc-revoke">Remove access</button><button data-testid="pc-close">Close</button></div>
      </section>
      <section class="card"><div class="activity" data-testid="pc-activity">${activity.slice(-20).map((line) => `<div>${esc(line)}</div>`).join("") || "No activity yet."}</div></section>`);
      document.querySelector('[data-testid="pc-revoke"]')?.addEventListener("click", () => {
        grants.revoke(grant.origin);
        connector?.close("You removed this site's access.", "revoked");
      });
      document.querySelector('[data-testid="pc-close"]')?.addEventListener("click", () => {
        connector?.close("Closed.");
        window.close();
      });
    };
    connectedView();
  },
  activity(text) {
    activity.push(`${new Date().toLocaleTimeString()} ${text}`);
    const box = document.querySelector('[data-testid="pc-activity"]');
    if (box) connectedView();
  },
  closed(reason) {
    frame(`<section class="card" data-testid="pc-closed"><h1>Disconnected</h1><p>${esc(reason)}</p><p class="note">You can close this window.</p></section>`);
  },
};

function manage(): void {
  const list = grants.list();
  frame(`<section class="card" data-testid="pc-grants">
    <h1>Connected sites</h1>
    ${list.length ? "" : `<p class="note" data-testid="pc-grants-empty">No sites have access to your ProvenStorage.</p>`}
    ${list.map((grant: Grant, index) => `<div class="card"><p><span class="origin">${esc(grant.origin)}</span> <span class="note">“${esc(grant.appName)}”, since ${esc(new Date(grant.grantedAt).toLocaleDateString())}</span></p>${scopeList(grant)}<div class="row"><button class="danger" data-testid="pc-revoke-${index}" data-origin="${esc(grant.origin)}">Remove access</button></div></div>`).join("")}
  </section>`);
  for (const button of root.querySelectorAll<HTMLButtonElement>("[data-origin]")) {
    button.addEventListener("click", () => {
      grants.revoke(button.dataset.origin!);
      manage();
    });
  }
}

let connector: ProvenConnector | null = null;
const opener = window.opener as Window | null;
if (!opener || opener === window) {
  manage();
} else {
  frame(`<section class="card" data-testid="pc-waiting"><p>Connecting…</p></section>`);
  const { createLiveBackend } = await import("./backend.js");
  connector = new ProvenConnector(opener, { origin: location.origin }, createLiveBackend(), ui, grants);
  window.addEventListener("message", (event) => void connector!.onMessage(event));
  connector.announce();
  const again = setInterval(() => connector!.announce(), 1000);
  setTimeout(() => clearInterval(again), 60_000);
  window.addEventListener("message", () => connector?.peerOrigin && clearInterval(again));
  // Tell the site when the user closes this window.
  window.addEventListener("pagehide", () => connector?.close("Window closed."));
}
