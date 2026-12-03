import { expect, test, type Page } from "@playwright/test";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

async function connect(page: Page): Promise<void> {
  await page.goto("/?onboard=1&pay=ready&datasets=1");
  await page.getByTestId("connect-wallet").click();
  await expect(page.getByTestId("nav-drive")).toBeVisible();
}

/** Force the full re-render every progress tick / refresh does. */
const rerender = (page: Page, times = 1) =>
  page.evaluate((n) => {
    const app = (window as unknown as { __ffapp: { render(): void } }).__ffapp;
    for (let i = 0; i < n; i++) app.render();
  }, times);

test("folder upload survives re-renders while the picker is open", async ({ page }) => {
  await connect(page);
  const dir = mkdtempSync(path.join(tmpdir(), "ps-folder-"));
  const top = path.join(dir, "Holiday");
  mkdirSync(path.join(top, "sub"), { recursive: true });
  writeFileSync(path.join(top, "a.txt"), "a");
  writeFileSync(path.join(top, "sub", "b.txt"), "b");
  await page.getByTestId("new-button").click();
  const chooser = page.waitForEvent("filechooser");
  await page.locator("[data-action=upload-folder]").click();
  const fc = await chooser;
  // The picker stays open for a while; the drive keeps re-rendering underneath it.
  await rerender(page, 3);
  await fc.setFiles(top);
  await expect(page.getByTestId("entry").filter({ hasText: "Holiday" })).toBeVisible({ timeout: 20_000 });
});

test("Tools is a modal pop-up and owns Delete dataset", async ({ page }) => {
  await connect(page);
  await page.getByTestId("account").click();
  await expect(page.getByTestId("tools-menu")).toHaveCount(0);
  await expect(page.getByTestId("terminate-dataset")).toHaveCount(0);
  await page.getByTestId("tools-toggle").click();
  const modal = page.getByTestId("tools-menu");
  await expect(modal).toBeVisible();
  await expect(modal).toHaveAttribute("role", "dialog");
  await expect(page.getByTestId("tools-backdrop")).toBeVisible();
  const box = await modal.boundingBox();
  const vp = page.viewportSize()!;
  expect(Math.abs(box!.x + box!.width / 2 - vp.width / 2)).toBeLessThan(4);
  await expect(page.getByTestId("account-menu").getByTestId("tools-menu")).toHaveCount(0);
  await expect(page.getByTestId("create-dataset")).toBeVisible();
  await page.getByTestId("tools-close").click();
  await expect(page.getByTestId("tools-menu")).toHaveCount(0);
  await page.getByTestId("tools-toggle").click();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("tools-menu")).toHaveCount(0);
});

test("Transaction log On-chain details stays open across re-renders", async ({ page }) => {
  await connect(page);
  await page.getByTestId("account").click();
  await page.getByTestId("authorize-session").click();
  await expect(page.getByTestId("session-status")).toContainText("Session key ready");
  await page.keyboard.press("Escape");
  await page.getByTestId("txlog-toggle").click();
  const details = page.getByTestId("txlog-details");
  await expect(details).toBeVisible();
  const was = await details.evaluate((el) => (el as HTMLDetailsElement).open);
  await details.locator("summary").click();
  expect(await details.evaluate((el) => (el as HTMLDetailsElement).open)).toBe(!was);
  await rerender(page, 5);
  await page.waitForTimeout(1500);
  expect(await page.getByTestId("txlog-details").evaluate((el) => (el as HTMLDetailsElement).open)).toBe(!was);
  // Open it for sure, then re-render: still open.
  if (was) await page.getByTestId("txlog-details").locator("summary").click();
  await expect(page.getByTestId("txlog-details")).toHaveJSProperty("open", true);
  await rerender(page, 5);
  await page.waitForTimeout(1500);
  await expect(page.getByTestId("txlog-details")).toHaveJSProperty("open", true);
});
