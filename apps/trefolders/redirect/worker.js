// fifolders.scionbase.ai -> trefolder.scionbase.ai (mainnet TreFolders moved 2026-11-30).
// Permanent redirect keeping path, query and (client-side) fragment. Deployed as a zone route, so it runs before the
// Pages custom domain. Passkeys use RP ID scionbase.ai, so they work on the new host unchanged.
const TARGET = "trefolder.scionbase.ai";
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
