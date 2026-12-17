import { expect, test } from "@playwright/test";

test("list and grid stay after a reload", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("view-grid").click();
  await expect(page.getByTestId("view-grid")).toHaveAttribute("aria-pressed", "true");
  await page.reload();
  await expect(page.getByTestId("view-grid")).toHaveAttribute("aria-pressed", "true");
  await page.getByTestId("view-list").click();
  await page.reload();
  await expect(page.getByTestId("view-list")).toHaveAttribute("aria-pressed", "true");
});

test("phone: the view buttons stay tappable", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const grid = page.getByTestId("view-grid");
  await expect(grid).toBeVisible();
  await grid.click();
  await page.reload();
  await expect(grid).toHaveAttribute("aria-pressed", "true");
  const box = await grid.boundingBox();
  expect(box!.width).toBeGreaterThanOrEqual(40);
  expect(box!.height).toBeGreaterThanOrEqual(40);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
