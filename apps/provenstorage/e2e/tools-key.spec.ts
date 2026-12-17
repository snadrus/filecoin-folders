import { expect, test } from "@playwright/test";

test("Ctrl+Shift+S opens and closes Tools", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.keyboard.press("Control+Shift+S");
  await expect(page.getByTestId("tools-menu")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("tools-menu")).toHaveCount(0);
  await page.keyboard.press("Control+/");
  await expect(page.getByTestId("shortcuts-dialog")).toContainText("Ctrl+Shift+S");
});

test("phone: Tools stays on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.keyboard.press("Control+Shift+S");
  const menu = page.getByTestId("tools-menu");
  await expect(menu).toBeVisible();
  const box = await menu.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
