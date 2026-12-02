// Former mainnet hosts -> proofsilo.scionbase.ai (fifolders -> trefolder 2026-11-30; Tre -> ProofSilo 2026-12-01).
// One permanent redirect straight to the current host (no chains), keeping path, query and (client-side) fragment.
// Deployed as zone routes, so it runs before the Pages custom domain. Passkeys created with RP ID scionbase.ai work on
// the new host; a passkey bound to an exact old hostname (no rp.id) does not, and that user enrolls again.
const TARGET = "proofsilo.scionbase.ai";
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
