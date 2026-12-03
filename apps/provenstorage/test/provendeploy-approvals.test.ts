import { afterEach, describe, expect, it, vi } from "vitest";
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
  formatApprovalError,
  insufficientGasMessage,
  isSupersededApproval,
  parseCheckAbi,
  validateCatalog,
  valueWei,
  type ApprovalEntry,
} from "../src/provendeploy/approvals.js";
import { encodeFunctionData, encodeFunctionResult, getAddress, toFunctionSelector } from "viem";

const SEED_CALLDATA = "0x3659cfe60000000000000000000000009aaa8b22d437130970e28e58bcefbaffca83c8ee";
const IMPL = "0x9AAa8b22d437130970E28e58bCeFBaFfCA83c8ee";
const BEACON = "0xcF97b581b8e6045173eeA187AbBAF87547e19EC1";
const OWNER = "0xD62bD538bcEaB1284950E513f6Da796dD790642a";

describe("provendeploy approvals", () => {
  const RECLAIM_IMPL = "0xeC6178f4aCd2Ec41598F8C7D8b06340e8b79b137";
  const RECLAIM_CALLDATA = "0x3659cfe6000000000000000000000000ec6178f4acd2ec41598f8c7d8b06340e8b79b137";
  const SPARE_A = "0x620f782310b965077582AF18fFFC9a0eeA9766ae";
  const SPARE_B = "0x90989Df76988248ebc1B8D7a4b46595cF406B845";
  const SWEEP_AMOUNT = 2499999999999980800n;

  it("loads the checked-in mainnet catalog: obsolete 9AAa, then reclaim upgradeTo and spare sweeps", () => {
    const catalog = catalogForChain(314);
    expect(validateCatalog(catalog)).toEqual([]);
    expect(expectedOwnerOf(catalog)).toBe(getAddress(OWNER));
    expect(catalog.entries).toHaveLength(4);
    const obsolete = catalog.entries[0]!;
    expect(obsolete.target).toBe(BEACON);
    expect(obsolete.calldata).toBe(SEED_CALLDATA);
    expect(obsolete.status).toBe("superseded");
    expect(obsolete.statusNote).toMatch(/wrong treasury, do not sign/i);
    const decoded = decodeApprovalCall(obsolete);
    expect(decoded.name).toBe("upgradeTo");
    expect(decoded.args).toEqual([{ name: "newImplementation", type: "address", value: IMPL }]);
    expect(toFunctionSelector(abiForCall(obsolete))).toBe("0x3659cfe6");

    const upgrade = catalog.entries[1]!;
    expect(upgrade.status).toBe("pending");
    expect(upgrade.target).toBe(BEACON);
    expect(upgrade.calldata).toBe(RECLAIM_CALLDATA);
    expect(upgrade.check.equals).toBe(RECLAIM_IMPL);
    expect(decodeApprovalCall(upgrade).args).toEqual([{ name: "newImplementation", type: "address", value: RECLAIM_IMPL }]);

    const sweeps = catalog.entries.slice(2);
    expect(sweeps.map((e) => e.target)).toEqual([SPARE_A, SPARE_B]);
    for (const sweep of sweeps) {
      expect(sweep.status).toBe("pending");
      expect(sweep.abi).toMatch(/sweep\(uint256/);
      const decodedSweep = decodeApprovalCall(sweep);
      expect(decodedSweep.name).toBe("sweep");
      expect(decodedSweep.args).toEqual([{ name: "amount", type: "uint256", value: SWEEP_AMOUNT.toString() }]);
    }
  });

  it("loads the checked-in calibration catalog and decodes upgradeTo of the reclaim-enabled V3", () => {
    const catalog = catalogForChain(314159);
    expect(validateCatalog(catalog)).toEqual([]);
    expect(expectedOwnerOf(catalog)).toBe(getAddress(OWNER));
    expect(catalog.entries).toHaveLength(2);
    const entry = catalog.entries[0]!;
    expect(entry.target).toBe("0xbF8D1Ff1c632E953c52Cc4a7CdFD81E17374D9fA");
    expect(entry.status).toBe("pending");
    const impl = "0x42bEba4e9e4c1C1aa43135577B93FF3fe9Fc2852";
    const decoded = decodeApprovalCall(entry);
    expect(decoded.name).toBe("upgradeTo");
    expect(decoded.args).toEqual([{ name: "newImplementation", type: "address", value: impl }]);
    expect(entry.check.equals).toBe(impl);
  });

  it("lists the pool-session upgradeTo(0xb74d…) as pending with decoded fields and a Sourcify link; the old 9AAa proposal is not re-added", () => {
    const catalog = catalogForChain(314159);
    const entry = catalog.entries.find((item) => item.id === "calibration-beacon-v3-pool-session-b74dde")!;
    const impl = "0xb74ddE8BE9ea18B1Bb3197920fe5D5f97126C4b6";
    expect(entry.status).toBe("pending");
    expect(entry.target).toBe("0xbF8D1Ff1c632E953c52Cc4a7CdFD81E17374D9fA");
    expect(entry.value).toBe("0");
    const decoded = decodeApprovalCall(entry);
    expect(decoded.signature).toBe("upgradeTo(address)");
    expect(decoded.args).toEqual([{ name: "newImplementation", type: "address", value: impl }]);
    expect(entry.check).toEqual({ signature: "implementation()(address)", equals: impl });
    expect(entry.links?.some((link) => link.url === `https://repo.sourcify.dev/314159/${impl}` && /^https:\/\//.test(link.url))).toBe(true);
    expect(entry.description).toContain("sourcify");
    expect(catalog.entries.some((item) => item.calldata.toLowerCase().includes("9aaa8b22"))).toBe(false);
    // The earlier (already applied) reclaim V3 entry stays; the new one is the current pending item.
    expect(displayStatus(catalog.entries[0]!, true)).toBe("done");
    expect(isSupersededApproval(entry, catalog.entries, false)).toBe(false);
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


  it("formats sign errors with code, cause, and revert data, and omits secret fields", () => {
    const err = Object.assign(new Error("insufficient funds for gas * price + value"), {
      code: -32000,
      shortMessage: "The total cost (gas * gas fee + value) of executing this transaction exceeds the balance of the account.",
      cause: { message: "insufficient funds", data: "0x08c379a00000000000000000000000000000000000000000000000000000000000000020" },
      privateKey: "0x" + "ab".repeat(32),
    });
    const view = formatApprovalError(err);
    expect(view.message).toMatch(/insufficient funds|exceeds the balance/i);
    expect(view.code).toBe("-32000");
    expect(view.cause).toMatch(/insufficient funds/i);
    expect(view.data).toMatch(/^0x08c379a0/);
    expect(JSON.stringify(view)).not.toMatch(/privateKey|abababab/);
  });

  it("tells the owner to fund the Ledger when the balance cannot cover gas", () => {
    expect(insufficientGasMessage({ chainId: 314, balanceWei: 0n })).toMatch(/0 FIL on Filecoin Mainnet.*0\.1 FIL/);
    expect(insufficientGasMessage({ chainId: 314159, balanceWei: 0n })).toMatch(/0 tFIL on Filecoin Calibration/);
    expect(insufficientGasMessage({ chainId: 314, balanceWei: 10n ** 15n, estimatedCostWei: 10n ** 16n })).toMatch(/not enough for the gas/);
    expect(insufficientGasMessage({ chainId: 314, balanceWei: 10n ** 17n, estimatedCostWei: 10n ** 16n })).toBeNull();
  });

  it("hides the obsolete 9AAa upgrade as superseded, and detects a later same-target replacement even without a status flag", () => {
    const catalog = catalogForChain(314);
    const obsolete = catalog.entries[0]!;
    const upgrade = catalog.entries[1]!;
    expect(isSupersededApproval(obsolete, catalog.entries, false)).toBe(true);
    expect(isSupersededApproval(upgrade, catalog.entries, false)).toBe(false);
    expect(isSupersededApproval(catalog.entries[2]!, catalog.entries, false)).toBe(false);
    const unmarked = { ...obsolete, status: "pending" as const };
    expect(isSupersededApproval(unmarked, [unmarked, upgrade], false)).toBe(true);
    expect(isSupersededApproval({ ...obsolete, status: "pending" }, catalog.entries, true)).toBe(false);
  });


describe("approvals catalog is locked to the build network", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("refuses the other network's catalog when VITE_NETWORK is set", () => {
    vi.stubEnv("VITE_NETWORK", "calibration");
    expect(() => catalogForChain(314)).toThrow(/locked to Filecoin calibration/);
    expect(validateCatalog(catalogForChain(314159))).toEqual([]);
    const foreign = { ...catalogForChain(314159), chainId: 314, entries: catalogForChain(314159).entries.map((e) => ({ ...e, chainId: 314 })) };
    expect(validateCatalog(foreign).join(" ")).toMatch(/does not match this build/);
  });

  it("refuses a mainnet build loading the Calibration catalog", () => {
    vi.stubEnv("VITE_NETWORK", "mainnet");
    expect(() => catalogForChain(314159)).toThrow(/locked to Filecoin mainnet/);
    expect(catalogForChain(314).chainId).toBe(314);
  });

  it("flags an entry whose chainId does not match the catalog", () => {
    const catalog = catalogForChain(314);
    const broken = { ...catalog, entries: [{ ...catalog.entries[0]!, chainId: 314159 }] };
    expect(validateCatalog(broken).join(" ")).toMatch(/entry chainId 314159/);
  });
});
