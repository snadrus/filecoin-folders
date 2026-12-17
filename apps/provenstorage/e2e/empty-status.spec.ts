import { expect, test } from "@playwright/test";

test("an empty search is announced", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("search").fill("zzzz-missing");
  const empty = page.getByTestId("empty");
  await expect(empty).toHaveText("No results");
  await expect(empty).toHaveAttribute("role", "status");
});

test("phone: the announced empty search stays on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.getByTestId("search-box").click();
  await page.getByTestId("search").pressSequentially("zzzz-missing");
  const empty = page.getByTestId("empty");
  await expect(empty).toHaveText("No results");
  await expect(empty).toHaveAttribute("role", "status");
  const box = await empty.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
