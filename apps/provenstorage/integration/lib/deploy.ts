// Deploy ProvenStorage' contracts onto a running FOC devnet, the same way Calibration/mainnet were set up:
// FolderRegistryV2, the LockedSignerAccount beacon factory (sponsor = admin), the beacon handed to a "Ledger" key,
// then the V3 implementation deployed by the sponsor and switched in by the Ledger's upgradeTo (no timelock).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { encodeDeployData, encodeFunctionData, getAddress, parseAbi, type Address, type Hex } from "viem";
import { deploy, freshKey, loadDevnet, reclaim, send } from "./devnet.js";

const OUT = new URL("../../../../contracts/out/", import.meta.url);
export const STATE_DIR = process.env.DEVNET_STATE_DIR ?? join(tmpdir(), "provenstorage-devnet");
export const STATE_FILE = join(STATE_DIR, "deploy.json");

function artifact(file: string, name: string): { abi: unknown[]; bytecode: Hex } {
  const json = JSON.parse(readFileSync(new URL(`${file}/${name}.json`, OUT), "utf8"));
  return { abi: json.abi, bytecode: json.bytecode.object };
}

export const beaconAbi = parseAbi(["function owner() view returns (address)", "function implementation() view returns (address)", "function upgradeTo(address)", "function transferOwnership(address)"]);
export const factoryAbi = parseAbi([
  "function beacon() view returns (address)",
  "function implementation() view returns (address)",
  "function admin() view returns (address)",
  "function treasury() view returns (address)",
  "function isAccount(address) view returns (bool)",
  "function create(address owner, bytes32 qx, bytes32 qy, uint256 salt, uint256 sessionExpiry) returns (address)",
  "function predict(address owner, bytes32 qx, bytes32 qy, uint256 salt, uint256 sessionExpiry) view returns (address)",
  "function PAY() view returns (address)",
  "function TOKEN() view returns (address)",
  "function SKR() view returns (address)",
  "function FWSS() view returns (address)",
]);

export interface DeployState {
  chainId: number;
  rpc: string;
  sponsorKey: Hex;
  sponsor: Address;
  ledgerKey: Hex;
  ledger: Address;
  treasury: Address;
  registry: Address;
  factory: Address;
  beacon: Address;
  implV2: Address;
  implV3: Address;
  upgradeTx: Hex;
  providerId: string;
  deployedAt: string;
}

export function readState(): DeployState {
  return JSON.parse(readFileSync(STATE_FILE, "utf8")) as DeployState;
}

export async function deployAll(): Promise<DeployState> {
  const dn = loadDevnet();
  const provider = dn.providers.find((p) => p.approved) ?? dn.providers[0];
  if (!provider) throw new Error("devnet has no PDP provider");
  if (existsSync(STATE_FILE)) {
    const previous = readState();
    for (const key of [previous.sponsorKey, previous.ledgerKey]) await reclaim(key);
  }
  const sponsor = await freshKey({ fil: "100", usdfc: "100000" });
  const ledger = await freshKey({ fil: "5" });
  const treasury = (await freshKey()).address;

  const registryArt = artifact("FolderRegistryV2.sol", "FolderRegistryV2");
  const registry = await deploy(ledger.key, encodeDeployData({ abi: registryArt.abi, bytecode: registryArt.bytecode, args: [ledger.address, dn.contracts.skr] }) as Hex);

  const factoryArt = artifact("LockedSignerAccountV2.sol", "LockedSignerAccountBeaconFactory");
  const factory = await deploy(sponsor.key, encodeDeployData({ abi: factoryArt.abi, bytecode: factoryArt.bytecode, args: [dn.contracts.fwss, registry, sponsor.address, treasury] }) as Hex);
  const read = (fn: "beacon" | "implementation") => dn.pub.readContract({ address: factory, abi: factoryAbi, functionName: fn }) as Promise<Address>;
  const beacon = getAddress(await read("beacon"));
  const implV2 = getAddress(await read("implementation"));
  // Hand the beacon to the Ledger key right away (deploy-v2.ts does the same with deployments/beacon-owner.json).
  await send(sponsor.key, beacon, encodeFunctionData({ abi: beaconAbi, functionName: "transferOwnership", args: [ledger.address] }));

  const v3Art = artifact("LockedSignerAccountV3.sol", "LockedSignerAccountV3");
  const implV3 = await deploy(sponsor.key, encodeDeployData({ abi: v3Art.abi, bytecode: v3Art.bytecode, args: [factory, treasury] }) as Hex);
  const upgradeTx = await send(ledger.key, beacon, encodeFunctionData({ abi: beaconAbi, functionName: "upgradeTo", args: [implV3] }));

  const state: DeployState = {
    chainId: dn.chainId,
    rpc: dn.rpc,
    sponsorKey: sponsor.key,
    sponsor: sponsor.address,
    ledgerKey: ledger.key,
    ledger: ledger.address,
    treasury,
    registry,
    factory,
    beacon,
    implV2,
    implV3,
    upgradeTx,
    providerId: provider.id.toString(),
    deployedAt: new Date().toISOString(),
  };
  mkdirSync(STATE_DIR, { recursive: true, mode: 0o700 });
  writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), { mode: 0o600 });
  return state;
}
