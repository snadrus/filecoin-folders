import { expect, test } from "@playwright/test";

test("a search replaces the breadcrumb with Search results", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await expect(page.getByTestId("breadcrumb").filter({ hasText: "My Folders" })).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello"),
  });
  await page.getByTestId("search").fill("note");
  await expect(page.getByTestId("search-crumb")).toHaveText("Search results");
  await expect(page.getByTestId("breadcrumb")).toHaveCount(0);
  await page.getByTestId("clear-search").click();
  await expect(page.getByTestId("search-crumb")).toHaveCount(0);
  await expect(page.getByTestId("breadcrumb").filter({ hasText: "My Folders" })).toBeVisible();
});

test("phone: Search results stays on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.getByTestId("search-box").click();
  await page.getByTestId("search").pressSequentially("a");
  const crumb = page.getByTestId("search-crumb");
  await expect(crumb).toHaveText("Search results");
  const box = await crumb.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
