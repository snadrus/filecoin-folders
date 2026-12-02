/** Share/wallet links: provenstorage.scionbase.ai (formerly proofsilo, trefolder, fifolders) is mainnet; cal.scionbase.ai is Calibration. */
(function (root) {
  function shareOrWalletRedirectUrl(href) {
    var u;
    try {
      u = new URL(href);
    } catch (e) {
      return null;
    }
    var path = u.pathname;
    var isShare = /(?:^|\/)share(?:\/|\/index\.html)?$/.test(path);
    var isWallet = /(?:^|\/)wallet(?:\/|\/index\.html)?$/.test(path);
    if (!isShare && !isWallet) return null;
    var chain = u.searchParams.get("chain");
    if (chain && chain !== "calibration" && chain !== "mainnet") return null;
    var network = chain === "mainnet" ? "mainnet" : "calibration";
    var host = u.hostname.toLowerCase();
    if ((host === "provenstorage.scionbase.ai" || host === "proofsilo.scionbase.ai" || host === "trefolder.scionbase.ai" || host === "trefolders.scionbase.ai" || host === "fifolders.scionbase.ai") && network === "calibration") {
      u.hostname = "cal.scionbase.ai";
      return u.href;
    }
    if (host === "cal.scionbase.ai" && network === "mainnet") {
      u.hostname = "provenstorage.scionbase.ai";
      return u.href;
    }
    return null;
  }
  function calibrationRedirectUrl(href) {
    return shareOrWalletRedirectUrl(href);
  }
  if (typeof location !== "undefined" && location.href) {
    var next = shareOrWalletRedirectUrl(location.href);
    if (next) location.replace(next);
  }
  if (root) {
    root.shareOrWalletRedirectUrl = shareOrWalletRedirectUrl;
    root.calibrationRedirectUrl = calibrationRedirectUrl;
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
