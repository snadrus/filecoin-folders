# Payment-to-usable latency guard

After a Stripe purchase is confirmed (webhook verified, credit bound to a warm-pool spare), the ProvenStorage drive must be usable for browsing and staging uploads without waiting for Filecoin inclusion, finality, or SessionKeyRegistry login.

Writes (addPieces / registry commit) may still wait on the per-write SKR gate and on `volume.settled()` before showing "completed". Those waits are after the drive is open.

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
