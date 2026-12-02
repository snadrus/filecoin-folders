# Proof → Proven rename

ProofSilo → **ProvenStorage**, ProofPen → ProvenPen, ProofGrid → ProvenGrid, ProofPerson → ProvenPerson,
ProofClub → ProvenClub (UI only), ProofDeploy → ProvenDeploy. Earlier renames: [proof-rename.md](proof-rename.md),
[tre-rename.md](tre-rename.md). Everything those kept is still kept.

No compatibility links were added from the Proof* names (by request), and the Tre*/Proof* aliases for the club and
deploy pages were removed.

## Renamed

| Old | New |
|---|---|
| `apps/proofsilo` (package `proofsilo`) | `apps/provenstorage` (package `provenstorage`) |
| `packages/proofperson` | `packages/provenperson` |
| `@proofsilo/sponsored-client` | `@provenstorage/sponsored-client` |
| `/proofclub/`, `/proofdeploy/` | `/provenclub/`, `/provendeploy/` (no redirect from the Proof or Tre paths; `/ficlub/`, `/fideploy/` still redirect) |
| `VITE_PROOFCLUB_*`, `VITE_PROOFPEN_URL`, `VITE_PROOFGRID_URL` | `VITE_PROVENCLUB_*`, `VITE_PROVENPEN_URL`, `VITE_PROVENGRID_URL` (no fallback to Proof or Tre names; `VITE_FELARUMI_URL` / `VITE_FELANUMIO_URL` still read) |
| Visible names | ProvenStorage / ProvenPen / ProvenGrid / ProvenPerson / ProvenClub / ProvenDeploy |
| Mainnet host `proofsilo.scionbase.ai` | `provenstorage.scionbase.ai` |

## Editors (temporary)

collab-edit `2a82ec6` (the Pages pin) only knows the `/proofpen`, `/proofgrid` (and older) prefixes and imports
`proofperson` and `@proofsilo/sponsored-client`. Until it moves:

- The editors are served at `/proofpen/` and `/proofgrid/`. `/provenpen/` and `/provengrid/` are **302** to them
  (`_redirects`, plus redirect pages and `404.html` rules). `stage-editors.mjs` relabels the editor HTML to
  ProvenPen/ProvenGrid; the editor JS still says ProofPen/ProofGrid in places.
- `DEFAULT_FELARUMI` / `DEFAULT_FELANUMIO` and private share links point at `./proofpen/` and `./proofgrid/`.
- `pages.yml` installs this commit's `provenperson` and sponsored-client dist under both the Proven names and the
  names collab-edit imports.

### collab-edit change list (not pushed)

1. `p2p/src/host-base.ts`: add `"/provengrid"`, `"/provenpen"` to `prefixes` (keep the rest).
2. `apps/felanumio/src/client.ts:42`: add `base.endsWith("/provengrid")` to the book-link base check.
3. `p2p/src/boot.ts:288`: `location.pathname.includes("/provengrid")` → app `"ProvenGrid"`; default `"ProvenPen"`.
4. Imports: `proofperson/*` → `provenperson/*` (`src/client/chrome.ts`, `mentions.ts`, `layout.ts`,
   `src/shared/person.ts`, `tests/guest-name.test.ts`); `@proofsilo/sponsored-client` → `@provenstorage/sponsored-client`
   (`p2p/src/boot.ts`, `p2p/src/folder-save.ts`, comment in `p2p/serve.ts`).
5. `scripts/install-fil-folders.mjs`: sparse path `packages/provenperson`, install as `node_modules/provenperson`;
   `package.json` `fil-folders` pin → the filecoin-folders commit with this rename.
6. Labels: ProofPen/ProofGrid/ProofSilo → ProvenPen/ProvenGrid/ProvenStorage in `public/index.html`,
   `apps/felanumio/public/index.html`, `src/client/*`, `p2p/src/*` (tab title suffix, toasts),
   `createPasskey("ProofSilo")` → `createPasskey("ProvenStorage")` (`p2p/src/boot.ts:803`), README, docs.
7. Keep: `/TrePen`, `/TreGrid` folders, `.trepen`/`.tregrid`, `data-tregrid-*`, `treperson-pixel`, `fipen:*`
   storage keys, `trepen.svg`/`tregrid.svg`, rpId `scionbase.ai`.

After it lands here: pin `COLLAB_REF` to it, serve the editors at `/provenpen/` and `/provengrid/` in
`stage-editors.mjs`, flip `DEFAULT_FELARUMI`/`DEFAULT_FELANUMIO` and `private/share-link.ts`, point the old editor
paths at the new ones (one hop), and drop the old-name installs in `pages.yml`.

## Kept verbatim

All storage keys (`fifolders:*`, `fipen:*`, `fiperson:*`, `trefolders:private-owner:*`, `treperson:club-profiles:v1`),
IndexedDB `trefolders-pending-saves`, `TreClub/<id>/profiles` and `treclub` HKDF labels, the passkey PRF / owner-key
label `trefolders/private-owner/v1` (pinned by a test), FiClub EIP-712 domain, dataset source `fifolders`, piece
metadata, `/TrePen` `/FiPen` folders and extensions, `data-tregrid-*`, `treperson-pixel`, `PASSKEY_RP_ID=scionbase.ai`,
contracts and `.sol` names, Worker names (`fifolders-sponsor`, `fifolders-redirect`), Pages projects
`trefolders-mainnet` / `trefolders-calibration`.

## Hosts

| Host | Role |
|---|---|
| `provenstorage.scionbase.ai` | Mainnet (custom domain on Pages `trefolders-mainnet`) |
| `proofsilo.scionbase.ai` | Still a custom domain on the same project (same build); no redirect |
| `trefolder`, `trefolders`, `fifolders.scionbase.ai` | 301 directly to provenstorage (Worker `fifolders-redirect`) |
| `cal.scionbase.ai` | Calibration, unchanged |
| `fast`, `fast-cal.scionbase.ai` | Sponsor, unchanged; mainnet allowlist has provenstorage, proofsilo, trefolder, fifolders |

Slack: add `https://provenstorage.scionbase.ai/slack/callback/` to the Slack app's redirect URLs.
Browser storage is per origin, so returning users sign in again on provenstorage; passkeys (rpId `scionbase.ai`) work.
