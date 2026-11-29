/** Legacy Calibration share/wallet links on the production host move to cal.scionbase.ai. */
export const PROD_APP_HOST = "fifolders.scionbase.ai";
export const CAL_APP_HOST = "cal.scionbase.ai";
export const CAL_SPONSOR_HOST = "fast-cal.scionbase.ai";
export const PROD_SPONSOR_HOST = "fast.scionbase.ai";

export function calibrationRedirectUrl(href: string): string | null {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (url.hostname !== PROD_APP_HOST) return null;
  const path = url.pathname;
  const isShare = /(?:^|\/)share(?:\/|\/index\.html)?$/.test(path);
  const isWallet = /(?:^|\/)wallet(?:\/|\/index\.html)?$/.test(path);
  if (!isShare && !isWallet) return null;
  const chain = url.searchParams.get("chain");
  if (chain === "mainnet") return null;
  if (chain && chain !== "calibration") return null;
  url.hostname = CAL_APP_HOST;
  return url.href;
}
