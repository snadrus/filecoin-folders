import "../stale-chunks.js";
import "@fontsource/roboto/400.css";
import "@fontsource/roboto/500.css";
import "../provenclub/provenclub.css";
import "./provendeploy.css";
import { DeployPage } from "./page.js";
import { configuredNetwork } from "@provenstorage/sponsored-client";
import { walletConnectConfig } from "../wallets.js";

const root = document.querySelector<HTMLElement>("#provendeploy-app");
if (!root) throw new Error("missing #provendeploy-app");
const walletConnect = async () => {
  const { EthereumProvider } = await import("@walletconnect/ethereum-provider");
  const network = configuredNetwork() ?? "calibration";
      const p = await EthereumProvider.init({ ...walletConnectConfig(location.origin, network) } as never);
  await p.connect();
  return p as never;
};
void new DeployPage(root, { walletConnect }).start().catch((e) => {
  console.error("provendeploy", e);
  root.textContent = "ProvenDeploy could not start. Reload to try again.";
});
