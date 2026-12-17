import { expect, test } from "@playwright/test";

test("search has a name", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  const search = page.getByRole("searchbox", { name: "Search in ProvenStorage" });
  await expect(search).toBeVisible();
  await search.fill("notes");
  await expect(search).toHaveValue("notes");
  await expect(page.getByRole("searchbox", { name: "Search in ProvenStorage" })).toBeVisible();
});

test("phone: the named search stays on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.getByTestId("search-box").click();
  const search = page.getByRole("searchbox", { name: "Search in ProvenStorage" });
  await expect(search).toBeVisible();
  const box = await search.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
