import { describe, expect, it } from "vitest";
import {
  abiForCall,
  approvalWarnings,
  canSign,
  catalogForChain,
  checkHolds,
  decodeApprovalCall,
  decodeCheckResult,
  displayStatus,
  encodeCheckCall,
  expectedOwnerOf,
  explorerTxUrl,
  parseCheckAbi,
  validateCatalog,
  valueWei,
  type ApprovalEntry,
} from "../src/tredeploy/approvals.js";
import { encodeFunctionData, encodeFunctionResult, getAddress, toFunctionSelector } from "viem";

const SEED_CALLDATA = "0x3659cfe60000000000000000000000009aaa8b22d437130970e28e58bcefbaffca83c8ee";
const IMPL = "0x9AAa8b22d437130970E28e58bCeFBaFfCA83c8ee";
const BEACON = "0xcF97b581b8e6045173eeA187AbBAF87547e19EC1";
const OWNER = "0xD62bD538bcEaB1284950E513f6Da796dD790642a";

describe("tredeploy approvals", () => {
  it("loads the checked-in mainnet catalog and decodes the seeded upgradeTo", () => {
    const catalog = catalogForChain(314);
    expect(validateCatalog(catalog)).toEqual([]);
    expect(expectedOwnerOf(catalog)).toBe(getAddress(OWNER));
    expect(catalog.entries).toHaveLength(1);
    const entry = catalog.entries[0]!;
    expect(entry.target).toBe(BEACON);
    expect(entry.calldata).toBe(SEED_CALLDATA);
    expect(entry.status).toBe("superseded");
    expect(entry.statusNote).toMatch(/reclaim-enabled V3/i);
    const decoded = decodeApprovalCall(entry);
    expect(decoded.name).toBe("upgradeTo");
    expect(decoded.args).toEqual([{ name: "newImplementation", type: "address", value: IMPL }]);
    expect(toFunctionSelector(abiForCall(entry))).toBe("0x3659cfe6");
  });

  it("loads the checked-in calibration catalog and decodes upgradeTo of the reclaim-enabled V3", () => {
    const catalog = catalogForChain(314159);
    expect(validateCatalog(catalog)).toEqual([]);
    expect(expectedOwnerOf(catalog)).toBe(getAddress(OWNER));
    expect(catalog.entries).toHaveLength(1);
    const entry = catalog.entries[0]!;
    expect(entry.target).toBe("0xbF8D1Ff1c632E953c52Cc4a7CdFD81E17374D9fA");
    expect(entry.status).toBe("pending");
    const impl = "0x42bEba4e9e4c1C1aa43135577B93FF3fe9Fc2852";
    const decoded = decodeApprovalCall(entry);
    expect(decoded.name).toBe("upgradeTo");
    expect(decoded.args).toEqual([{ name: "newImplementation", type: "address", value: impl }]);
    expect(entry.check.equals).toBe(impl);
  });

  it("decodes a reclaim call from the entry abi so later owner reclaim approvals need only a JSON edit", () => {
    const token = "0x80B98d3aa09ffff255c3ba4A241111Ff1262F045";
    const data = encodeFunctionData({
      abi: [parseCheckAbi("reclaim(address token, uint256 amount)")],
      functionName: "reclaim",
      args: [token, 10n ** 18n],
    });
    const decoded = decodeApprovalCall({ abi: "reclaim(address token, uint256 amount)", calldata: data });
    expect(decoded.name).toBe("reclaim");
    expect(decoded.args).toEqual([
      { name: "token", type: "address", value: token },
      { name: "amount", type: "uint256", value: (10n ** 18n).toString() },
    ]);
  });

  it("compares post-check results for addresses and marks done vs superseded", () => {
    expect(checkHolds(IMPL.toLowerCase(), IMPL)).toBe(true);
    expect(checkHolds("0xba3d86201E6BA12267de3059dBD25544DAc00627", IMPL)).toBe(false);
    expect(checkHolds("1", "01")).toBe(true);
    const entry = catalogForChain(314).entries[0]!;
    expect(displayStatus(entry, true)).toBe("done");
    expect(displayStatus(entry, false)).toBe("superseded");
    expect(displayStatus({ ...entry, status: "pending" }, false)).toBe("pending");
    expect(displayStatus({ ...entry, status: "pending" }, true)).toBe("done");
  });

  it("encodes and decodes the implementation() post-check", () => {
    const encoded = encodeCheckCall({ signature: "implementation()(address)", equals: IMPL }, BEACON);
    expect(encoded.to).toBe(getAddress(BEACON));
    expect(encoded.data).toBe(toFunctionSelector("implementation()"));
    const result = encodeFunctionResult({
      abi: [{ type: "function", name: "implementation", inputs: [], outputs: [{ type: "address" }], stateMutability: "view" }],
      functionName: "implementation",
      result: IMPL,
    });
    expect(decodeCheckResult(encoded.abi, result)).toBe(IMPL);
  });

  it("warns on a wrong account or chain and only allows Sign for the owner on the right chain when pending", () => {
    const entry = { ...catalogForChain(314).entries[0]!, status: "pending" as const };
    expect(approvalWarnings({ account: null, walletChainId: 314, entry, expectedOwner: OWNER }).join(" ")).toMatch(/Connect the owner Ledger/);
    expect(approvalWarnings({ account: "0x1111111111111111111111111111111111111111", walletChainId: 314159, entry, expectedOwner: OWNER })).toHaveLength(2);
    expect(canSign({ entry, holds: false, account: OWNER, walletChainId: 314, expectedOwner: OWNER })).toBe(true);
    expect(canSign({ entry, holds: true, account: OWNER, walletChainId: 314, expectedOwner: OWNER })).toBe(false);
    expect(canSign({ entry: catalogForChain(314).entries[0]!, holds: false, account: OWNER, walletChainId: 314, expectedOwner: OWNER })).toBe(false);
    expect(valueWei("0")).toBe(0n);
    expect(explorerTxUrl("https://filfox.info/en/address/", "0xabc")).toBe("https://filfox.info/en/message/0xabc");
    expect(validateCatalog(catalogForChain(314159))).toEqual([]);
  });
});
