#!/usr/bin/env bash
# Local build for the user-story suite: ProvenStorage (mock chain, VITE_E2E=1) + staged ProvenPen/ProvenGrid, served by vite preview.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
port="${STORIES_PORT:-4183}"
# Pages pin: snadrus/collab-edit p2p head with ProvenBoard Phases 1–6.
COLLAB_REF="${COLLAB_REF:-7bc9fb7f9f49207ef50885ba9e2d407caecfed35}"
collab="${COLLAB_DIR:-$root/../collab-edit}"
if [ "${SKIP_BUILD:-0}" != "1" ]; then
  (cd "$collab" && BUILD_ONLY=1 node --disable-warning=ExperimentalWarning --experimental-strip-types p2p/serve.ts >/dev/null)
  (cd "$root/apps/provenstorage" && VITE_E2E=1 pnpm exec vite build >/dev/null)
  node "$root/scripts/stage-editors.mjs" "$collab/p2p/dist" >/dev/null
fi
cd "$root/apps/provenstorage" && exec pnpm exec vite preview --host 127.0.0.1 --port "$port" --strictPort
