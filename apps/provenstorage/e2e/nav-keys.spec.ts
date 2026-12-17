import { expect, test } from "@playwright/test";

test("arrow keys move through the folder places", async ({ page }) => {
  await page.goto("/");
  const drive = page.getByTestId("nav-drive");
  await expect(drive).toBeVisible();
  await drive.focus();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByTestId("nav-recent")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("empty")).toHaveText("Nothing recent");
  await page.keyboard.press("ArrowUp");
  await expect(page.getByTestId("nav-drive")).toBeFocused();
});

test("phone: arrow keys move through the open menu", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByTestId("menu-button").click();
  const drive = page.getByTestId("nav-drive");
  await expect(drive).toBeVisible();
  await drive.focus();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByTestId("nav-recent")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("empty")).toHaveText("Nothing recent");
  const box = await page.getByTestId("empty").boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
