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

## Editors

collab-edit `683c1cc` (PR #54 on `p2p`, the Pages pin; name-room for generated guest names, includes #52 /provenpen paths and #51 phone More tools) accepts
`/provenpen` and `/provengrid` and still accepts `/trepen` and `/tregrid`. It no longer handles `/proofpen` or
`/proofgrid`. Imports use `provenperson` and `@provenstorage/sponsored-client`.

The editors are **served at `/provenpen/` and `/provengrid/`**. `/proofpen/`, `/proofgrid/`, `/trepen/`, `/tregrid/`,
`/fipen/`, `/figrid/`, `/felarumi/` and `/felanumio/` (and deep links via `404.html`) 301 there in one hop
(Pages `_redirects`; collab-edit itself no longer recognizes the Proof* prefixes).
`DEFAULT_FELARUMI` / `DEFAULT_FELANUMIO` and private share links are `./provenpen/` and `./provengrid/`.
`pages.yml` installs only the Proven package names.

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
