# Tre → Proof rename: what changed and what deliberately did not

The product prefix `Tre` became `Proof` (TreFolders → **ProofSilo**, TrePen → ProofPen, TreGrid → ProofGrid,
TrePerson → ProofPerson, TreClub → ProofClub, TreDeploy → ProofDeploy). This follows the earlier Fi → Tre rename
([tre-rename.md](tre-rename.md)); everything that rename kept is still kept.

## Renamed

| Old | New |
|---|---|
| `apps/trefolders` (package `trefolders`) | `apps/proofsilo` (package `proofsilo`) |
| `packages/treperson` (package `treperson`) | `packages/proofperson` (package `proofperson`) |
| `@trefolders/sponsored-client` | `@proofsilo/sponsored-client` |
| Pages `/treclub/`, `/tredeploy/` | `/proofclub/`, `/proofdeploy/` (old paths, and `/ficlub/`, `/fideploy/`, redirect, keeping query and hash) |
| `VITE_TRECLUB_*`, `VITE_TREPEN_URL`, `VITE_TREGRID_URL` | `VITE_PROOFCLUB_*`, `VITE_PROOFPEN_URL`, `VITE_PROOFGRID_URL` (old names still read as a fallback) |
| Visible names: titles, headings, toasts, Stripe line item, alert mail subjects, Slack app name, WalletConnect metadata, passkey `rp.name` | ProofSilo / ProofPen / ProofGrid / ProofPerson / ProofClub / ProofDeploy |
| Mainnet host `trefolder.scionbase.ai` | `proofsilo.scionbase.ai` (see Hosts) |

## ProofPen and ProofGrid URLs

The editors are built in `snadrus/collab-edit`, whose `p2p/src/host-base.ts` only knows the `/trepen`, `/tregrid`,
`/fipen`, `/figrid`, `/felarumi`, `/felanumio` prefixes, and `apps/felanumio/src/client.ts` builds book links from them.
So the editors are still **served at `/trepen/` and `/tregrid/`**; `/proofpen/` and `/proofgrid/` (and deep links via
`404.html`) redirect there. `scripts/stage-editors.mjs` relabels the staged HTML (titles, home links) only; editor
behavior is unchanged. Once collab-edit accepts the `/proofpen` and `/proofgrid` prefixes, swap the direction in
`stage-editors.mjs` and `DEFAULT_FELARUMI` / `DEFAULT_FELANUMIO` in `apps/proofsilo/src/session.ts`.

## Kept verbatim (live data, other tabs, signatures, deployed contracts)

- Everything listed in [tre-rename.md](tre-rename.md): `fifolders:*`, `fipen:*`, `fiperson:*` storage keys,
  `fifolders-ops` / `fiperson-slack` channels, IndexedDB `fiperson`, `?fifolders=1`, dataset metadata
  `source`/`app: "fifolders"`, `.fifolders`, EIP-712 domains `FiClub`, `FiPerson`, `FiFolders Sponsor`, FEE groups
  `FiPerson/identity` and `FiFolders/v…`, HKDF labels `fiperson/*`.
- Keys first written under the Tre names: `treperson:club-profiles:v1`, `trefolders:private-owner:<credentialId>`,
  IndexedDB `trefolders-pending-saves`, event `trefolders:save-rolled-back`, `treclub:mock:v1`.
- Club-shared profiles: Keysmith group `TreClub/<id>/profiles` and HKDF labels `treclub/profiles/group-key/v1`,
  `treclub/profiles/gkid/v1`.
- Files and folders: new saves still write `.trepen` / `.tregrid` into `/TrePen` and `/TreGrid`; identity pieces stay in
  `TrePerson`. Older `/FiPen`, `/FiGrid`, Felarumi/Felanumio files still list and open. Piece metadata is unchanged
  (`label`, `path`, `ipfsRootCID`).
- Passkey RP ID `scionbase.ai` (`PASSKEY_RP_ID`). Never `proofsilo.scionbase.ai`.
- Contracts: `TreClub.sol`, `TreClubVault.sol`, the deployed addresses, `deployments/*.json`, the `REMOVE_ADMIN_PURPOSE`
  string, and the contract names ProofDeploy shows (`TreClub`), because they match the compiled artifacts.
- CSS hooks `treperson-pixel`, `treperson-avatar`, `treperson-avatar-img`, `treperson-chip`, `treperson-card`,
  `treperson-name` (collab-edit styles `svg.treperson-pixel`), and editor asset names `trepen.svg` / `tregrid.svg`.
- Infra names: Cloudflare Pages projects `trefolders-mainnet` / `trefolders-calibration`, Workers `fifolders-sponsor`
  and `fifolders-redirect`, user agent `fifolders-sponsor/1`, drag type `application/x-fifolders-paths`.

## Hosts

| Host | Role |
|---|---|
| `proofsilo.scionbase.ai` | Mainnet ProofSilo (custom domain on Pages project `trefolders-mainnet`) |
| `trefolder.scionbase.ai`, `trefolders.scionbase.ai`, `fifolders.scionbase.ai` | 301 directly to `proofsilo.scionbase.ai`, path, query and hash kept (Worker `fifolders-redirect`) |
| `cal.scionbase.ai` | Calibration, unchanged |
| `fast.scionbase.ai`, `fast-cal.scionbase.ai` | Sponsor, unchanged; `SPONSOR_ALLOWED_ORIGINS_MAINNET` lists proofsilo, trefolder and fifolders |

Passkeys: the RP ID is `scionbase.ai`, so a passkey created with it works on proofsilo. A passkey created on an older
build without an `rp.id` is bound to its exact old hostname and does not move; that user enrolls again on proofsilo.
Browser storage is per origin, so a returning user signs in again on the new host.

## Build and CI

- `pages.yml` builds `apps/proofsilo` and installs this commit's `proofperson` and sponsored-client dist under both
  the new names and the old ones (`treperson`, `@trefolders/sponsored-client`) for the collab-edit build, because
  collab-edit still imports the old names. Remove the old-name copies after collab-edit moves.
