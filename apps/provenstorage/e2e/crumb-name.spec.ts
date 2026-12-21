import { expect, test } from "@playwright/test";

test("the folder path is a named navigation", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  const path = page.getByRole("navigation", { name: "Folder path" });
  await expect(path.getByTestId("breadcrumb")).toBeVisible();
  await page.getByTestId("search").fill("zzzz-missing");
  const results = page.getByRole("navigation", { name: "Search results" });
  await expect(results.getByTestId("search-crumb")).toHaveText("Search results");
});

test("phone: the named folder path stays on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  const path = page.getByRole("navigation", { name: "Folder path" });
  await expect(path.getByTestId("breadcrumb")).toBeVisible();
  const box = await path.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  await page.getByTestId("search-box").click();
  await page.getByTestId("search").pressSequentially("zzzz-missing");
  const results = page.getByRole("navigation", { name: "Search results" });
  await expect(results.getByTestId("search-crumb")).toBeVisible();
  const found = await results.boundingBox();
  expect(found!.x).toBeGreaterThanOrEqual(0);
  expect(found!.x + found!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
