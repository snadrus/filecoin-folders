// Read-only preview of the Calibration beacon upgrade that adds installPoolSession (no signing, no sending, no secrets).
//   tsx apps/provenstorage/sponsor/pool-session-upgrade-preview.ts [--nonce N --gas G --max-fee WEI --priority WEI]
// Prints the exact tx (to, value, calldata), the decoded fields, on-chain checks, and the hash the Ledger Ethereum app
// shows (blind-sign screen) for that unsigned EIP-1559 transaction, so it can be compared on the device.
import { createPublicClient, decodeFunctionData, encodeFunctionData, getAddress, http, keccak256, parseAbi, serializeTransaction, type Address } from "viem";

const RPC = "https://api.calibration.node.glif.io/rpc/v1";
const CHAIN_ID = 314159;
const BEACON = getAddress("0xbF8D1Ff1c632E953c52Cc4a7CdFD81E17374D9fA");
const LEDGER = getAddress("0xD62bD538bcEaB1284950E513f6Da796dD790642a");
const NEW_IMPL = getAddress("0xb74ddE8BE9ea18B1Bb3197920fe5D5f97126C4b6");
const abi = parseAbi(["function upgradeTo(address newImplementation)", "function implementation() view returns (address)", "function owner() view returns (address)"]);
const implAbi = parseAbi(["function TREASURY() view returns (address)", "function FACTORY() view returns (address)"]);
const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};

const pub = createPublicClient({ transport: http(RPC) });
const data = encodeFunctionData({ abi, functionName: "upgradeTo", args: [NEW_IMPL] });
const decoded = decodeFunctionData({ abi, data });
const [current, owner, treasury, factory, newCode] = await Promise.all([
  pub.readContract({ address: BEACON, abi, functionName: "implementation" }),
  pub.readContract({ address: BEACON, abi, functionName: "owner" }),
  pub.readContract({ address: NEW_IMPL, abi: implAbi, functionName: "TREASURY" }),
  pub.readContract({ address: NEW_IMPL, abi: implAbi, functionName: "FACTORY" }),
  pub.getCode({ address: NEW_IMPL }),
]);
const nonce = BigInt(arg("nonce") ?? (await pub.getTransactionCount({ address: LEDGER })));
const gas = BigInt(arg("gas") ?? (await pub.estimateGas({ account: LEDGER, to: BEACON, data })));
const fees = await pub.estimateFeesPerGas();
const maxFeePerGas = BigInt(arg("max-fee") ?? fees.maxFeePerGas);
const maxPriorityFeePerGas = BigInt(arg("priority") ?? fees.maxPriorityFeePerGas);
const unsigned = serializeTransaction({ type: "eip1559", chainId: CHAIN_ID, nonce: Number(nonce), to: BEACON, value: 0n, data, gas, maxFeePerGas, maxPriorityFeePerGas });
console.log(
  JSON.stringify(
    {
      tx: { chainId: CHAIN_ID, from: LEDGER, to: BEACON, value: "0", data, nonce: String(nonce), gas: String(gas), maxFeePerGas: String(maxFeePerGas), maxPriorityFeePerGas: String(maxPriorityFeePerGas) },
      decoded: { function: "upgradeTo(address newImplementation)", selector: data.slice(0, 10), newImplementation: decoded.args[0] as Address },
      unsignedEip1559: unsigned,
      ledgerSighash: keccak256(unsigned),
      onChain: { beaconOwnerIsLedger: owner === LEDGER, currentImplementation: current, newImplementationHasCode: Boolean(newCode && newCode !== "0x"), newTREASURY: treasury, newFACTORY: factory },
    },
    null,
    2,
  ),
);
