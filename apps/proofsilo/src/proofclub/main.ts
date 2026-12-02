import "../stale-chunks.js";
import "@fontsource/roboto/400.css";
import "@fontsource/roboto/500.css";
import "./proofclub.css";
import { configuredNetwork } from "@proofsilo/sponsored-client";
import { getAddress } from "viem";
import { ClubPage } from "./page.js";

const root = document.querySelector<HTMLElement>("#proofclub-app");
if (!root) throw new Error("missing #proofclub-app");

const CALIBRATION_TRECLUB = "0x412B9363019591588073B3489CB09d28d2a55A03";

function proofclubTarget(): { kind: "mock" | "coming-soon" | "live"; address: string; chain: "calibration" | "mainnet" } {
  const env = import.meta.env;
  const chain = configuredNetwork() ?? "calibration";
  const localAddress = env.VITE_PROOFCLUB_ADDRESS_LOCAL || env.VITE_TRECLUB_ADDRESS_LOCAL;
  if (localAddress) return { kind: "live", address: localAddress, chain };
  if (env.VITE_E2E === "1") {
    const address = chain === "mainnet" ? ((env.VITE_PROOFCLUB_ADDRESS_MAINNET || env.VITE_TRECLUB_ADDRESS_MAINNET) || "") : ((env.VITE_PROOFCLUB_ADDRESS_CALIBRATION || env.VITE_TRECLUB_ADDRESS_CALIBRATION) || "");
    return address ? { kind: "live", address, chain } : { kind: "mock", address: "", chain };
  }
  if (chain === "mainnet") {
    const address = (env.VITE_PROOFCLUB_ADDRESS_MAINNET || env.VITE_TRECLUB_ADDRESS_MAINNET) || "";
    return address ? { kind: "live", address, chain } : { kind: "coming-soon", address: "", chain };
  }
  return { kind: "live", address: (env.VITE_PROOFCLUB_ADDRESS_CALIBRATION || env.VITE_TRECLUB_ADDRESS_CALIBRATION) || CALIBRATION_TRECLUB, chain };
}

async function boot(): Promise<void> {
  const located = proofclubTarget();
  if (located.kind === "coming-soon") {
    root!.innerHTML = `<div class="wrap"><a class="back" href="../">← ProofSilo</a><h1>ProofClub</h1><p class="lede" data-testid="proofclub-coming-soon">ProofClub is coming soon on Filecoin mainnet.</p></div>`;
    return;
  }
  if (located.kind === "mock") {
    const { createMockClubIO } = await import("./mock-io.js");
    await new ClubPage(root!, createMockClubIO()).start();
    return;
  }
  const env = import.meta.env;
  const { createLiveClubIO } = await import("./live-io.js");
  const local = !!(env.VITE_PROOFCLUB_RPC || env.VITE_TRECLUB_RPC);
  const io = createLiveClubIO(getAddress(located.address), (env.VITE_PROOFCLUB_RPC || env.VITE_TRECLUB_RPC) || undefined, (env.VITE_PROOFCLUB_CHAIN_ID || env.VITE_TRECLUB_CHAIN_ID) ? Number((env.VITE_PROOFCLUB_CHAIN_ID || env.VITE_TRECLUB_CHAIN_ID)) : located.chain === "mainnet" ? 314 : 314159);
  const resolve = local || env.VITE_E2E === "1" ? undefined : (await import("../person.js")).resolvePerson;
  await new ClubPage(root!, io, { resolve: resolve ? (a) => resolve(a, located.chain) : undefined }).start();
}

void boot().catch((error) => {
  console.error("proofclub boot", error);
  root.textContent = "ProofClub could not start. Reload to try again.";
});
