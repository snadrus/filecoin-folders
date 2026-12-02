// Vitest global setup: deploy a fresh set of ProvenStorage contracts on the devnet once per run.
import { devnetAvailable, DEVNET_INFO } from "./lib/devnet.js";
import { deployAll, STATE_FILE } from "./lib/deploy.js";

export default async function setup(): Promise<void> {
  if (!devnetAvailable()) {
    console.warn(`[devnet] ${DEVNET_INFO} not found: start foc-devnet first (see integration/README.md). Every devnet test will be skipped.`);
    return;
  }
  const t0 = Date.now();
  const state = await deployAll();
  console.log(`[devnet] contracts deployed in ${Math.round((Date.now() - t0) / 1000)} s: factory ${state.factory}, beacon ${state.beacon} (owner ${state.ledger}), registry ${state.registry}, provider ${state.providerId}; state ${STATE_FILE}`);
}
