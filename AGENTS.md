# Agent notes

## Payment-to-usable latency

After a Stripe purchase on the gasless Calibration (or mainnet) path, the drive must open as soon as the sponsor binds a warm-pool spare. Do not reintroduce a blocking "Finishing account setup" / `wait-setup` screen, and do not await chain inclusion, finality, or SessionKeyRegistry login before the drive is usable for browse and staging.

Writes may wait on the addPieces SKR gate (`waitForSessionLogin` / `sessionLanded` / `beforeAdd`). An editor save (and Save-changes / adopt) is marked completed at **the registry commit landing on chain** (`volume.settled({ pieces: false })`), not when the provider reports `pieces/added` (Andy, 2026-12-02, t248u). The provider confirmation, its re-upload on failure and the visible rollback keep running in the background, and the pending save stays in IndexedDB until the provider confirms, so a reload still resumes it. Do not wait for `pieces/added` on the Save path again, and do not treat the provider's 201 to `addPieces` as "saved" either: Curio returns 201 once the add-pieces transaction is simulated and broadcast to the mempool, not when it is mined (see `apps/provenstorage/LATENCY_GUARD.md`, "Save completes at the registry commit").

If you change a file listed in `apps/provenstorage/LATENCY_GUARD.md`, say so in the diff summary and include `latency-ack: <reason>` in the commit message or PR body when the CI latency check flags new confirmation awaits. See that file for the trigger list and how to acknowledge.

The **upload window** is the exception (Andy, 2026-12-03, t271u): an upload item is complete once `addPieces` succeeded (the root piece is parked at the provider; `Volume.tx(fn, { onParked })`). Its registry commit landing and the provider confirmation stay in the Transaction Log (the "Save N changes" entry finishes at the landing). Uploads no longer hold the write queue until the commit lands: the next upload's byte transfer starts while the previous commit confirms; only the registry compare-and-swap order is serialized (a commit is broadcast after the earlier commit lands). See `apps/provenstorage/LATENCY_GUARD.md`.
