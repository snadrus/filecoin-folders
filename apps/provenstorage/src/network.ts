import type { ChainChoice } from "./session.js";
export { readNetworkPreference, saveNetworkPreference, NETWORK_KEY, configuredNetwork } from "@provenstorage/sponsored-client";

export const REGISTRY_NOT_DEPLOYED = "Registry not deployed";

export function mainnetRegistryAddress(env: { VITE_FOLDER_REGISTRY_MAINNET?: string } = import.meta.env): string {
  return env.VITE_FOLDER_REGISTRY_MAINNET?.trim() ?? "";
}

export function registryReady(chain: ChainChoice, env: { VITE_FOLDER_REGISTRY_MAINNET?: string } = import.meta.env): boolean {
  if (chain !== "mainnet") return true;
  return mainnetRegistryAddress(env).length > 0;
}
