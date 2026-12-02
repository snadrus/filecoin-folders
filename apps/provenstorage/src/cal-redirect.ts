/** Share/wallet links belong on the host for their chain: provenstorage = mainnet, cal.scionbase.ai = Calibration. */
export const PROD_APP_HOST = "provenstorage.scionbase.ai";
/** Oldest former mainnet host; Cloudflare 301s it to {@link PROD_APP_HOST}, but old pages/links are still treated as mainnet. */
export const LEGACY_PROD_APP_HOST = "fifolders.scionbase.ai";
/** Every former mainnet host (each 301s to {@link PROD_APP_HOST}). */
export const LEGACY_PROD_APP_HOSTS = ["proofsilo.scionbase.ai", "trefolder.scionbase.ai", "trefolders.scionbase.ai", LEGACY_PROD_APP_HOST] as const;
export const CAL_APP_HOST = "cal.scionbase.ai";
export const CAL_SPONSOR_HOST = "fast-cal.scionbase.ai";
export const PROD_SPONSOR_HOST = "fast.scionbase.ai";

export type ShareChain = "calibration" | "mainnet";

/** `chain=mainnet` is mainnet; missing or `chain=calibration` is Calibration; anything else is invalid. */
export function chainParamOf(url: URL): ShareChain | null {
  const chain = url.searchParams.get("chain");
  if (chain === "mainnet") return "mainnet";
  if (!chain || chain === "calibration") return "calibration";
  return null;
}

export function isShareOrWalletPath(path: string): boolean {
  return /(?:^|\/)share(?:\/|\/index\.html)?$/.test(path) || /(?:^|\/)wallet(?:\/|\/index\.html)?$/.test(path);
}

export function hostForChain(chain: ShareChain): string {
  return chain === "mainnet" ? PROD_APP_HOST : CAL_APP_HOST;
}

/**
 * If this share/wallet URL is on the wrong production host for its `chain` param, the URL to replace it with.
 * Legacy Calibration links on the mainnet host (provenstorage, or the old trefolder/fifolders; missing or chain=calibration) go to
 * cal.scionbase.ai. Mainnet links on cal.scionbase.ai go to provenstorage.scionbase.ai.
 */
export function shareOrWalletRedirectUrl(href: string): string | null {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (!isShareOrWalletPath(url.pathname)) return null;
  const chain = chainParamOf(url);
  if (!chain) return null;
  const host = url.hostname.toLowerCase();
  if ((host === PROD_APP_HOST || (LEGACY_PROD_APP_HOSTS as readonly string[]).includes(host)) && chain === "calibration") {
    url.hostname = CAL_APP_HOST;
    return url.href;
  }
  if (host === CAL_APP_HOST && chain === "mainnet") {
    url.hostname = PROD_APP_HOST;
    return url.href;
  }
  return null;
}

/** @deprecated Use {@link shareOrWalletRedirectUrl}. */
export function calibrationRedirectUrl(href: string): string | null {
  return shareOrWalletRedirectUrl(href);
}
