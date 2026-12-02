# ProvenStorage integration tests on FOC devnet

Checks the behaviors in [`docs/requirements.md`](../../../docs/requirements.md) end to end against a local Filecoin
Onchain Cloud devnet ([FilOzone/foc-devnet](https://github.com/FilOzone/foc-devnet): Lotus + Curio + FWSS, Filecoin
Pay, PDPVerifier, SessionKeyRegistry, MockUSDFC). Each test title starts with the requirement IDs it proves; the run ends
with a per-requirement PASS / FAIL / XFAIL table (also written to `/tmp/provenstorage-devnet/requirements-report.json`).

What runs:
- **Contracts**: every run deploys fresh FolderRegistryV2, the V2 beacon factory and a V3 implementation (beacon owned by a
  separate "Ledger" key that performs the upgrade, as in production).
- **Sponsor**: the real `sponsor/` code (Node host) in-process, pointed at the devnet chain, with Stripe in local fake
  mode and HMAC-signed webhooks.
- **Clients**: software passkeys (P-256 WebAuthn), session keys, `fil-folders` volumes and the app's private-folder code
  uploading to the devnet Curio providers.

All keys are throwaway devnet keys funded from the devnet's USER_3 and MockUSDFC's open `mint`; they live only in
`/tmp/provenstorage-devnet/deploy.json` (mode 0600) and are never printed. No Calibration or mainnet funds are used.

## Run

```sh
# once: foc-devnet (needs Docker, ~8 CPU / 16 GB RAM, ~45 min first build)
git clone https://github.com/FilOzone/foc-devnet && cd foc-devnet
cargo build --release
./target/release/foc-devnet init && ./target/release/foc-devnet build lotus && ./target/release/foc-devnet build curio
echo "127.0.0.1 host.docker.internal" | sudo tee -a /etc/hosts
./target/release/foc-devnet start --parallel        # writes ~/.foc-devnet/state/latest/devnet-info.json

# every time (repo root)
pnpm test:devnet          # forge build + package builds + the suite
# or, after a build: cd apps/provenstorage && pnpm test:devnet
```

`DEVNET_INFO=/path/to/devnet-info.json` points at another devnet. Without a devnet the suite skips (exit 0) and every
row reads SKIP.

Troubleshooting: if Lotus stalls after "started ChainNotify channel" and `foc-devnet start` times out waiting for the
miner API file, the containers have no internet (drand). With a hand-started `dockerd` the per-run bridge networks can
miss their NAT rules; add `iptables -I FORWARD -s 172.16.0.0/12 -j ACCEPT` and
`iptables -t nat -A POSTROUTING -s 172.16.0.0/12 ! -d 172.16.0.0/12 -j MASQUERADE` (and the same with `iptables-legacy`
if both backends are loaded), then `foc-devnet stop && foc-devnet start`.

If startup fails at the pdptool check with `Failed to store piece data` / `couldn't find a suitable path for a
sector`, the disk holding `~/.foc-devnet` has less than ~64 GiB free (Curio reserves a full 64 GiB sector per PDP
piece). Move `~/.foc-devnet` to a disk with more room (a symlink is fine) and start again.

## CI

Not in GitHub Actions: foc-devnet's own CI needs a self-hosted 4xlarge runner and ~100 minutes (Lotus/Curio builds,
proof parameters), which does not fit hosted runners. Run it manually before contract or sponsor releases; the unit
suites (`pnpm test`) still run everywhere.

## Expected failures

A test marked `it.fails` documents a real bug that is not fixed yet; its comment names the owner and the repro. It shows
as XFAIL in the table and turns into a failure (so someone removes the marker) once the bug is fixed.
