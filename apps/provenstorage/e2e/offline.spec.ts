import { expect, test } from "@playwright/test";

test("the offline banner appears and goes away", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await expect(page.getByTestId("offline-chip")).toHaveCount(0);
  await page.context().setOffline(true);
  await expect(page.getByTestId("offline-chip")).toContainText("You're offline");
  await page.context().setOffline(false);
  await expect(page.getByTestId("offline-chip")).toHaveCount(0);
});

test("phone: the offline banner stays on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.context().setOffline(true);
  const chip = page.getByTestId("offline-chip");
  await expect(chip).toBeVisible();
  const box = await chip.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  await page.context().setOffline(false);
  await expect(chip).toHaveCount(0);
});
