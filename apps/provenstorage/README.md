# ProvenStorage

A static file manager on [`fil-folders`](../../packages/fil-folders). It keeps a folder volume on Filecoin. Each save is one CAR piece (the manifest plus any new file bytes), and a Calibration `FolderRegistry` head points at that piece.

The build is plain Vite and TypeScript. `vite build` emits `dist/` with relative asset URLs, so any static host can serve it.

## Run

```bash
pnpm install
pnpm --filter fil-folders build
pnpm --filter provenstorage dev
```

Connect is one button. ProvenStorage discovers EIP-6963 wallets and falls back to `window.ethereum`, switches or adds Calibration (or mainnet when that network is selected), and reconnects on reload with `eth_accounts` when the site is already permitted.

A browser-local secp256k1 session key is authorized with `SessionKeyRegistry.loginAndFund` (origin `fifolders`, seven days, 0.05 FIL for gas). The permission set is Synapse's default upload permissions (`CreateDataSet`, `AddPieces`, `SchedulePieceRemovals`, `DeleteDataSet`) plus `keccak256("fil-folders.commit")`. The key is stored in `localStorage`. Before each session-key action the app reads on-chain `authorizationExpiry` for every permission. If any is missing or inside five minutes, a banner says “Session expired — Renew (1 signature)”, `loginAndFund` runs again on the same key (another 0.05 FIL, same address), and the queued action retries. Pending rows stay in `localStorage` (`fifolders:ops`) across that signature. With less than a day left the same banner is a prompt and the action continues. Refresh in the account menu extends that same key. While it is valid, dataset creation, uploads, and `FolderRegistry.commitFor` are signed locally. The authorize and deposit buttons show each phase: waiting for the signature, the transaction hash on Filfox, confirming, then authorized.

Storage payment is a separate row. If the USDFC deposit or the Warm Storage operator approval is missing, one button runs an ERC-2612 permit and `depositWithPermitAndApproveOperator` (5 USDFC).

### Wallet signatures

Connect approval (`eth_requestAccounts`) is a prompt, not a signature. Chain switch is not a signature when the wallet is already on the network.

| Visit | Signatures |
| --- | --- |
| First time, deposit and operator approval already set, encryption off | **1** (`loginAndFund`) |
| First time, payment not ready, encryption off | **3** (`loginAndFund` + permit + deposit) |
| First time, encryption on | **+1** `signTypedData`, then reused from `localStorage` |
| Returning, session key still valid | **0** |

The deployed Calibration registry `0x4893…9331` does not accept session keys. Until you deploy this build and set `VITE_FOLDER_REGISTRY` plus `VITE_REGISTRY_FROM_BLOCK`, the app falls back to the wallet for registry commits and says so. Session-key uploads still work against the live SessionKeyRegistry.

### Dataset and volume

A volume is the registry head for `(wallet, keccak256("fil-folders"), keccak256(volume name))`. A Synapse dataset is where the piece bytes live. One selected dataset serves every volume for that wallet. The choice is `fifolders:dataset:<chainId>:<address>` (last used, or the only dataset). With several datasets and no memory, Create new dataset is the primary action; the SDK picks the default provider. New datasets are tagged `{ app: "fifolders", volume: "<name>" }`. Switching the dataset in the account menu changes where new uploads go. Downloads use the piece CID. The chain record does not include byte size or a creation time; the list shows provider, piece count, and the creation date when this app stored one.

| | |
| --- | --- |
| Calibration chain id | 314159 |
| Registry | `0x4893FfF3611240fbB4Be68eFe4AA0Ec634279331` |
| Log scan start | block 4207373 |
| RPC | `https://api.calibration.node.glif.io/rpc/v1` |

Encryption is optional per volume. The choice is stored in the browser and applied the next time that volume is opened. Renames, moves, trash, and new folders stay in the browser until **Save N changes** in the top bar (Discard throws them away). A multi-file drop saves as one piece when **Auto-save uploads** is on (the default, in the account menu). Turning it off leaves uploads in that same unsaved list. The list is in `localStorage` and comes back after a refresh. Leaving the page with unsaved changes prompts first. Each Save is one activity row. ProvenPen and ProvenGrid keep their own save. Each of those is one piece holding the document bytes and the manifest entry for that file, including the first save that creates the file. A manifest-only piece is only a rename, move, trash, or new folder. If another writer lands first, non-overlapping paths merge and a toast says so. A real path conflict names the paths and leaves the previous snapshot in place.

Trash is the `/.trash` folder. Restore uses the original path remembered in localStorage.

`.pspen`, `.psgrid`, `.psdeck`, and `.psboard` files (and older `.trepen`, `.tregrid`, `.fipen` and `.figrid`) use their own icons and open in a new tab. `.pptx` files open in ProvenDeck, which converts them into `.psdeck`. Older `.felarumi` and `.felanumio` files still open the same way. The default URLs are `./provenpen/`, `./provengrid/`, `./provendeck/`, `./provensign/`, and `./provenboard/` on this same site. PDF preview offers **Annotate & sign**, which opens `/provensign/` with the file. `/proofpen/`, `/proofgrid/`, `/trepen/`, `/tregrid/`, `/fipen/`, `/figrid/`, `/felarumi/` and `/felanumio/` redirect there. The editor and ProvenStorage share `localStorage` and a `BroadcastChannel` named `fifolders-ops`. A developer can override those URLs from Advanced in the account menu, or with `VITE_PROVENPEN_URL` and `VITE_PROVENGRID_URL` (`VITE_FELARUMI_URL` and `VITE_FELANUMIO_URL` still work).

New → ProvenPen document opens a blank editor at `/TrePen/<name>.pspen` and leaves a Save pending row. New → ProvenGrid spreadsheet does the same under `/TreGrid`. New → ProvenDeck presentation opens `/provendeck/` and leaves a `.psdeck` under `/ProvenDeck`. New → ProvenBoard whiteboard opens `/provenboard/` and leaves a `.psboard` under `/ProvenBoard`. Folders already named `/FiPen`, `/FiGrid`, `/Felarumi` or `/Felanumio` stay in the list. Nothing is uploaded until the editor writes real content into the shared ops record. The row then shows Saving… and, once the piece is in the volume, Saved.

The empty templates the editors start from are:

```json
{ "v": 1, "type": "doc", "title": "Notes", "content": [{ "type": "paragraph", "text": "" }] }
```

```json
{ "v": 1, "type": "sheet", "title": "Budget", "sheets": [{ "name": "Sheet1", "cells": {} }] }
```

## Static host

```bash
pnpm --filter provenstorage build
```

Serve `apps/provenstorage/dist`. `base` is `./`. The site is built twice (`VITE_NETWORK=mainnet|calibration`) with no network toggle. Pushes to `main` publish the mainnet build to Cloudflare Pages at `provenstorage.scionbase.ai` (`proofsilo.scionbase.ai` is still a custom domain on the same project; `trefolder`, `trefolders` and `fifolders.scionbase.ai` 301 to provenstorage, paths and query kept) and the Calibration build to Cloudflare Pages at `cal.scionbase.ai` (public, noindex; `.github/workflows/pages.yml`). The workflow checks out `snadrus/collab-edit` at pin `7bc9fb7` (`COLLAB_REF` in `.github/workflows/pages.yml`; override with `workflow_dispatch` input `collab_ref` or `repository_dispatch` client payload `ref`), applies `scripts/collab-edit-p2p.patch` only if that ref lacks `p2p/src/host-base.ts`, and copies the static editors to `dist/provenpen/`, `dist/provengrid/`, `dist/provendeck/`, `dist/provensign/`, and `dist/provenboard/`. `dist/proofpen/`, `dist/proofgrid/`, `dist/trepen/`, `dist/tregrid/`, `dist/fipen/`, `dist/figrid/`, `dist/felarumi/` and `dist/felanumio/` redirect there in one hop. This token cannot push that patch to `collab-edit`; the Pages build applies it locally.

`apps/provenstorage/public/_headers` sets `Content-Security-Policy: frame-ancestors 'self'` and `X-Frame-Options: SAMEORIGIN` on Cloudflare Pages, plus `base-uri 'self'` and `object-src 'none'`. `/wallet/` detaches those framing headers so third-party dApps can still embed the limited wallet. Calibration is `cal.scionbase.ai` (`trefolders-calibration`). Mainnet is also published to Cloudflare Pages (`trefolders-mainnet`) so the same `_headers` apply at `provenstorage.scionbase.ai`; GitHub Pages cannot set HTTP headers. `fifolders.scionbase.ai/*`, `trefolder.scionbase.ai/*` and `trefolders.scionbase.ai/*` are Worker routes (`apps/provenstorage/redirect`, script `fifolders-redirect`) that 301 to the same path on provenstorage. Passkeys keep working across the move because the RP ID is `scionbase.ai`.

Small pieces are padded to at least 127 bytes before PDP upload and restored on read. The left bar shows the dataset total and how long the Filecoin Pay balance covers the current per-epoch rate. In-flight uploads, saves, deposits, and registry commits stay in `localStorage` under `fifolders:ops` so a refresh can show them again and drop them once the chain has the piece.


## Owner approvals (ProvenDeploy)

Pending Ledger transactions are listed at [provenstorage.scionbase.ai/provendeploy/#approvals](https://provenstorage.scionbase.ai/provendeploy/#approvals) (Calibration: [cal.scionbase.ai/provendeploy/#approvals](https://cal.scionbase.ai/provendeploy/#approvals)). Connect the owner Ledger `0xD62bD538bcEaB1284950E513f6Da796dD790642a` through MetaMask or WalletConnect. Nothing is sent until you press Sign.

The list is the checked-in file `deployments/pending-approvals-<network>.json`. To add an entry, append to `entries`:

```json
{
  "id": "mainnet-reclaim-example",
  "title": "Reclaim leftover USDFC",
  "description": "Plain-English what this does and why it is safe.",
  "chainId": 314,
  "target": "0x…",
  "value": "0",
  "calldata": "0x…",
  "abi": "reclaim(address,uint256)",
  "check": { "signature": "…()(address)", "equals": "0x…" },
  "status": "pending"
}
```

- `abi` is the function signature (`upgradeTo(address)` or a later owner-only `reclaim(...)`). Required when the selector is not already known.
- `check` is an `eth_call` on `target` (or `check.target`): `signature` uses `name()(type)`, and `equals` is the expected result. If the live result already matches, the item is marked done and Sign is hidden.
- `status` is `pending` (default), `superseded`, or `cancelled`. Superseded and cancelled items never send, even if the post-check is still outstanding.

## Tests

```bash
pnpm --filter provenstorage test
pnpm --filter provenstorage e2e
```

Unit tests use vitest and happy-dom. The browser suite runs against an in-memory storage and registry (`VITE_E2E=1`), not a wallet. `e2e/onboarding.spec.ts` drives a mocked wallet and SessionKeyRegistry (`/?onboard=1`) and does not spend FIL or USDFC.

## Mark

The logo is an original folder shape: a dark body, a `#0090FF` tab, and a `#0090FF` disc. It is not the Filecoin logo. Icons are [Material Symbols](https://github.com/google/material-design-icons) (Apache-2.0). Text is [Roboto](https://fonts.google.com/specimen/Roboto) (OFL). ProvenPen is an original fountain-pen nib over a folded-corner page in `#0090FF`. ProvenGrid is an original folded-corner page in `#178F4B` with a 3 by 3 grid. Both marks are in `src/icons.ts`, with matching favicons at `public/trepen.svg` and `public/tregrid.svg`.

## Screenshots

List, with Name, Owner, Last modified, and File size:

![ProvenStorage list](screenshots/list.png)

Grid:

![ProvenStorage grid](screenshots/grid.png)

Details, with Piece CID, version, and history:

![ProvenStorage details](screenshots/details.png)

## Payment-to-usable latency

After a card purchase the drive must open as soon as the sponsor binds a warm-pool spare — no wait for Filecoin inclusion, finality, or SessionKeyRegistry login, and no blocking "Finishing account setup" screen. Staging uploads is allowed immediately; the first save waits for the session key, and "completed" still waits for a confirmed commit (`settled()`).

The rule is enforced by `test/payment-to-usable.test.ts` (fails with `PAYMENT-TO-USABLE LATENCY`) and by `scripts/check-payment-to-usable-latency.mjs` on PRs and pushes. The file list and how to acknowledge a flagged diff (`latency-ack: <reason>` in the commit message or PR body) are in [`LATENCY_GUARD.md`](./LATENCY_GUARD.md). Agents should restate this guard in the diff summary when those files change.

## License

MIT, same as the rest of this repository.
