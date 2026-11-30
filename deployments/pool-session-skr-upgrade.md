# Blocked: SKR login of a pool session key before factory.assign

Live Calibration accounts are still LockedSignerAccountV2. `prepareSession` / `adminAddSessionKey` only *park* a key on an unassigned spare; SessionKeyRegistry.login happens in `assignOwner`.

V3 source now has `installPoolSession` (admin, unassigned only, never via `/execute`) so a spare can have its pool key logged in on SKR before assign. That function is **not** on the already-deployed reclaim V3 at `0x42bEba4e…` (pending beacon upgrade in `pending-approvals-calibration.json`).

To land this on Calibration:

1. Keep or complete the pending reclaim V3 upgrade, or fold `installPoolSession` into a new implementation.
2. Deploy that implementation (sponsor may deploy bytecode; the beacon `upgradeTo` is Ledger-only).
3. Add a `pending-approvals-calibration.json` entry with the real `upgradeTo(address)` calldata. Do not sign it here.

Until that Ledger approval, the worker pre-generates and encrypts pool keys, parks them with `prepareSession` when possible, and hands the private key to the buyer at claim. The browser can open the drive immediately; addPieces still waits for assign / SKR login.
