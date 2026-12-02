import { expect, test, type Page } from "@playwright/test";

const A = "0xaAaAaAaaAaAaAaaAaAAAAAAAAaaaAaAaAaaAaaAa";
const B = "0xbBbBBBBbbBBBbbbBbbBbbbbBBbBbbbbBbBbbBBbB";
const C = "0xCcCCccccCCCCcCCCCCCcCcCccCcCCCcCcccccccC";

/** Fake EIP-1193 wallet with a switchable account (window.__account). No chain, no spend. */
test.beforeEach(async ({ page }) => {
  await page.addInitScript((a) => {
    const w = window as unknown as Record<string, unknown>;
    w.__calls = [] as string[];
    w.__account ??= a;
    w.ethereum = {
      request: async ({ method }: { method: string }) => {
        (w.__calls as string[]).push(method);
        if (w.__hold === method) await new Promise((r) => (w.__release = r));
        if (method === "eth_accounts") return localStorage.getItem("__connected") ? [localStorage.getItem("__acct") || w.__account] : [];
        if (method === "eth_requestAccounts") return localStorage.setItem("__connected", "1"), [localStorage.getItem("__acct") || w.__account];
        if (method === "eth_signTypedData_v4") return "0x" + "11".repeat(65);
        if (method === "eth_sendTransaction") return "0x" + "22".repeat(32);
        return null;
      },
    };
  }, A);
});

async function as(page: Page, addr: string) {
  await page.evaluate((x) => localStorage.setItem("__acct", x), addr);
  await page.reload();
}

test("S52 not-deployed banner, create club, members/admins, direct remove, 2-sig removal via blob", async ({ page }) => {
  await page.goto("/provenclub/");
  await expect(page.getByTestId("provenclub-not-deployed")).toContainText("ProvenClub contract not deployed yet");
  await page.getByTestId("provenclub-connect").click();
  await expect(page.getByTestId("provenclub-empty")).toBeVisible();

  // Create: labeled wallet toast.
  await page.getByTestId("provenclub-name").fill("Builders");
  await page.evaluate(() => ((window as unknown as Record<string, unknown>).__hold = "eth_sendTransaction"));
  await page.getByTestId("provenclub-create").click();
  const toast = page.getByTestId("wallet-prompt");
  await expect(toast).toContainText("Check your wallet");
  await expect(toast).toContainText("Create club");
  await expect(toast).toContainText("gas ~0.02 FIL");
  await page.evaluate(() => {
    const w = window as unknown as Record<string, unknown>;
    w.__hold = null;
    (w.__release as () => void)();
  });
  await expect(page.getByTestId("provenclub-detail")).toContainText("Builders");
  await expect(page.getByTestId("provenclub-admins").locator("li")).toHaveCount(1);
  await expect(page.getByTestId("provenclub-remove-admin")).toHaveCount(0); // last admin protected

  // Members.
  await page.getByTestId("provenclub-member-input").fill(B);
  await page.getByTestId("provenclub-add-member").click();
  await expect(page.getByTestId("provenclub-members").locator("li")).toHaveCount(2);
  await page.getByTestId("provenclub-members").locator("li").nth(1).getByTestId("provenclub-remove-member").click();
  await expect(page.getByTestId("provenclub-members").locator("li")).toHaveCount(1);
  await page.getByTestId("provenclub-member-input").fill("nope");
  await page.getByTestId("provenclub-add-member").click();
  await expect(page.getByTestId("provenclub-error")).toContainText("valid 0x");

  // Two admins: direct removal available (incl. step down), then re-add.
  await page.getByTestId("provenclub-admin-input").fill(B);
  await page.getByTestId("provenclub-add-admin").click();
  await expect(page.getByTestId("provenclub-remove-admin")).toHaveCount(2);
  await page.getByTestId("provenclub-admins").locator("li").nth(1).getByTestId("provenclub-remove-admin").click();
  await expect(page.getByTestId("provenclub-admins").locator("li")).toHaveCount(1);
  await page.getByTestId("provenclub-admin-input").fill(B);
  await page.getByTestId("provenclub-add-admin").click();
  await page.getByTestId("provenclub-admin-input").fill(C);
  await page.getByTestId("provenclub-add-admin").click();
  await expect(page.getByTestId("provenclub-admins").locator("li")).toHaveCount(3);
  await expect(page.getByTestId("provenclub-remove-admin")).toHaveCount(0);

  // Step 1: A signs removal of C.
  await page.evaluate(() => ((window as unknown as Record<string, unknown>).__hold = "eth_signTypedData_v4"));
  await page.getByTestId("provenclub-admins").locator("li").nth(2).getByTestId("provenclub-sign-removal").click();
  await expect(toast).toContainText("Sign admin removal (step 1 of 2)");
  await expect(toast).toContainText("free signature");
  await page.evaluate(() => {
    const w = window as unknown as Record<string, unknown>;
    w.__hold = null;
    (w.__release as () => void)();
  });
  const blobText = await page.getByTestId("provenclub-blob-text").inputValue();
  const blob = JSON.parse(blobText);
  expect(blob).toMatchObject({ kind: "ficlub/remove-admin", target: C, signer1: A, nonce: "0" });
  const download = page.waitForEvent("download");
  await page.getByTestId("provenclub-download").click();
  expect((await download).suggestedFilename()).toMatch(/^provenclub-1-remove-.*\.json$/);

  // Same admin importing it is rejected.
  await page.getByTestId("provenclub-import-text").fill(blobText);
  await page.getByTestId("provenclub-import").click();
  await expect(page.getByTestId("provenclub-import-problems")).toContainText("different admin");
  await page.getByTestId("provenclub-import-text").fill("garbage");
  await page.getByTestId("provenclub-import").click();
  await expect(page.getByTestId("provenclub-error")).toContainText("not a ProvenClub removal signature");

  // Step 2: C (the target) co-signs its own removal and submits — allowed.
  await as(page, C);
  await page.getByTestId("provenclub-club").click();
  await page.getByTestId("provenclub-import-text").fill(blobText);
  await page.getByTestId("provenclub-import").click();
  await expect(page.getByTestId("provenclub-import-review")).toContainText("Remove admin");
  await page.getByTestId("provenclub-cosign").click();
  await expect(page.getByTestId("provenclub-notice")).toContainText("two signatures");
  await expect(page.getByTestId("provenclub-back")).toHaveCount(0); // C left the club entirely → list view
  await as(page, A);
  await page.getByTestId("provenclub-club").click();
  await expect(page.getByTestId("provenclub-admins").locator("li")).toHaveCount(2);

  // Replay: the old blob is now stale.
  await page.getByTestId("provenclub-admin-input").fill(C);
  await page.getByTestId("provenclub-add-admin").click();
  await as(page, B);
  await page.getByTestId("provenclub-club").click();
  await page.getByTestId("provenclub-import-text").fill(blobText);
  await page.getByTestId("provenclub-import").click();
  await expect(page.getByTestId("provenclub-import-problems")).toContainText("nonce moved");
  await page.screenshot({ path: "screenshots/provenclub.png", fullPage: true });
});

test("ProvenClub background fills the whole viewport (no grey band under the card)", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/provenclub/");
  const bg = await page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor);
  expect(bg).toBe("rgb(241, 244, 249)");
});
