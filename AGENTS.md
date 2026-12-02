# Agent notes

## Payment-to-usable latency

After a Stripe purchase on the gasless Calibration (or mainnet) path, the drive must open as soon as the sponsor binds a warm-pool spare. Do not reintroduce a blocking "Finishing account setup" / `wait-setup` screen, and do not await chain inclusion, finality, or SessionKeyRegistry login before the drive is usable for browse and staging.

Writes may wait on the addPieces SKR gate (`waitForSessionLogin` / `sessionLanded` / `beforeAdd`) and must still wait for `volume.settled()` before marking an upload completed.

If you change a file listed in `apps/provenstorage/LATENCY_GUARD.md`, say so in the diff summary and include `latency-ack: <reason>` in the commit message or PR body when the CI latency check flags new confirmation awaits. See that file for the trigger list and how to acknowledge.
