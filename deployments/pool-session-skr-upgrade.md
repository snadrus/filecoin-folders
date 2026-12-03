# Pre-registered pool session key (installPoolSession): Calibration upgrade, PREPARED, not sent

Status (3 Dec 2026): the new implementation is deployed and verified on Calibration; **`upgradeTo` has NOT been sent and nothing is proposed to the Ledger** (approvals JSON untouched). Until the beacon moves, spares park the key with `prepareSession` and the first save waits ~60 s for the key to register after purchase; the worker and client already work against the current implementation.

| | |
|---|---|
| Beacon (UpgradeableBeacon) | `0xbF8D1Ff1c632E953c52Cc4a7CdFD81E17374D9fA`, owner = Ledger EOA `0xD62bD538bcEaB1284950E513f6Da796dD790642a` (not a Safe) |
| Current implementation (reclaim V3, no `installPoolSession`) | `0x42bEba4e9e4c1C1aa43135577B93FF3fe9Fc2852` |
| New implementation (V3 + `installPoolSession`) | `0xb74ddE8BE9ea18B1Bb3197920fe5D5f97126C4b6` (FACTORY `0x2288…A56D`, TREASURY = sponsor `0xEc476AB8366a22fCafa2B7559638FE10b44E0106`, both immutable, same as current) |
| Deploy tx | `0x70697b40321f807cf556dbaf5c8fbe0f3f56eb74222269bfa05e8f43ffb6bac3` (block 4299308, from non-sponsor throwaway Calibration key `0x764aCb6b…6007`) |
| Source | `contracts/src/LockedSignerAccountV3.sol` at commit 57462555 (unchanged since 564718f); Sourcify `exact_match`: https://repo.sourcify.dev/314159/0xb74ddE8BE9ea18B1Bb3197920fe5D5f97126C4b6 , Filfox: https://calibration.filfox.info/en/address/0xb74dde8be9ea18b1bb3197920fe5d5f97126c4b6 |
| Diff vs current impl | adds `installPoolSession(address,uint256)` (factory-admin only, unassigned spares only, expiry clamped to the account expiry, never via `execute`); `_installInitialSession` returns instead of reverting when the initial slot is already used. Storage layout unchanged. Runtime equals the compiled artifact (immutables masked). |

## The exact upgrade transaction (for the Ledger)

- chain id `314159`, from `0xD62bD538bcEaB1284950E513f6Da796dD790642a`, **to** `0xbF8D1Ff1c632E953c52Cc4a7CdFD81E17374D9fA`, **value** `0`
- **calldata** `0x3659cfe6000000000000000000000000b74dde8be9ea18b1bb3197920fe5d5f97126c4b6`
- decoded: `upgradeTo(address newImplementation)` selector `0x3659cfe6`, `newImplementation = 0xb74ddE8BE9ea18B1Bb3197920fe5D5f97126C4b6`
- Owner is an EOA, so there is no Safe tx or EIP-712 hash. The signed object is a plain EIP-1559 transaction.
- Preview (read-only; recomputes nonce, gas, fees and the hash the device shows): `pnpm --filter provenstorage exec tsx sponsor/pool-session-upgrade-preview.ts` (override `--nonce --gas --max-fee --priority` to match what the device shows).

Ledger display: the Ethereum app cannot decode `upgradeTo` on this beacon (no clear-signing descriptor), so the device shows the generic **blind-signing** screen with the unsigned-transaction hash (keccak256 of the `0x02…` unsigned tx), network `314159` and max fees, not the decoded function. There is no clear-sign path for this call; verifying means comparing that hash on the device with the preview script's `ledgerSighash` computed from the same nonce/gas/fee values (the fees move, so run the script with the device's values). Example at nonce 1, gas 9785238, maxFee 159587, priority 159467: `0xc186365c9423b8ae3a327632e1a9c57685cf92f31e9ef20385e816e2cff4903a`.

Verify after: `cast call 0xbF8D…D9fA "implementation()(address)"` returns `0xb74d…c4b6`; then the worker registers keys on spares automatically (`installPoolSession`; spares that only have a parked key are upgraded on the next cron tick).

## After the Ledger upgrade: the one step that flips the pool to 5

1. Confirm `cast call 0xbF8D1Ff1c632E953c52Cc4a7CdFD81E17374D9fA "implementation()(address)" --rpc-url https://api.calibration.node.glif.io/rpc/v1` returns `0xb74ddE8BE9ea18B1Bb3197920fe5D5f97126C4b6`.
2. Change `SPONSOR_POOL_PREREG_LIVE = "0"` to `"1"` in `apps/provenstorage/sponsor/wrangler.toml` (Calibration var, mainnet never reads it) and push; the `sponsor-worker` workflow deploys it. Do not flip it before step 1.

How the gate and this change fit (one rule, no duplicate logic): the gate's `isPrereg` is `poolSession.installed === "skr"`, which `registerPoolSession` sets only after a successful on-chain `installPoolSession`. Before the upgrade the simulation fails, spares are `parked`, and the gate's probe falls back to the base target (nothing retired). After the upgrade the cron also registers the existing parked spares with their same key, so the gate usually finds keyed spares at once (no probe build) and retires/fills as before.

## What changes for users

Before purchase the worker registers each spare's pre-built key on the SessionKeyRegistry (`installPoolSession`, 30-day key capped at the account expiry, refused below 2 h of life). Purchase hands over that already-registered key (claimed once, wrapped, never in the drive tree). The first save finds it registered and skips the ~60 s registration wait; no `addSessionKey` call and no passkey prompt.

## Tests

`contracts/test/LockedSignerAccountV3.t.sol` (pre-registered key live before and after assign with nonce 0, any-contract session calls, token/Pay/SKR still denied, admin/unassigned-only, expiry clamp and 2 h headroom, parked key upgraded), `contracts/test/ForkPoolSession.t.sol` (Calibration fork: the real beacon/factory/SessionKeyRegistry with the deployed implementation; `FORK_CALIBRATION=1 NEW_IMPL=0xb74d… forge test --match-path test/ForkPoolSession.t.sol`), `test/sponsor-backend.test.ts` ("detects installPoolSession …").
