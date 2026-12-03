import { afterEach, describe, expect, it, vi } from "vitest";
import { encodeFunctionResult, getAddress, parseAbi } from "viem";
import { addressFromSlot, approvalFor, ERC1967_IMPL_SLOT, importantContracts, statusLine, statusText } from "../src/provendeploy/status.js";
import { catalogForChain } from "../src/provendeploy/approvals.js";

const MAIN_BEACON = "0xcF97b581b8e6045173eeA187AbBAF87547e19EC1";
const MAIN_V2 = "0xba3d86201E6BA12267de3059dBD25544DAc00627";
const MAIN_V3 = "0xeC6178f4aCd2Ec41598F8C7D8b06340e8b79b137";
const CAL_BEACON = "0xbF8D1Ff1c632E953c52Cc4a7CdFD81E17374D9fA";
const CAL_V2 = "0xb7eb10755792992471a60ff91F1D7AdADF0D69CB";
const CAL_V3 = "0x42bEba4e9e4c1C1aa43135577B93FF3fe9Fc2852";

describe("provendeploy contract status", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("uses Andy's wording with full checksummed ids", () => {
    expect(statusText(statusLine(MAIN_V3.toLowerCase(), MAIN_V3))).toBe(`Latest (id=${MAIN_V3})`);
    expect(statusText(statusLine(MAIN_V2.toLowerCase(), MAIN_V3.toLowerCase()))).toBe(`Needs update from id=${MAIN_V2} to id=${MAIN_V3}`);
    expect(statusText(statusLine(MAIN_V2))).toMatch(/^Target unknown \(id=0xba3d86201E6BA12267de3059dBD25544DAc00627\)/);
    expect(statusLine(null, MAIN_V3)).toEqual({ kind: "missing", to: MAIN_V3 });
    expect(statusLine(undefined, MAIN_V3)).toEqual({ kind: "checking" });
  });

  it("reads an address from an ERC-1967 slot word", () => {
    expect(addressFromSlot(`0x000000000000000000000000${MAIN_V2.slice(2).toLowerCase()}`)).toBe(MAIN_V2);
    expect(addressFromSlot(`0x${"00".repeat(32)}`)).toBeNull();
    expect(addressFromSlot("0x")).toBeNull();
  });

  it("mainnet: beacon target is the reclaim V3 from deployments, and its pending approval is linked (not the obsolete 9AAa)", () => {
    vi.stubEnv("VITE_NETWORK", "mainnet");
    const specs = importantContracts(314);
    const beacon = specs.find((s) => s.key === "account-beacon")!;
    expect(beacon).toMatchObject({ address: MAIN_BEACON, source: "beacon", intended: MAIN_V3 });
    expect(specs.map((s) => s.key)).toEqual(["account-beacon", "account-factory", "folder-registry", "session-key-registry", "filecoin-pay", "fwss", "usdfc"]);
    // External proxies have no target: never guessed.
    expect(specs.find((s) => s.key === "fwss")!.intended).toBeUndefined();
    expect(specs.find((s) => s.key === "usdfc")!.intended).toBeUndefined();
    expect(specs.find((s) => s.key === "account-factory")!.address).toBe(getAddress("0xA06109D9cdA71e1691d910B2DE44839F4723c83e"));
    const entry = approvalFor(catalogForChain(314).entries, beacon, MAIN_V3);
    expect(entry?.id).toBe("mainnet-beacon-v3-ec6178");
    expect(approvalFor(catalogForChain(314).entries, beacon, getAddress("0x9AAa8b22d437130970E28e58bCeFBaFfCA83c8ee"))).toBeUndefined();
  });

  it("calibration: beacon target is 0x42bE… with its pending approval; TreClub contracts listed", () => {
    vi.stubEnv("VITE_NETWORK", "calibration");
    const specs = importantContracts(314159);
    const beacon = specs.find((s) => s.key === "account-beacon")!;
    expect(beacon).toMatchObject({ address: CAL_BEACON, intended: CAL_V3 });
    expect(approvalFor(catalogForChain(314159).entries, beacon, CAL_V3)?.id).toBe("calibration-beacon-v3-42beba");
    expect(specs.map((s) => s.key)).toContain("treclub-vault");
    expect(importantContracts(31337)).toEqual([]);
  });

  it("renders the status card from chain reads (UI)", async () => {
    vi.stubEnv("VITE_NETWORK", "mainnet");
    const implAbi = parseAbi(["function implementation() view returns (address)"]);
    const fwssImpl = "0x50d271127b3bEaeF4b72B5cDD329B2ba3E698df8";
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      const one = (req: { id: number; method: string; params: unknown[] }) => {
        let result: unknown = null;
        if (req.method === "eth_chainId") result = "0x13a";
        else if (req.method === "eth_gasPrice") result = "0x1";
        else if (req.method === "eth_getCode") result = "0x6001";
        else if (req.method === "eth_getStorageAt") result = `0x000000000000000000000000${fwssImpl.slice(2).toLowerCase()}`;
        else if (req.method === "eth_call") {
          const call = req.params[0] as { to: string };
          result = getAddress(call.to) === MAIN_BEACON ? encodeFunctionResult({ abi: implAbi, functionName: "implementation", result: MAIN_V2 }) : "0x";
        }
        return { jsonrpc: "2.0", id: req.id, result };
      };
      const out = Array.isArray(body) ? body.map(one) : one(body);
      return new Response(JSON.stringify(out), { headers: { "content-type": "application/json" } });
    });
    vi.stubGlobal("fetch", fetchMock);
    const { DeployPage } = await import("../src/provendeploy/page.js");
    const root = document.createElement("div");
    document.body.append(root);
    await new DeployPage(root).start();
    const line = (k: string) => root.querySelector(`[data-testid="status-line-${k}"]`)?.textContent?.trim();
    expect(line("account-beacon")).toBe(`Needs update from id=${MAIN_V2} to id=${MAIN_V3}`);
    expect(root.querySelector('[data-testid="status-next-account-beacon"]')?.textContent).toContain("Ledger approval queued");
    expect(line("folder-registry")).toBe("Latest (id=0x0ADf3E4fc709EAC4973Ca5D17FCfEB10eB7b01EB)");
    expect(line("account-factory")).toBe("Latest (id=0xA06109D9cdA71e1691d910B2DE44839F4723c83e)");
    expect(line("fwss")).toMatch(`Target unknown (id=${fwssImpl})`);
    expect(root.querySelector('[data-testid="approval-idline-mainnet-beacon-v3-ec6178"]')?.textContent).toBe(`Needs update from id=${MAIN_V2} to id=${MAIN_V3}`);
    expect(root.querySelector('[data-testid="approval-idline-mainnet-beacon-v3-9aaa"]')).toBeNull();
    expect(root.querySelector('[data-testid="approval-mainnet-beacon-v3-9aaa"]')).toBeNull();
    expect(root.querySelector('[data-testid="approval-mainnet-beacon-v3-ec6178"]')).toBeTruthy();
    const toggle = root.querySelector<HTMLInputElement>('[data-testid="approvals-show-superseded"]');
    expect(toggle).toBeTruthy();
    toggle!.checked = true;
    toggle!.dispatchEvent(new Event("change", { bubbles: true }));
    expect(root.querySelector('[data-testid="approval-mainnet-beacon-v3-9aaa"]')).toBeTruthy();
    expect(root.querySelector('[data-testid="approval-mainnet-beacon-v3-9aaa"]')?.getAttribute("data-status")).toBe("superseded");
    expect(ERC1967_IMPL_SLOT).toMatch(/^0x360894/);
    vi.unstubAllGlobals();
  });
});
