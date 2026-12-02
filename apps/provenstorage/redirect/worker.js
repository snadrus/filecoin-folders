// Former mainnet hosts (fifolders, trefolder, trefolders) -> provenstorage.scionbase.ai, the current mainnet host.
// proofsilo.scionbase.ai is not routed here: it stays a Pages custom domain.
// One permanent redirect straight to the current host (no chains), keeping path, query and (client-side) fragment.
// Deployed as zone routes, so it runs before the Pages custom domain. Passkeys created with RP ID scionbase.ai work on
// the new host; a passkey bound to an exact old hostname (no rp.id) does not, and that user enrolls again.
const TARGET = "provenstorage.scionbase.ai";
// Former editor prefixes map here too (same table as public/_redirects), so an old-host editor link is still one hop.
const EDITORS = { proofpen: "provenpen", trepen: "provenpen", fipen: "provenpen", felarumi: "provenpen", proofgrid: "provengrid", tregrid: "provengrid", figrid: "provengrid", felanumio: "provengrid" };
export default {
  fetch(request) {
    const url = new URL(request.url);
    url.hostname = TARGET;
    url.protocol = "https:";
    url.port = "";
    const m = /^\/([a-z]+)(\/.*)?$/.exec(url.pathname);
    if (m && EDITORS[m[1]]) url.pathname = `/${EDITORS[m[1]]}${m[2] || "/"}`;
    return new Response(null, {
      status: 301,
      headers: { location: url.href, "cache-control": "public, max-age=3600" },
    });
  },
};
