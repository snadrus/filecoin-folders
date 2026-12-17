import { expect, test } from "@playwright/test";

test("Alt+R focuses the sort menu", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.keyboard.press("Alt+r");
  await expect(page.getByTestId("sort-select")).toBeFocused();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+/");
  await expect(page.getByTestId("shortcuts-dialog")).toContainText("Alt+R");
});

test("phone: Alt+R keeps the sort menu on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.keyboard.press("Alt+r");
  const select = page.getByTestId("sort-select");
  await expect(select).toBeFocused();
  const box = await select.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
