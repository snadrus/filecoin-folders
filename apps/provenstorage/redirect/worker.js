// Former mainnet hosts (fifolders, trefolder, trefolders) -> provenstorage.scionbase.ai, the current mainnet host.
// proofsilo.scionbase.ai is not routed here: it stays a Pages custom domain.
// One permanent redirect straight to the current host (no chains), keeping path, query and (client-side) fragment.
// Deployed as zone routes, so it runs before the Pages custom domain. Passkeys created with RP ID scionbase.ai work on
// the new host; a passkey bound to an exact old hostname (no rp.id) does not, and that user enrolls again.
const TARGET = "provenstorage.scionbase.ai";
export default {
  fetch(request) {
    const url = new URL(request.url);
    url.hostname = TARGET;
    url.protocol = "https:";
    url.port = "";
    return new Response(null, {
      status: 301,
      headers: { location: url.href, "cache-control": "public, max-age=3600" },
    });
  },
};
