/**
 * ProvenDeploy contract status: one line per important contract, in Andy's words.
 *   Latest (id=0x…)                       on-chain id equals the intended id
 *   Needs update from id=0x… to id=0x…    on-chain id differs from the intended id
 *   Target unknown (id=0x…)               we read the id but record no intended id (external upgradeable proxies)
 * "id" is the implementation address for a beacon or ERC-1967 proxy, and the contract address for a plain contract.
 * Intended ids come from deployments/*.json; nothing here is guessed.
 */
import { getAddress, isAddress, type Address, type Hex } from "viem";
import mainnetAccount from "../../../../deployments/mainnet-account-v3.json";
import calibrationAccount from "../../../../deployments/calibration-account-v3.json";
import mainnetFactory from "../../../../deployments/mainnet-factory-v2.json";
import calibrationFactory from "../../../../deployments/calibration-factory-v2.json";
import mainnetRegistry from "../../../../deployments/mainnet-v2.json";
import calibrationRegistry from "../../../../deployments/calibration-v2.json";
import calibrationClub from "../../../../deployments/treclub-calibration.json";
import calibrationVault from "../../../../deployments/treclubvault-calibration.json";
import { FALLBACK_SPONSOR_CONFIG } from "@provenstorage/sponsored-client";
import { CHAINS } from "./core.js";
import type { ApprovalEntry } from "./approvals.js";

/** ERC-1967 implementation slot: keccak256("eip1967.proxy.implementation") - 1. */
export const ERC1967_IMPL_SLOT = "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc" as Hex;

/** How the page reads the on-chain id. */
export type IdSource = "beacon" | "erc1967" | "address";

export interface ContractSpec {
  key: string;
  label: string;
  purpose: string;
  address: Address;
  source: IdSource;
  /** Intended id. Absent = not tracked here (shown as Target unknown, never guessed). */
  intended?: Address;
  /** Where the intended id comes from, shown under the row. */
  intendedFrom?: string;
  external?: boolean;
  note?: string;
}

const A = (a: string) => getAddress(a);

/** The contracts operators need to see, per chain. */
export function importantContracts(chainId: number): ContractSpec[] {
  if (chainId === 314) {
    const pay = FALLBACK_SPONSOR_CONFIG.mainnet.allowlist;
    return [
      { key: "account-beacon", label: "Account beacon (LockedSignerAccount)", purpose: "every sponsored account's code; owner is the Ledger", address: A(mainnetAccount.beacon), source: "beacon", intended: A(mainnetAccount.implementation), intendedFrom: "deployments/mainnet-account-v3.json" },
      { key: "account-factory", label: "Account factory", purpose: "LockedSignerAccountBeaconFactory: creates and assigns accounts", address: A(mainnetFactory.address), source: "address", intended: A(mainnetFactory.address), intendedFrom: "deployments/mainnet-factory-v2.json" },
      { key: "folder-registry", label: "FolderRegistryV2", purpose: "ProvenStorage folder pointers (one head per Folder)", address: A(mainnetRegistry.address), source: "address", intended: A(mainnetRegistry.address), intendedFrom: "deployments/mainnet-v2.json" },
      { key: "session-key-registry", label: "SessionKeyRegistry", purpose: "Filecoin Pay session keys (canonical)", address: A(CHAINS[314]!.known.SessionKeyRegistry!), source: "address", intended: A(CHAINS[314]!.known.SessionKeyRegistry!), intendedFrom: "@filoz/synapse-core", external: true },
      { key: "filecoin-pay", label: "Filecoin Pay", purpose: "payment rails (FilOz)", address: A(pay.pay), source: "address", intended: A(pay.pay), intendedFrom: "sponsor allowlist", external: true },
      { key: "fwss", label: "FilecoinWarmStorageService", purpose: "storage service proxy (FilOz)", address: A(pay.fwss), source: "erc1967", external: true },
      { key: "usdfc", label: "USDFC", purpose: "payment token proxy", address: A(pay.token), source: "erc1967", external: true },
    ];
  }
  if (chainId === 314159) {
    const pay = FALLBACK_SPONSOR_CONFIG.calibration.allowlist;
    return [
      { key: "account-beacon", label: "Account beacon (LockedSignerAccount)", purpose: "every sponsored account's code; owner is the Ledger", address: A(calibrationAccount.beacon), source: "beacon", intended: A(calibrationAccount.implementation), intendedFrom: "deployments/calibration-account-v3.json", note: "This target has reclaim but not installPoolSession; a later build may replace it (deployments/pool-session-skr-upgrade.md)." },
      { key: "account-factory", label: "Account factory", purpose: "LockedSignerAccountBeaconFactory: creates and assigns accounts", address: A(calibrationFactory.address), source: "address", intended: A(calibrationFactory.address), intendedFrom: "deployments/calibration-factory-v2.json" },
      { key: "folder-registry", label: "FolderRegistryV2", purpose: "ProvenStorage folder pointers (one head per Folder)", address: A(calibrationRegistry.address), source: "address", intended: A(calibrationRegistry.address), intendedFrom: "deployments/calibration-v2.json" },
      { key: "provenclub", label: "TreClub", purpose: "on-chain groups", address: A(calibrationClub.address), source: "address", intended: A(calibrationClub.address), intendedFrom: "deployments/treclub-calibration.json" },
      { key: "treclub-vault", label: "TreClubVault", purpose: "shared private folders for TreClub", address: A(calibrationVault.address), source: "address", intended: A(calibrationVault.address), intendedFrom: "deployments/treclubvault-calibration.json" },
      { key: "session-key-registry", label: "SessionKeyRegistry", purpose: "Filecoin Pay session keys (canonical)", address: A(CHAINS[314159]!.known.SessionKeyRegistry!), source: "address", intended: A(CHAINS[314159]!.known.SessionKeyRegistry!), intendedFrom: "@filoz/synapse-core", external: true },
      { key: "filecoin-pay", label: "Filecoin Pay", purpose: "payment rails (FilOz)", address: A(pay.pay), source: "address", intended: A(pay.pay), intendedFrom: "sponsor allowlist", external: true },
      { key: "fwss", label: "FilecoinWarmStorageService", purpose: "storage service proxy (FilOz)", address: A(pay.fwss), source: "erc1967", external: true },
      { key: "usdfc", label: "USDFC", purpose: "payment token proxy", address: A(pay.token), source: "erc1967", external: true },
    ];
  }
  return [];
}

export type StatusLine =
  | { kind: "checking" }
  | { kind: "latest"; id: Address }
  | { kind: "needs-update"; from: Address; to: Address }
  | { kind: "unknown-target"; id: Address }
  | { kind: "missing"; to?: Address }
  | { kind: "error"; message: string };

/** Address held in a 32-byte storage word, or null for an empty slot. */
export function addressFromSlot(word: Hex | undefined | null): Address | null {
  if (!word || word === "0x" || BigInt(word) === 0n) return null;
  return getAddress(`0x${word.slice(-40)}`);
}

/** Compare the on-chain id with the intended one. `current` null means no code / empty slot. */
export function statusLine(current: string | null | undefined, intended?: string): StatusLine {
  if (current === undefined) return { kind: "checking" };
  if (current === null || !isAddress(current)) return { kind: "missing", ...(intended ? { to: getAddress(intended) } : {}) };
  const id = getAddress(current);
  if (!intended) return { kind: "unknown-target", id };
  const to = getAddress(intended);
  return id === to ? { kind: "latest", id } : { kind: "needs-update", from: id, to };
}

/** Andy's wording, full checksummed ids. */
export function statusText(line: StatusLine): string {
  switch (line.kind) {
    case "checking":
      return "Checking…";
    case "latest":
      return `Latest (id=${line.id})`;
    case "needs-update":
      return `Needs update from id=${line.from} to id=${line.to}`;
    case "unknown-target":
      return `Target unknown (id=${line.id}); no intended id recorded here`;
    case "missing":
      return line.to ? `Missing: no code on chain (expected id=${line.to})` : "Missing: no code on chain";
    case "error":
      return `Could not read: ${line.message}`;
  }
}

/** Catalog entry that would move a beacon/proxy to `to` (an upgradeTo whose post-check is implementation() == to). */
export function approvalFor(entries: ApprovalEntry[], spec: ContractSpec, to: Address): ApprovalEntry | undefined {
  return entries.find(
    (e) =>
      isAddress(e.target) &&
      getAddress(e.target) === spec.address &&
      /^implementation\(\)/.test(e.check.signature.trim()) &&
      isAddress(e.check.equals) &&
      getAddress(e.check.equals) === to &&
      (e.status ?? "pending") === "pending",
  );
}
