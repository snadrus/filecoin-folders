/** Redirect legacy Calibration share/wallet URLs from fifolders.scionbase.ai to cal.scionbase.ai. */
(function (root) {
  function calibrationRedirectUrl(href) {
    var u;
    try {
      u = new URL(href);
    } catch (e) {
      return null;
    }
    if (u.hostname !== "fifolders.scionbase.ai") return null;
    var path = u.pathname;
    var isShare = /(?:^|\/)share(?:\/|\/index\.html)?$/.test(path);
    var isWallet = /(?:^|\/)wallet(?:\/|\/index\.html)?$/.test(path);
    if (!isShare && !isWallet) return null;
    var chain = u.searchParams.get("chain");
    if (chain === "mainnet") return null;
    if (chain && chain !== "calibration") return null;
    u.hostname = "cal.scionbase.ai";
    return u.href;
  }
  if (typeof location !== "undefined" && location.href) {
    var next = calibrationRedirectUrl(location.href);
    if (next) location.replace(next);
  }
  if (root) root.calibrationRedirectUrl = calibrationRedirectUrl;
})(typeof globalThis !== "undefined" ? globalThis : this);
