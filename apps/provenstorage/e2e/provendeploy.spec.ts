import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

const art = JSON.parse(readFileSync(new URL("../src/provendeploy/artifacts.json", import.meta.url), "utf8"));
const ME = "0xaAaAaAaaAaAaAaaAaAAAAAAAAaaaAaAaAaaAaaAa";
const NEW = "0x00000000000000000000000000000000000c1ab0";

/** Fake Calibration wallet: v2 already deployed (bytecode match), TreClub absent; a deploy mints NEW with TreClub's runtime code. */
test.beforeEach(async ({ page }) => {
  // No real chain in this test: the pre-connect public read must not race the fake wallet.
  await page.route(/glif\.io/, (route) => route.abort());
  await page.addInitScript(
    ({ me, v2code, clubCode, fresh }) => {
      const w = window as unknown as Record<string, unknown>;
      const code: Record<string, string> = { "0x9c06335d7de588caa104ee4fc3bb7cd8aba62443": v2code, "0x518411c2062e119aaf7a8b12a2edf9a939347655": "0x6001" };
      w.__sent = [] as unknown[];
      w.ethereum = {
        on() {},
        request: async ({ method, params }: { method: string; params?: any[] }) => {
          if (method === "eth_chainId") return "0x4cb2f";
          if (method === "eth_requestAccounts" || method === "eth_accounts") return [me];
          if (method === "eth_getCode") return code[String(params![0]).toLowerCase()] ?? "0x";
          if (method === "eth_gasPrice") return "0x5f5e100";
          if (method === "eth_estimateGas") return "0x3b9aca0";
          if (method === "eth_blockNumber") return "0x10";
          if (method === "eth_sendTransaction") {
            (w.__sent as unknown[]).push(params![0]);
            await new Promise((r) => setTimeout(r, 400));
            code[fresh] = clubCode;
            return "0x" + "ab".repeat(32);
          }
          if (method === "eth_getTransactionReceipt")
            return { transactionHash: "0x" + "ab".repeat(32), blockHash: "0x" + "cd".repeat(32), blockNumber: "0x10", contractAddress: fresh, status: "0x1", logs: [], gasUsed: "0x1", cumulativeGasUsed: "0x1", effectiveGasPrice: "0x1", from: me, to: null, transactionIndex: "0x0", type: "0x2", logsBloom: "0x" + "00".repeat(256) };
          if (method === "eth_getTransactionByHash") return null;
          return null;
        },
      };
    },
    { me: ME, v2code: art.FolderRegistryV2.deployedBytecode, clubCode: art.TreClub.deployedBytecode, fresh: NEW },
  );
});

test("S57 ProvenDeploy: status by bytecode, labeled deploy prompt, verify, deployments JSON", async ({ page }) => {
  await page.goto("/provendeploy/");
  await expect(page.getByTestId("provendeploy-faucet")).toBeVisible();
  await page.getByTestId("provendeploy-connect").click();
  await expect(page.getByTestId("provendeploy-account")).toContainText("Filecoin Calibration");
  await expect(page.getByTestId("provendeploy-row-FolderRegistryV2")).toContainText("bytecode match");
  await expect(page.getByTestId("provendeploy-row-TreClub")).toContainText("not deployed");
  await expect(page.getByTestId("provendeploy-row-TreClub")).toContainText("est. ~0.0063 FIL");
  await page.getByTestId("provendeploy-deploy-TreClub").click();
  await expect(page.getByTestId("wallet-prompt")).toContainText("Deploy TreClub");
  await expect(page.getByTestId("provendeploy-records")).toContainText("✓ bytecode verified");
  const json = JSON.parse(await page.getByTestId("provendeploy-json").innerText());
  expect(json.chainId).toBe(314159);
  expect(json.deployments[0]).toMatchObject({ contract: "TreClub", verified: "match" });
  const sent = await page.evaluate(() => (window as any).__sent);
  expect(sent).toHaveLength(1);
  expect(sent[0].data).toBe(art.TreClub.bytecode);
  // Regression: the slower pre-connect public read must not overwrite the wallet's view afterwards.
  await page.waitForTimeout(1500);
  await expect(page.getByTestId("provendeploy-row-TreClub")).toContainText("est. ~0.0063 FIL");
  await expect(page.getByTestId("provendeploy-row-SessionKeyRegistry")).toContainText("present (canonical)");
  await page.screenshot({ path: "screenshots/provendeploy.png", fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: "screenshots/provendeploy-mobile.png", fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test("S58 ProvenDeploy on mainnet needs an explicit acknowledgement", async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as any;
    const orig = w.ethereum.request;
    w.ethereum.request = (a: any) => (a.method === "eth_chainId" ? Promise.resolve("0x13a") : orig(a));
  });
  await page.goto("/provendeploy/");
  await page.getByTestId("provendeploy-connect").click();
  await expect(page.getByTestId("provendeploy-account")).toContainText("Filecoin Mainnet");
  await expect(page.getByTestId("provendeploy-deploy-TreClub")).toBeDisabled();
  await page.getByTestId("provendeploy-mainnet-ack").check();
  await expect(page.getByTestId("provendeploy-deploy-TreClub")).toBeEnabled();
});

test("ProvenStorage sidebar links to ProvenClub and ProvenDeploy", async ({ page }) => {
  await page.goto("/");
  // The links live in the drive sidebar; the stories suite covers the logged-in view. Here: the pages load.
  for (const path of ["/provenclub/", "/provendeploy/"]) {
    await page.goto(path);
    await expect(page.locator("h1")).toBeVisible();
  }
});

test("S60 ProvenDeploy: explicit wallet choice, Ledger first, no auto-grab of the injected wallet, Disconnect", async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as any;
    w.__asked = [] as string[];
    const orig = w.ethereum.request;
    w.ethereum.request = (a: any) => (w.__asked.push(a.method), orig(a));
    w.__hid = [] as unknown[];
    Object.defineProperty(navigator, "hid", { configurable: true, value: { requestDevice: async (o: unknown) => (w.__hid.push(o), []) } });
    // Two EIP-6963 wallets: Brave's and MetaMask's.
    window.addEventListener("eip6963:requestProvider", () => {
      for (const [uuid, name, rdns] of [["u-brave", "Brave Wallet", "com.brave.wallet"], ["u-mm", "MetaMask", "io.metamask"]]) {
        window.dispatchEvent(new CustomEvent("eip6963:announceProvider", { detail: { info: { uuid, name, rdns, icon: "" }, provider: w.ethereum } }));
      }
    });
  });
  await page.goto("/provendeploy/");
  const buttons = page.locator('[data-action="connect-ledger"], [data-action="connect"], [data-action="walletconnect"]');
  await expect(buttons).toHaveText(["Ledger (USB)", "Brave Wallet", "MetaMask", "WalletConnect"]);
  await page.waitForTimeout(500);
  const asked = await page.evaluate(() => (window as any).__asked as string[]);
  expect(asked).not.toContain("eth_requestAccounts");
  await page.getByTestId("provendeploy-connect-ledger").click();
  await expect.poll(() => page.evaluate(() => (window as any).__hid.length)).toBe(1);
  expect(await page.evaluate(() => (window as any).__hid[0])).toEqual({ filters: [{ vendorId: 0x2c97 }] });
  await expect(page.getByTestId("provendeploy-error")).toContainText("No Ledger selected");
  expect(await page.evaluate(() => (window as any).__asked)).not.toContain("eth_requestAccounts");
  await page.getByTestId("provendeploy-connect-io.metamask").click();
  await expect(page.getByTestId("provendeploy-account")).toContainText("via MetaMask");
  await page.getByTestId("provendeploy-disconnect").click();
  await expect(page.getByTestId("provendeploy-connect-ledger")).toBeVisible();
  await expect(page.getByTestId("provendeploy-account")).toHaveCount(0);
});

test("S61 ProvenDeploy: Ledger option is disabled with a reason when the browser has no WebHID", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, "hid", { configurable: true, value: undefined }));
  await page.goto("/provendeploy/");
  await expect(page.getByTestId("provendeploy-connect-ledger")).toBeDisabled();
  await expect(page.getByTestId("provendeploy-ledger-help")).toContainText("Chrome, Edge or Brave");
});
