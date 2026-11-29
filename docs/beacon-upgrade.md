# Upgrading the account beacon

## V3 (pending: Ledger must sign)

Prefer signing from [TreDeploy Approvals](https://fifolders.scionbase.ai/tredeploy/#approvals) (see `apps/trefolders/README.md`, `deployments/pending-approvals-<network>.json`). The checked-in mainnet `upgradeTo(0x9AAa…c8ee)` entry is superseded: that implementation's TREASURY is the f1 recovery id, and a reclaim-enabled V3 (TREASURY = sponsor) must be deployed first.

`LockedSignerAccountV3` closes audit C1 and H3: no direct SessionKeyRegistry login by owner or session keys (an SP
signer could otherwise bill Filecoin Pay), datasets only via `requestDataSet` at FWSS-approved providers, and an
immutable treasury. Pre-launch (t142u/t143u), the factory admin or the beacon owner may `sweep` spare, retired, and
assigned accounts to that treasury; passkey owners and session keys still cannot withdraw or redirect funds. Storage
layout is unchanged from V2. The constructor takes
**two** args: `(factory, treasury)`. Implementations are deployed by the `deploy-v3-impl` workflow (one sponsor-key
tx; it never touches the beacon) and recorded in `deployments/<network>-account-v3.json`. `deploy-v3-impl` defaults
`TREASURY` to the factory admin (sponsor). On mainnet do not upgrade to `0x9AAa8b22…c8ee` (TREASURY is the f1 id
`0xFf00…399a90`); wait for a new implementation with `V3_TREASURY=0xa69A4eF204eA951976bd6bDaCbd932Bbd18B08Db`.

The Ledger `0xD62bD538bcEaB1284950E513f6Da796dD790642a` has 0 FIL on both networks: fund it with a little FIL first.

### Calibration (reclaim-enabled implementation deployed; Ledger must still sign upgradeTo)

| | |
|---|---|
| Beacon | `0xbF8D1Ff1c632E953c52Cc4a7CdFD81E17374D9fA` |
| Current implementation (V2) | `0xb7eb10755792992471a60ff91F1D7AdADF0D69CB` |
| Reclaim-enabled V3 | `0x42bEba4e9e4c1C1aa43135577B93FF3fe9Fc2852` (treasury = sponsor `0xEc476AB8366a22fCafa2B7559638FE10b44E0106`) |
| Superseded earlier V3 | `0xDa69D34F28C952e18EA7d21Cb54F1138a22d1e9d` (do not upgrade to this) |
| Calldata | `0x3659cfe600000000000000000000000042beba4e9e4c1c1aa43135577b93ff3fe9fc2852` |
| Deploy tx | `0xde22c78bfc3191545e848e58ba8bb67ae1a2d235cc0ccd9abc0e3a991dff1401` (29 Nov 2026, 9:57 AM CT) |

Sign from [TreDeploy Approvals](https://cal.scionbase.ai/tredeploy/#approvals) or:

```sh
cast send 0xbF8D1Ff1c632E953c52Cc4a7CdFD81E17374D9fA "upgradeTo(address)" 0x42bEba4e9e4c1C1aa43135577B93FF3fe9Fc2852 \
  --rpc-url https://api.calibration.node.glif.io/rpc/v1 --chain 314159 \
  --ledger --from 0xD62bD538bcEaB1284950E513f6Da796dD790642a
```

### Mainnet

Do not deploy or upgrade on mainnet until Andy approves. The already-deployed `0x9AAa8b22…c8ee` has the wrong
TREASURY and is marked superseded on TreDeploy Approvals. After approval, run `deploy-v3-impl` with
`V3_TREASURY=0xa69A4eF204eA951976bd6bDaCbd932Bbd18B08Db` (the sponsor; also the script default), commit
`deployments/mainnet-account-v3.json`, and add the Ledger `upgradeTo` plus spare `sweep` calls to
`deployments/pending-approvals-mainnet.json`. A fresh implementation deploy is about 183M gas,
~0.00004–0.00012 FIL (sponsor holds ~0.115 FIL). Then from the Ledger on chain 314 (or TreDeploy Approvals):

```sh
cast send 0xcF97b581b8e6045173eeA187AbBAF87547e19EC1 "upgradeTo(address)" "$V3_IMPL" \
  --rpc-url https://api.node.glif.io/rpc/v1 --chain 314 \
  --ledger --from 0xD62bD538bcEaB1284950E513f6Da796dD790642a
```

(current mainnet implementation: `0xba3d86201E6BA12267de3059dBD25544DAc00627`)

### Verify

`cast call <beacon> "implementation()(address)"` must return the V3 address, and
`cast call <V3> "TREASURY()(address)"` the intended treasury. Do Calibration first and re-run the live e2e.

---

# V2 reference

The Calibration (and, after mainnet deploy, mainnet) UpgradeableBeacon is owned by Andy's Ledger Ethereum address:

`0xD62bD538bcEaB1284950E513f6Da796dD790642a`

That address is an EOA (empty code, not an `0xff` f1 masked-ID). There is no timelock: `upgradeTo` takes effect on inclusion. After the Calibration handover, the sponsor-key workflow `upgrade-v2-beacon-calibration` will refuse to send, because the sponsor is no longer the owner.

Do not transfer beacon ownership to the f1 recovery masked-ID; it cannot sign EVM transactions.

## Calibration addresses

| | |
|---|---|
| Chain ID | `314159` |
| RPC | `https://api.calibration.node.glif.io/rpc/v1` |
| Factory | `0x228867301f1f0EaF75b5d7af62F3c44e1796A56D` |
| Beacon | `0xbF8D1Ff1c632E953c52Cc4a7CdFD81E17374D9fA` |

Confirm the live implementation before upgrading:

```sh
cast call 0xbF8D1Ff1c632E953c52Cc4a7CdFD81E17374D9fA "implementation()(address)" \
  --rpc-url https://api.calibration.node.glif.io/rpc/v1
cast call 0xbF8D1Ff1c632E953c52Cc4a7CdFD81E17374D9fA "owner()(address)" \
  --rpc-url https://api.calibration.node.glif.io/rpc/v1
```

The Ledger needs a little Calibration FIL for gas (`eth_getBalance` was 0 at handover).

## 1. Deploy a new implementation

`LockedSignerAccountV2`'s constructor takes the factory address. Anyone can deploy a new implementation; accounts do not change until the beacon points at it.

```sh
forge create contracts/src/LockedSignerAccountV2.sol:LockedSignerAccountV2 \
  --rpc-url https://api.calibration.node.glif.io/rpc/v1 \
  --constructor-args 0x228867301f1f0EaF75b5d7af62F3c44e1796A56D
```

Record the deployed address (`NEW_IMPL`). It must have contract code (`cast code $NEW_IMPL` is not `0x`).

## 2. Call `upgradeTo` from the Ledger

On Calibration, as `0xD62bD538bcEaB1284950E513f6Da796dD790642a`, call the beacon:

- To: `0xbF8D1Ff1c632E953c52Cc4a7CdFD81E17374D9fA`
- Function: `upgradeTo(address newImplementation)` (selector `0x3659cfe6`)
- Argument: `NEW_IMPL`

With Foundry and a Ledger (use the Ethereum derivation path that yields `0xD62b…642a`):

```sh
cast send 0xbF8D1Ff1c632E953c52Cc4a7CdFD81E17374D9fA \
  "upgradeTo(address)" "$NEW_IMPL" \
  --rpc-url https://api.calibration.node.glif.io/rpc/v1 \
  --chain 314159 \
  --ledger \
  --from 0xD62bD538bcEaB1284950E513f6Da796dD790642a
```

Alternatively, connect the Ledger through MetaMask, Rabby, or Remix to Calibration (chain ID 314159) and send the same `upgradeTo(NEW_IMPL)` call.

## 3. Verify

```sh
cast call 0xbF8D1Ff1c632E953c52Cc4a7CdFD81E17374D9fA "implementation()(address)" \
  --rpc-url https://api.calibration.node.glif.io/rpc/v1
```

The result must equal `NEW_IMPL`. Filecoin RPCs can lag one head after inclusion; poll if it still shows the previous implementation.

## Mainnet

`deployments/beacon-owner.json` records this Ledger as `intendedBeaconOwner`. `deploy-v2.ts` transfers UpgradeableBeacon ownership to it immediately after a mainnet v2 factory deploy. Use the mainnet factory and beacon addresses from `deployments/mainnet-factory-v2.json` once that file exists; the `upgradeTo` call is the same, on chain ID `314`.
