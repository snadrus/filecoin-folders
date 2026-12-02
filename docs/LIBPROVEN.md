# libProven connector (`/provenconnect/`)

The trusted half of [libProven](https://github.com/snadrus/libproven): a popup on the Proven origin that lets a DApp
(using `@provenstorage/libproven`) list/open/save files in one granted folder, ask for passkey signatures (shown
verbatim; payment/transfer/approval-like requests refused), and read the user's profile and organization member
names. Keys never leave this page. Design: `snadrus/libproven` `docs/DESIGN.md`.

- Code: `apps/provenstorage/provenconnect/index.html`, `apps/provenstorage/src/provenconnect/`
  (`connector.ts` core, `backend.ts` reuses live onboarding / fil-folders volume / passkey / ProvenPerson / ProvenClub,
  `grants.ts` per-origin grants in `provenconnect:grants:v1`, `protocol.ts` vendored from libproven).
- Built only with `VITE_PROVENCONNECT=1` (the Calibration build sets it). Add it to the mainnet build step to ship there.
- Opening `/provenconnect/` directly lists connected sites and lets the user remove access.
- Not on the payment-to-usable path; no drive, editor or piece-metadata changes.
- Tests: `apps/provenstorage/test/provenconnect.test.ts` (origin/source checks, folder scoping, read-only, revoke,
  signature guard, challenge binding).
