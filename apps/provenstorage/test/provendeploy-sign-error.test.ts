import { afterEach, describe, expect, it, vi } from "vitest";
import { encodeFunctionResult, getAddress, parseAbi } from "viem";

const OWNER = "0xD62bD538bcEaB1284950E513f6Da796dD790642a";
const MAIN_BEACON = "0xcF97b581b8e6045173eeA187AbBAF87547e19EC1";
const MAIN_V2 = "0xba3d86201E6BA12267de3059dBD25544DAc00627";
const UPGRADE_ID = "mainnet-beacon-v3-ec6178";

const implAbi = parseAbi(["function implementation() view returns (address)"]);

function jsonRpc(resultFor: (req: { id: number; method: string; params: unknown[] }) => unknown) {
  return vi.fn(async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    const one = (req: { id: number; method: string; params: unknown[] }) => ({ jsonrpc: "2.0", id: req.id, result: resultFor(req) });
    const out = Array.isArray(body) ? body.map(one) : one(body);
    return new Response(JSON.stringify(out), { headers: { "content-type": "application/json" } });
  });
}

function defaultRpc(req: { method: string; params: unknown[] }, balance = "0x0"): unknown {
  if (req.method === "eth_chainId") return "0x13a";
  if (req.method === "eth_gasPrice" || req.method === "eth_maxPriorityFeePerGas") return "0x1";
  if (req.method === "eth_getCode") return "0x6001";
  if (req.method === "eth_getBalance") return balance;
  if (req.method === "eth_estimateGas") return "0x9530d1";
  if (req.method === "eth_blockNumber") return "0x10";
  if (req.method === "eth_getTransactionCount") return "0x0";
  if (req.method === "eth_feeHistory") {
    return { oldestBlock: "0x1", baseFeePerGas: ["0x1", "0x1"], gasUsedRatio: [0.5], reward: [["0x1"]] };
  }
  if (req.method === "eth_getStorageAt") return `0x${"00".repeat(32)}`;
  if (req.method === "eth_call") {
    const call = req.params[0] as { to: string };
    return getAddress(call.to) === MAIN_BEACON ? encodeFunctionResult({ abi: implAbi, functionName: "implementation", result: MAIN_V2 }) : "0x";
  }
  return null;
}

async function waitFor(fn: () => boolean, ms = 2000): Promise<void> {
  const start = Date.now();
  while (!fn()) {
    if (Date.now() - start > ms) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 20));
  }
}

describe("provendeploy sign errors stay on the proposal", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    document.body.innerHTML = "";
  });

  async function mount(opts: { balance: string; send?: () => Promise<never> }) {
    vi.stubEnv("VITE_NETWORK", "mainnet");
    vi.stubGlobal("fetch", jsonRpc((req) => defaultRpc(req, opts.balance)));
    const state = { balance: opts.balance };
    const provider = {
      on() {},
      async request({ method, params }: { method: string; params?: unknown[] }) {
        if (method === "eth_requestAccounts" || method === "eth_accounts") return [OWNER];
        if (method === "eth_chainId") return "0x13a";
        if (method === "eth_sendTransaction") {
          if (opts.send) return await opts.send();
          throw new Error("eth_sendTransaction should not run when the Ledger has no FIL");
        }
        return defaultRpc({ method, params: (params ?? []) as unknown[] }, state.balance);
      },
    };
    (window as unknown as { ethereum: typeof provider }).ethereum = provider;
    const { DeployPage } = await import("../src/provendeploy/page.js");
    const root = document.createElement("div");
    document.body.append(root);
    await new DeployPage(root).start();
    const connect = root.querySelector<HTMLButtonElement>('[data-testid="provendeploy-connect"]');
    expect(connect).toBeTruthy();
    connect!.click();
    await waitFor(() => Boolean(root.querySelector('[data-testid="provendeploy-account"]')));
    await waitFor(() => {
      const btn = root.querySelector<HTMLButtonElement>(`[data-testid="approval-sign-${UPGRADE_ID}"]`);
      return Boolean(btn && !btn.disabled);
    });
    return { root, state };
  }

  it("keeps a 0 FIL sign failure on the proposal, survives a re-render, and dismisses", async () => {
    const { root } = await mount({ balance: "0x0" });
    root.querySelector<HTMLButtonElement>(`[data-testid="approval-sign-${UPGRADE_ID}"]`)!.click();
    await waitFor(() => Boolean(root.querySelector(`[data-testid="approval-error-${UPGRADE_ID}"]`)));
    const panel = root.querySelector(`[data-testid="approval-error-${UPGRADE_ID}"]`);
    expect(panel?.textContent).toMatch(/0 FIL on Filecoin Mainnet/);
    expect(panel?.textContent).toMatch(/0\.1 FIL/);
    expect(panel?.textContent).toMatch(/Nothing was sent/);
    expect(root.querySelector('[data-testid="provendeploy-error"]')).toBeNull();
    const toggle = root.querySelector<HTMLInputElement>('[data-testid="approvals-show-superseded"]');
    toggle!.checked = true;
    toggle!.dispatchEvent(new Event("change", { bubbles: true }));
    expect(root.querySelector(`[data-testid="approval-error-${UPGRADE_ID}"]`)?.textContent).toMatch(/0 FIL on Filecoin Mainnet/);
    root.querySelector<HTMLButtonElement>(`[data-testid="approval-error-dismiss-${UPGRADE_ID}"]`)!.click();
    expect(root.querySelector(`[data-testid="approval-error-${UPGRADE_ID}"]`)).toBeNull();
  });

  it("shows code, cause, and revert data from a send failure and replaces the previous error on a new attempt", async () => {
    const send = vi.fn(async () => {
      throw Object.assign(new Error("execution reverted: Ownable: caller is not the owner"), {
        code: 3,
        shortMessage: "execution reverted",
        cause: { message: "Ownable: caller is not the owner", data: "0x08c379a0dead" },
      });
    });
    const { root, state } = await mount({
      balance: "0x0",
      send,
    });
    root.querySelector<HTMLButtonElement>(`[data-testid="approval-sign-${UPGRADE_ID}"]`)!.click();
    await waitFor(() => Boolean(root.querySelector(`[data-testid="approval-error-${UPGRADE_ID}"]`)));
    expect(root.querySelector(`[data-testid="approval-error-${UPGRADE_ID}"]`)?.textContent).toMatch(/0 FIL/);
    expect(send).not.toHaveBeenCalled();
    state.balance = "0xde0b6b3a7640000";
    root.querySelector<HTMLButtonElement>(`[data-testid="approval-sign-${UPGRADE_ID}"]`)!.click();
    await waitFor(() => (root.querySelector(`[data-testid="approval-error-${UPGRADE_ID}"]`)?.textContent ?? "").includes("execution reverted"));
    const panel = root.querySelector(`[data-testid="approval-error-${UPGRADE_ID}"]`);
    expect(panel?.textContent).toMatch(/execution reverted/);
    expect(panel?.textContent).toMatch(/Code:\s*3/);
    expect(panel?.textContent).toMatch(/Ownable: caller is not the owner/);
    expect(root.querySelector(`[data-testid="approval-error-data-${UPGRADE_ID}"]`)?.textContent).toBe("0x08c379a0dead");
    expect(send).toHaveBeenCalledOnce();
  });
});
