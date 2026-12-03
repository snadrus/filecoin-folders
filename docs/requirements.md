# ProvenStorage requirements (stable IDs)

Every behavior Andy has asked for, with a stable ID so tests can name it. A test covers a requirement by putting the ID
in its title (`it("R-SEC-01: ...")`); `pnpm test:devnet` prints a pass/fail row per ID from this table.

Sources: **A** = Andy in chat (date), **audit** = `fil-gasless/audit-2026-11-27.md`, **S##** = `docs/user-stories.md`,
**commit** = the commit that implemented his decision. Coverage: `devnet:` = `apps/provenstorage/integration/*.devnet.test.ts`
against FOC devnet; `unit:`/`e2e:`/`forge:` = existing suites (`apps/provenstorage/test`, `e2e*`, `contracts/test`);
**NONE** = nothing checks it yet.

## Security (sponsored accounts)

| ID | Requirement | Source | Coverage |
|---|---|---|---|
| R-SEC-01 | No key (owner, session, sponsor) can withdraw USDFC out of Filecoin Pay; the account's money only pays FWSS. | A 2026-11-26; commit 2026-11-26 | devnet:10-accounts, 20-sponsor; forge:LockedSignerAccountV3 |
| R-SEC-02 | The owner can move USDFC only into Filecoin Pay/FWSS (no transfer/approve to outsiders, no Pay deposit for others). | A 2026-11-26; audit | devnet:10-accounts; forge:LockedSignerAccountV3 |
| R-SEC-03 | A session key can only do dataset/piece work (FWSS/PDP calls); never touch the token, Pay, fund selectors or send value. | A 2026-11-26 | devnet:10-accounts; unit:sponsored.test |
| R-SEC-04 | Nobody can log a third-party key into SessionKeyRegistry for the account (no datasets billed to it by outsiders). | audit (H, 2026-11-27); commit V3 2026-11-27 | devnet:10-accounts, 20-sponsor; forge:LockedSignerAccountV3 |
| R-SEC-05 | The sponsor (factory admin) can sweep only unassigned or retired pool spares, never a user's assigned account. | A 2026-11-27; audit | devnet:10-accounts; forge:LockedSignerAccountV3 |
| R-SEC-06 | Sweeps go only to the fixed treasury baked into the implementation. | A 2026-11-27 (f1 treasury) | devnet:10-accounts |
| R-SEC-07 | User keys (passkey, session) never hold FIL; all gas is relayed by the sponsor. | A 2026-11-26 | devnet:20-sponsor, 30-files |
| R-SEC-08 | A card dispute or refund stops sponsored gas for that account. | audit; commit 2026-11-27 | devnet:20-sponsor; unit:sponsor-backend |
| R-SEC-09 | Credits are only paid for `paid` Checkout sessions; redirects only to the requesting host. | audit; commit 2026-11-27 | unit:sponsor-backend |
| R-SEC-10 | Every sponsor request is signed (EIP-712 SponsorRequest: eoa/session/passkey), fresh, and bound to its body. | commit 2026-11-26 | unit:sponsor-backend, sponsored-client/test/relay |
| R-SEC-11 | Webhooks need a valid Stripe signature; test-mode events only off mainnet; USD only. | audit | devnet:20-sponsor; unit:sponsor-backend |
| R-SEC-12 | Never print or commit secrets; keys live only in `/home/box/.secrets/bots/...` or GitHub Actions secrets. | A (standing rule) | NONE (process; gitleaks not wired) |
| R-SEC-13 | Session keys should not sit in plain localStorage (XSS can lift them). | audit M6 | NONE (known open gap) |

## Accounts and identity

| ID | Requirement | Source | Coverage |
|---|---|---|---|
| R-ACC-01 | A passkey (P-256 WebAuthn) can own an account; the chain verifies it; wrong passkey or replay is refused. | A 2026-11-26; commit 2026-11-26 | devnet:10-accounts, 20-sponsor; e2e:passkey-prf |
| R-ACC-02 | "Limited wallet" (scionbase.ai passkey, cross-origin) works from other origins via iframe/popup. | A 2026-11-27 | e2e-wallet:cross-origin-passkey; unit:sponsored-client limited-wallet |
| R-ACC-03 | A full wallet (MetaMask/Ledger) still works without the sponsor; hostile wallets cannot drain. | A 2026-11-02 | unit:hostile-wallet, wallet-prompts |
| R-ACC-04 | Onboarding is one passkey signature: it authorizes a 7-day session key, relayed by the sponsor. | A 2026-11-26 | devnet:20-sponsor; unit:onboarding |

## Payments and pricing

| ID | Requirement | Source | Coverage |
|---|---|---|---|
| R-PAY-01 | Card purchase (Stripe) credits USDFC into the account's Filecoin Pay, per the pricing formula. | A 2026-11-26 | devnet:20-sponsor; unit:sponsor-backend |
| R-PAY-02 | Pricing: $1.00 reserve, $1.50 setup, 1 USDFC minimum, Stripe fee 2.9%+30¢; policy minimum $5 first and top-up (fee-derived floor $3.91 / $2.37), cap $200. | A 2026-11-28 (t139u, was $10 then $5; fee floor 2026-11-26) | devnet:20-sponsor; unit:purchase-waterfall |
| R-PAY-03 | A replayed webhook never credits twice. | audit | devnet:20-sponsor; unit:sponsor-backend |
| R-PAY-04 | The pricing page shows the same numbers the sponsor charges (`/pricing`). | A 2026-11-26 | unit:pricing-empty |
| R-PAY-05 | Top-ups go to an existing account without creating a new one. | A 2026-11-26 | unit:sponsor-backend |
| R-PAY-06 | Checkout sessions are capped and expire. | commit 2026-11-27 | unit:sponsor-backend |
| R-PAY-07 | Mainnet uses Stripe live mode under `/mainnet` with its own DO, wallet and keys; 503 until configured. | commit 2026-11-26 | unit:sponsor-backend (config) |
| R-PAY-08 | Auto-refill of USDFC is dry-run until Andy enables it. | A 2026-11-27 | unit:refill-usdfc |

## Warm pool

| ID | Requirement | Source | Coverage |
|---|---|---|---|
| R-POOL-01 | Pre-built spare accounts make onboarding instant: payment assigns a spare in one tx. | A 2026-11-26 | devnet:20-sponsor; unit:pool-care |
| R-POOL-02 | Every ready spare is ownerless, holds 1 USDFC in Pay and has exactly one attached PRIVATE (`read=restricted`) dataset. (acffc9d's no-dataset spares were wrong.) | A 2026-11-27/28 (t123u); af8b9f7 | devnet:20-sponsor |
| R-POOL-03 | Failed pool builds are retried by cron with backoff; dead spares are swept. | commit 2026-11-26/27 | unit:pool-care |
| R-POOL-04 | Balance alerts fire before the sponsor wallet runs dry. | A 2026-11-27 | unit:balance-alerts |
| R-POOL-05 | The handover gives the buyer the spare's private dataset immediately (no dataset creation after payment). | A 2026-11-27/28 (t123u); af8b9f7 | devnet:20-sponsor |

## Sponsor service

| ID | Requirement | Source | Coverage |
|---|---|---|---|
| R-SPN-01 | Only purchased (sponsor-assigned) accounts get sponsored gas. | A 2026-11-26; audit | devnet:20-sponsor; unit:sponsor-backend |
| R-SPN-02 | Gas is capped (hourly/daily/lifetime tied to purchases, per-tx); over-cap answers 429 with Retry-After. | A 2026-11-26; commit 2026-11-26 | devnet:20-sponsor; unit:gas-budget |
| R-SPN-03 | The relay simulates before sending and refuses calls that would revert (no wasted gas). | audit | unit:sponsor-backend |
| R-SPN-04 | Receipt polling survives flaky public RPCs (multiple endpoints, retries). | commit 2026-11-26 | unit:receipt |
| R-SPN-05 | The relay refuses SessionKeyRegistry targets and fund-moving calls before spending gas. | audit 2026-11-27 | devnet:20-sponsor; unit:sponsor-backend |
| R-SPN-06 | Server errors reach users as generic messages; details go to logs/alerts only. | A 2026-11-27 | unit:friendly-error |
| R-SPN-07 | Every response (including a Durable Object reset during deploy) carries CORS; resets answer 503 + Retry-After. | A 2026-11-27 | devnet:20-sponsor; unit:worker-reset |
| R-SPN-11 | Opening a dataset survives Filecoin's deferred execution (provider createDataSet right after allowDataSet) and handover finality survives a lost fee bump. | devnet findings 2026-11-28 (da77a98, 43851f8) | devnet:20-sponsor, 40-private; unit:sponsor-backend |
| R-SPN-08 | `/config` publishes the factory/registry so clients need no hard-coded addresses. | commit 2026-11-26 | devnet:20-sponsor |
| R-SPN-09 | Feedback/alerts are emailed to Andy, not shown to users. | A 2026-11-27 | unit:feedback |
| R-SPN-10 | The Worker deploy is CI-only (GitHub Actions secrets), SHA-pinned actions. | A 2026-11-27 | NONE (workflow review only) |

## Datasets

| ID | Requirement | Source | Coverage |
|---|---|---|---|
| R-DS-01 | Private folders are the default for sponsored users: a `read=restricted` encrypted dataset. | A 2026-11-28 (#92) | devnet:20-sponsor, 40-private; unit:private-folders; e2e-stories:onboarding-private |
| R-DS-02 | The user picks their dataset (picker), and can open more than one. | A 2026-11-28 | unit:dataset-picker; e2e:dataset-picker |
| R-DS-03 | A public dataset can still be created alongside private ones. | A 2026-11-28 | devnet:20-sponsor |
| R-DS-04 | `POST /dataset` accepts only exactly read=restricted and foc/enc=1 for a new private data set (no arbitrary metadata). Legacy foc/gkid/foc/kc on the request are accepted but not written; the key id and key-check live in each piece FEE header. | audit; A 2026-11-28 (t133u) | devnet:20-sponsor; unit:sponsor-backend |
| R-DS-05 | At most 3 private datasets per account. | commit 2026-11-28 | devnet:20-sponsor |
| R-DS-06 | Datasets open only at an approved provider, paid by the user's own account. | commit V3 2026-11-27 | devnet:20-sponsor; forge:LockedSignerAccountV3 |
| R-DS-07 | Private data is encrypted client-side; the provider refuses reads without a grant; no plaintext leaks. | A 2026-11-28; docs/private-datasets.md | devnet:40-private (no-plaintext; the grant gate SKIPs: foc-devnet ships Curio v1.29.3 without /download); e2e-stories:live-private; unit:private-folders |
| R-DS-08 | The private key is derived from the passkey PRF (same passkey, same key on any device). | A 2026-11-28 | unit:private-key-source; e2e:passkey-prf |
| R-DS-09 | A user can terminate a dataset (stop paying) with a relayed session-key call. | A 2026-11-26 | devnet:30-files |

## Files

| ID | Requirement | Source | Coverage |
|---|---|---|---|
| R-FILE-01 | Upload stores the file in the dataset and it reads back byte-identical. | S01–S05 | devnet:30-files, 40-private; unit:drive-app |
| R-FILE-02 | Rename keeps content. | S10s | devnet:30-files, 40-private; fil-folders:mv-rm |
| R-FILE-03 | Move between folders keeps content. | S10s | devnet:30-files, 40-private; fil-folders:mv-rm |
| R-FILE-04 | Share links work for a guest with nothing else (public piece / private key in the fragment). | A 2026-11-02, 2026-11-28 | devnet:30-files, 40-private; unit:share-page |
| R-FILE-05 | Delete goes to trash (restorable); delete forever schedules piece removal on chain. | S20s | devnet:30-files; unit:drive-app |
| R-FILE-06 | ProvenPen (`.pspen`) and ProvenGrid (`.psgrid`) documents save and reopen unchanged; older `.trepen` / `.tregrid` still open. | A 2026-11-27 (#88) | devnet:30-files, 40-private; e2e-stories:trepen-* |
| R-FILE-07 | History: older versions can be read (getAt) and restored. | S30s | devnet:30-files (getAt); fil-folders:history |
| R-FILE-08 | The tree loads from chain on a fresh browser (no local state needed). | A 2026-11-02 | devnet:30-files; unit:recover |
| R-FILE-09 | Concurrent edits from two devices merge or surface a conflict, never silently lose data. | S40s | unit:conflict; fil-folders:conflict |
| R-FILE-10 | Interrupted uploads resume or explain themselves calmly (no empty drive on error). | A 2026-11-02 | unit:piece-fallback, staged-quota |

## UX

| ID | Requirement | Source | Coverage |
|---|---|---|---|
| R-UX-01 | Wallet choices are labelled "limited wallet" vs "full wallet". | A 2026-11-27 | unit:sponsored-ui, identity-page |
| R-UX-02 | Every wallet prompt says what it is for and what it costs. | A 2026-11-26 | unit:wallet-prompts |
| R-UX-03 | A transaction log shows what was sent on the user's behalf. | A 2026-11-26 | unit:sponsored-ui |
| R-UX-04 | Dataset picker shows "My Folders" for the default volume. | A 2026-11-28 (#102) | unit:dataset-picker |
| R-UX-05 | Mobile: the ⋮ menu reaches every action. | A 2026-11-27 | e2e-stories:mobile |
| R-UX-06 | Product names are Tre* (ProvenStorage, ProvenPen, ProvenGrid, …); old links keep working. | A 2026-11-27 (#88) | unit:legacy-names; e2e-stories:legacy-links |
| R-UX-07 | Grid attribute renamed `data-figrid` → `data-tregrid` with old docs still opening. | A 2026-11-27 | unit:legacy-names |
| R-UX-08 | Accessibility and perf budgets hold on the main pages. | S70s | e2e-stories:a11y, perf |
| R-UX-09 | All user stories S01–S75 have a story test. | docs/user-stories.md | e2e-stories:provenstorage (partial) |
| R-UX-10 | The drive opens right after Stripe confirms; chain steps (assign, session key, finality) show as background progress, not a blocking wait. | A 2026-11-28; af8b9f7 | devnet:20-sponsor (sponsor: /credits done + dataSetId instantly, sessionSigners may still be 0, finality in background); unit:sponsor-backend; UI: NONE |
| R-SESSION-01 | A session key stays in the browser across reloads (no chain wait). A fresh browser/device signs in with its passkey: the sponsor accepts the new session key off-chain at once and registers it on chain in the background (server-retried, background progress). POST /execute never answers 500 for the relay's own nonce collisions or after broadcast; session-signed calls wait for the grant to land. Scope unchanged: dataset/piece work only, no USDFC movement. | A 2026-11-28 (t125u) | devnet:20-sponsor; unit:sponsor-backend; UI: NONE |

## Performance (saves)

| ID | Requirement | Source | Coverage |
|---|---|---|---|
| R-PERF-01 | A save is one chain round: the file piece(s) and the new folder JSON (manifest) go up together as ONE piece with ONE addPieces transaction; several edits issued together (uploads, rename, move) coalesce into one piece and one commit, per open dataset. | A 2026-11-28 | unit:fil-folders save-batch; devnet:50-perf |
| R-PERF-02 | A failed upload, addPieces or commit retries automatically with backoff; saves not confirmed at reload are kept (IndexedDB) and resume. Only after retries are exhausted does the save fail / roll back, visibly. | A 2026-11-28 (t130u) | unit:fil-folders save-batch; UI: NONE |
| R-PERF-03 | Concurrent folder-JSON changes (several uploads, rename+move, two tabs/devices) merge into one manifest: ops apply onto the latest manifest, 3-way merge against the base, deterministic rule (delete beside edit keeps the edit; two edits of a file keep the later; same-name adds keep both, the later renamed `name (conflict xxxxxx)`). | A 2026-11-28 (t130u) | unit:fil-folders conflict + save-batch; unit:provenstorage conflict, drive-app |
| R-PERF-04 | A save shows as done once the piece is parked at the provider and the commit is broadcast; chain confirmation is background progress; a chain failure retries, then rolls back visibly (toast, tree refresh, ops log). | A 2026-11-28 | unit:fil-folders save-batch; UI: NONE |
| R-PERF-05 | No eth_estimateGas in the save path: the sponsor sizes registry commits with a fixed/derived gas limit and POST /execute answers at broadcast with {hash, txHash, status:'sent'}; receipt accounting runs in the background (a mined revert is seen by the client's receipt and handled by retry/rollback). | A 2026-11-28 (t131u) | unit:sponsor-backend; devnet:50-perf |
| R-PERF-06 | A save confirms within about one epoch after the upload (devnet measurement reported; Calibration epoch is ~30 s). | A 2026-11-28 (t131u) | devnet:50-perf |
| R-PERF-07 | The upload to the provider proceeds in parallel with a fresh session key landing on chain; only the addPieces request waits for the key. | A 2026-11-28 | unit:fil-folders save-batch; UI: NONE |
| R-PERF-08 | Every private piece (including the folder JSON) is one encryption envelope; piece metadata is only label + ipfsRootCID; gkid/kc live in the FEE header (legacy pieces/datasets that still have gkid/kc metadata still decrypt). Adoption is client-only. | A 2026-11-28 (t133u, t134u) | unit:provenstorage private-batch, fil-folders private; devnet:40-private |

## Collaborative editing (Collab-Edit owns code)

| ID | Requirement | Source | Coverage |
|---|---|---|---|
| R-EDIT-01 | Two people editing a ProvenPen doc see each other's changes live (p2p). | A 2026-11-27 | e2e-stories:trepen-collab |
| R-EDIT-02 | The caret stays put while remote edits arrive. | A 2026-11-27 | e2e-stories:trepen-caret |
| R-EDIT-03 | The title edits like the body and syncs. | A 2026-11-27 | e2e-stories:trepen-title |
| R-EDIT-04 | Collaborative saves land on chain as one file version (no edit lost). | A 2026-11-27 | NONE (needs devnet + 2 browsers) |

## Operations

| ID | Requirement | Source | Coverage |
|---|---|---|---|
| R-OPS-01 | Account upgrades need the Ledger key (beacon owner), not the hot sponsor key; no timelock, effective at once. | A 2026-11-27 | devnet:10-accounts |
| R-OPS-02 | The treasury is Andy's f1 address. | A 2026-11-27 | NONE (deploy-config check only) |
| R-OPS-03 | Keys only in `/home/box/.secrets/bots/*` (chmod 600, backed up); never copies in the workspace. | A (standing rule) | NONE (process) |
| R-OPS-04 | Tests and agents never spend mainnet funds. | A (standing rule) | devnet harness uses throwaway devnet keys only |
| R-OPS-05 | CI actions are SHA-pinned; mainnet keys are set by hand, never by agents. | A 2026-11-27 | NONE (workflow review) |
| R-OPS-06 | Bots use Grok models only. | A (standing rule) | NONE (process) |
| R-OPS-07 | Calibration faucet funds left in test wallets are reclaimed. | A 2026-11-27 | unit:recover-calibration |
