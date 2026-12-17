import { expect, test } from "@playwright/test";

test("the sort choice stays after a reload", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("sort-select").selectOption("size");
  await page.reload();
  await expect(page.getByTestId("sort-select")).toHaveValue("size");
});

test("phone: the sort menu fits the toolbar", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const sort = page.getByTestId("sort-select");
  await expect(sort).toBeVisible();
  await sort.selectOption("mtime");
  await page.reload();
  await expect(sort).toHaveValue("mtime");
  const box = await sort.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
