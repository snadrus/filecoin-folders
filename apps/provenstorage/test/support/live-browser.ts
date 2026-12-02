/**
 * Network settings for live Chromium on this box (#114 / r5s).
 * Playwright does not inherit the box-chrome egress proxy. Without it,
 * hosts resolve to 198.18.x.x (or to ~NOTFOUND once host-resolver-rules
 * are set) and Checkout or a guest /share/ navigation fails.
 *
 * Launch args apply to the whole browser; proxy and serviceWorkers must
 * also be set on every context (newContext does not inherit them).
 */
import { existsSync, readFileSync } from "node:fs";
import { chromium, type Browser, type BrowserContext, type BrowserContextOptions, type LaunchOptions } from "@playwright/test";

const PROXY_BYPASS = "localhost,127.0.0.1,[::1]";

export function liveEgressServer(): string {
  const addr = (
    process.env.SAND_EGRESS_TUNNEL_PROXY_ADDR ||
    process.env.LIVE_E2E_PROXY ||
    (existsSync("/tmp/sand-egress-proxy") ? readFileSync("/tmp/sand-egress-proxy", "utf8").trim().split("\n")[0] : "")
  ).trim();
  if (!addr) return "";
  return addr.includes("://") ? addr : `http://${addr}`;
}

export function liveChromeArgs(): string[] {
  const args = ["--no-sandbox", "--disable-dev-shm-usage", "--disable-quic"];
  if (liveEgressServer()) {
    args.push("--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1, EXCLUDE ::1");
  }
  return args;
}

export function liveContextOptions(extra: BrowserContextOptions = {}): BrowserContextOptions {
  const egress = liveEgressServer();
  const { proxy: extraProxy, serviceWorkers: extraWorkers, viewport, ...rest } = extra;
  return {
    viewport: viewport ?? { width: 1280, height: 900 },
    ...rest,
    serviceWorkers: extraWorkers ?? "block",
    proxy: extraProxy ?? (egress ? { server: egress, bypass: PROXY_BYPASS } : undefined),
  };
}

export async function launchLiveBrowser(options: LaunchOptions = {}): Promise<Browser> {
  const { args: extraArgs, ...rest } = options;
  return chromium.launch({ ...rest, args: [...(extraArgs ?? []), ...liveChromeArgs()] });
}

export async function newLiveContext(browser: Browser, extra: BrowserContextOptions = {}): Promise<BrowserContext> {
  return browser.newContext(liveContextOptions(extra));
}

/** Calibration share links only. Never log the hash (it can hold the file key). */
export function assertCalibrationShareUrl(href: string, base = "https://cal.scionbase.ai"): URL {
  const url = new URL(href, base);
  if (url.hostname === "provenstorage.scionbase.ai") {
    throw new Error(`share link is the mainnet host (${url.origin}${url.pathname}); Calibration-only`);
  }
  if (url.hostname !== "cal.scionbase.ai") {
    throw new Error(`share link host is ${url.hostname}, expected cal.scionbase.ai`);
  }
  if (!url.pathname.startsWith("/share")) {
    throw new Error(`share link path is ${url.pathname}, expected /share`);
  }
  return url;
}
