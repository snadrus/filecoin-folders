import { expect, test } from "@playwright/test";

// The authorization is mocked: no chain transaction, no passkey. Checks the Tools item, the confirm dialog and the download.
test("Tools > Export LimitedController confirms, then downloads the bundle", async ({ page }) => {
  await page.goto("/?onboard=1&pay=ready&datasets=1");
  await page.getByTestId("connect-wallet").click();
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.evaluate(() => {
    const app = (window as unknown as { __ffapp: { onExportController: unknown; render(): void } }).__ffapp;
    app.onExportController = async (opts: { expirySeconds: number; includePrivate: boolean }) => ({
      format: "provenstorage-limited-controller",
      version: 1,
      network: "calibration",
      account: "0x4b34b9c52965528b28e65219229a1917bE264bc0",
      private: { included: opts.includePrivate, note: opts.includePrivate ? "included" : "Private folder is not accessible with this bundle." },
      controller: { privateKey: "0x" + "11".repeat(32) },
    });
    app.render();
  });
  await page.getByTestId("account").click();
  await page.getByTestId("tools-toggle").click();
  await expect(page.getByTestId("export-controller")).toBeVisible();
  await page.screenshot({ path: "/workspace/ps-export-shots/tools-menu.png" });
  await page.getByTestId("export-controller").click();
  await expect(page.getByTestId("controller-export")).toBeVisible();
  await expect(page.getByTestId("controller-warning")).toContainText("add and remove files");
  await expect(page.getByTestId("controller-private")).not.toBeChecked();
  await page.screenshot({ path: "/workspace/ps-export-shots/confirm-dialog.png" });
  await page.getByTestId("controller-private").check();
  await expect(page.getByTestId("controller-private-warning")).toContainText("read and write your private files");
  await page.screenshot({ path: "/workspace/ps-export-shots/confirm-dialog-private.png" });
  await page.getByTestId("controller-private").uncheck();
  await page.getByTestId("controller-expiry").selectOption("7d");
  const download = page.waitForEvent("download");
  await page.getByTestId("controller-confirm").click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^provenstorage-limited-controller-calibration-4b34b9\.json$/);
  await expect(page.getByTestId("controller-export")).toHaveCount(0);
});
