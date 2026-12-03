# Payment-to-usable latency guard

After a Stripe purchase is confirmed (webhook verified, credit bound to a warm-pool spare), the ProvenStorage drive must be usable for browsing and staging uploads without waiting for Filecoin inclusion, finality, or SessionKeyRegistry login.

Writes (addPieces / registry commit) may still wait on the per-write SKR gate and on `volume.settled({ pieces: false })` (the registry commit landing) before showing "completed". Those waits are after the drive is open.

## Budget

The path from webhook-verified credit to drive open must not await chain confirmation. Simulated time stays under 3 seconds even when chain inclusion is mocked at 60 seconds.

The unit test in `test/payment-to-usable.test.ts` fails with `PAYMENT-TO-USABLE LATENCY` if this regresses.

## Files in the guarded path

- `apps/provenstorage/src/drive-app.ts` (`readOnlyStep`, setup note)
- `apps/provenstorage/src/view.ts` (`renderSetup`, `renderSetupShell`, `renderAccount`)
- `apps/provenstorage/src/onboarding-logic.ts` (`canEnter`)
- `apps/provenstorage/src/onboarding-controller.ts` (`resumeOnboarding`, `continueOnboarding`)
- `apps/provenstorage/src/live-onboarding.ts` (Stripe return, `waitForCredit`, `followHandover`, `settleReturnedCheckout`)
- `packages/sponsored-client/src/credits.ts` (`waitForCredit`, `creditLooksReady`, `creditHandoverConfirmed`)
- `apps/provenstorage/sponsor/core.ts` (bind / assign / pool session handover)

## CI

`scripts/check-payment-to-usable-latency.mjs` diffs those files on PRs and pushes. It flags newly added awaits or gates on:

- `waitForTransactionReceipt`
- `waitForSessionLogin`
- `creditHandoverConfirmed`
- `settled()`
- `finality === "included"` / `'included'`
- `wait-setup`
- full-screen "Finishing account setup" / `setup-wait` spinner used as a blocking gate

It prints a `::warning` annotation, writes a job summary, and comments on the pull request. The job **fails** unless the commit message or PR body contains a line:

```
latency-ack: <reason>
```

Example: `latency-ack: first save still waits for SKR login by design; drive open stays instant.`

Do not add a `latency-ack` to waive a real regression of drive-open time without explaining why.

## Save completes at the registry commit (Andy, 2026-12-02, t248u)

Decision: Save / upload-completed finishes when the registry commit lands on chain (`volume.settled({ pieces: false })`). It does **not** wait for the provider's `pieces/added` confirmation. Full `volume.settled()` (commit + provider confirmation) stays for tests, the sponsor worker and ProvenConnect.

Why not finish at the provider's 201 to `addPieces` (Curio v1.29.4, `0e6a710`): the 201 means the add-pieces transaction passed `EstimateGas` against the provider's chain head and was accepted by the mempool (`pdp/handlers_add.go:438` `p.sender.Send` waits for `send_success`, then `:516` writes 201; `tasks/message/sender_eth.go:430` estimate, `:222` broadcast, `:519-570` wait). It is not mined. After the 201 these can still fail or stall:

| Post-201 failure mode | Where | Pre-checkable client-side? |
| --- | --- | --- |
| Session key expires between estimate and inclusion (`authorizationExpiry >= block.timestamp`) | `service_contracts/src/lib/LibSignatureVerification.sol:369` | Yes: refuse to start an add with less than ~2 epochs (60-90s) of key life left, and refresh first |
| Payer lockup / funds drop between estimate and inclusion (concurrent spend or withdrawal; `updatePaymentRates` reverts) | `FWSSAuthorizationModule.sol:129-147` | Yes, mostly: check Pay available funds against the new lockup before add; a concurrent change cannot be excluded |
| Data set or rail terminated / deleted in the window | `FWSSAuthorizationModule.sol:92`, `:310-314`; `PDPVerifier.sol:914` | Partly (our own action only) |
| Revert out-of-gas: Curio sends the exact estimate (`SendWithGasOverestimate` is not used by `handleAddPieceToDataSet`, overestimate 1.0) | `sender_eth.go:406`, `:439` | No (provider chooses gas) |
| Fee spike above 2x the 1h max base fee: tx sits in the mempool; the replacer bumps after 10 epochs up to a fee cap, then stalls | `sender_eth.go:464`; `replacer.go:18`, `replace.go:31` | No |
| Provider's shared sender key nonce gap or mempool loss: later txs wait; reorg-check resends after 20 min; a still-missing receipt is only marked failed by the 8h chain sync | `sender_eth.go:157-175`; `task_reorg_check.go` (`reorgCheckMinAge` 20m); `receipt_wait_sync.go` `markReceiptLost` | No |
| Provider or node dies / DB insert fails after broadcast (client sees a 5xx although the tx was sent) | `handlers_add.go:445-515` | No |

A revert is final for Curio: the SQL trigger sets `add_message_ok = FALSE` on a failed or lost receipt (`harmony/harmonydb/sql/20250730-pdp-v0-rename.sql:159-165`), `/pieces/added` reports it, and piece GC then drops the parked piece (`tasks/pdpv0/task_piece_gc.go:169,224`). Nothing re-sends it. A registry commit that already points at that piece would then reference data the provider no longer keeps, so a 201 is too early to say "saved". The commit landing is the point the user can see the result, and the background provider confirmation re-uploads (same CID) or rolls the commit back if the add failed.

Not failure modes (checked): duplicate pieces (PDPVerifier does not reject them, `PDPVerifier.sol:922-946`; duplicate sub-pieces within one request are de-duplicated by Curio), a data set that does not exist (404 before any tx, `handlers_add.go:335`), a bad signature or already-expired key at request time (the estimate reverts, so a 500 before the 201), nonce replay (FWSS nonce is per payer and random, `FWSSAuthorizationModule.sol:106-108`, no `firstAdded` in the signature, so two in-flight adds do not conflict), the provider's own balance for the data (the provider pays gas only; no `msg.value` on an existing data set, `PDPVerifier.sol:912`). The send task retries up to 1000 times on transient errors (`sender_eth.go:340`), so giving up needs the node or the provider to stay down.

If a later change drops the failure modes above (client pre-checks for key expiry and Pay funds, plus a gas overestimate on the provider side), revisit finishing Save at the 201.

## First save after payment uses Preprocessing's session key (Andy, 2026-12-02, t251u)

Preprocessing (warm-pool spare build, `attachPoolSession` in `sponsor/core.ts`) generates a session key per spare, wraps it (AES-GCM under `SPONSOR_KEY`, DO state only, never in the drive tree) and registers it (`installPoolSession` → SessionKeyRegistry, or `prepareSession` parked and logged in by `assign`). The handover (`bindReadySpare`) gives that key to the buyer; the buyer's browser claims it once (`/claim-session-key`, authenticated by the checkout's browser key, no passkey prompt) and stores it under the same storage keys. So the first save must find the key already registered and make **no** `addSessionKey` call. Tests: `sponsor-backend.test.ts` ("Preprocessing session key: …") and `session-resume.test.ts` ("Preprocessing session key: handed to the paid-up browser …").

Latency rule unchanged: nothing is added between Stripe confirmation and drive usable (`withHandoverRetry` stays). The handover no longer re-sends `prepareSession` for the spare's own pre-built key (one tx fewer in front of `assign`); it still parks a different (browser) key.

History: 564718f (2026-11-30) built the pre-built key flow; it was only half-delivered, not reverted. The live Cal V3 implementation has no `installPoolSession` (see `deployments/pool-session-skr-upgrade.md`), so the key is parked and only logged in by `assign` at handover; the first save then waits for that tx to be visible (~2 Filecoin epochs, 60 s measured live). Registering the key on the spare in Preprocessing needs the V3 upgrade (new implementation + Ledger-approved `upgradeTo`). Measured on Cal: a fresh sign-in registers a *new* key via `/execute` and the first save's gate waited ~60 s for it to show up; that is chain inclusion, not the provider.

## Contract with Curio's durable AddPieces; treating the 201 as saved is flagged OFF (Andy, 2026-12-02, t252u / t253u)

Curio is making AddPieces durable after the 201 (filecoin-project/curio PRs #1686-#1692: record-before-send, idempotency, retry on revert/lost/reorg, 1.25x gas, 409 create-pending, an intent status endpoint) and returning the worst-case payer cost in the 201 (`payerCost`, e.g. `{ lockupDelta, rateDelta, oneTime }`). Our side of the contract:

1. **Don't overspend** (`packages/fil-folders/src/storage/synapse.ts`, `storage/reservations.ts`). Before an add, Pay funds and lockup are checked with margin (`ADD_FUNDS_MARGIN_EPOCHS` = 120 epochs, one hour, on top of the SDK's 5-epoch default), and re-checked right before the add when the key gate waited. A local per-account reservation ledger (`payReservations`) reserves each add's worst case before the check and releases it when the upload confirms or fails; the check prices this add together with every other in-flight add of the account (and, where the SDK exposes `payments.accountInfo`, also compares reserved dollars with available funds), so concurrent adds cannot double-spend and nothing waits on chain. The worst case comes from FWSS pricing (`rate.perEpoch` of the whole data set × 30-day lockup + margin); when the 201 carries a `payerCost` it replaces the estimate (`payerCostFrom` feature-detects it by loose key and member names, because the names may change; anything unrecognized is ignored).
2. **Session keys keep at least 2 hours** (`SESSION_ADD_MIN_SEC` in `onboarding-logic.ts`, `POOL_SESSION_MIN_SEC` in `sponsor/core.ts`). Preprocessing only pre-builds, and the handover only hands over, a key with at least 2 h of validity left (otherwise the old browser-key flow runs); before an add the client refreshes a registered key with less than 2 h left. The drive-open gate is unchanged (`SESSION_RENEW_MARGIN_SEC` 5 min).
3. **Flag `VITE_SAVE_AT_201` (default OFF)** (`src/save-flags.ts`; per-browser override `localStorage["fifolders:save-at-201"] = "1"`). With it on, Save completes when the provider accepted the add (201) and the registry commit was broadcast, not when the commit lands; landing, provider confirmation, re-upload and the rollback keep running in the background and the pending save stays in IndexedDB. Turn it on only after Curio's PRs are deployed on our provider (calib2.ezpdpz.net), and only with checks 1 and 2 in place. Default behavior is unchanged: Save completes at the registry commit landing.

Pre-registered pool key (t255u): see `deployments/pool-session-skr-upgrade.md`. The new implementation `0xb74d…c4b6` is deployed on Calibration but the beacon upgrade is Ledger-only and not sent. The worker detects `installPoolSession` per spare (simulation, no reverting tx), falls back to `prepareSession`, and upgrades parked spares once the beacon moves; the client is unchanged and works with either implementation. Expected first save after the upgrade: about 60 s (commit landing only), down from about 127 s.

## Upload window completes at addPieces; uploads overlap the chain wait (Andy, 2026-12-03, t271u)

- **Upload window:** an item flips to complete when `addPieces` returns successfully (`Volume.tx(..., { onParked })`, fired once the root piece is stored with `early`). Everything after that (registry commit landing, provider `pieces/added`, rollback) shows only in the Transaction Log. A rollback after that point is reported there and by the existing rollback toast. The 201 caveats in "Save completes at the registry commit" still hold; this changes only what the upload window shows. Editor saves, Save-changes and adopt still finish at the commit landing.
- **Serialization:** the app write queue holds an upload only until its commit is broadcast, not until it lands (`saveStaged` hands the landing, cleanup and Tx Log entry to a background promise; `settled` waits for it). In `Volume`, the earlier commit's landing is now awaited after the new save's piece is parked, not before it is uploaded: the byte transfer overlaps the previous landing, and only the registry compare-and-swap order is serialized (commit N+1 is broadcast after commit N lands; if N rolled back meanwhile, N+1 re-merges onto the head and re-stores its root). Staged ops a save already sent are skipped by the next save until their landing (`#savingOps`).
- Limit: a third upload's transfer waits for the second's broadcast, which waits for the first landing, so a long burst still moves at about one landing per upload, one stage ahead of before.
- Payment-to-usable is untouched (`withHandoverRetry`, no new await on that path).

