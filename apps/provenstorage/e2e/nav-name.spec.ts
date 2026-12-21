import { expect, test } from "@playwright/test";

test("the folder list is a named navigation", async ({ page }) => {
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: "Folders" });
  await expect(nav.getByTestId("nav-drive")).toBeVisible();
  await expect(nav.getByTestId("nav-recent")).toBeVisible();
  await expect(nav.getByTestId("nav-starred")).toBeVisible();
  await expect(nav.getByTestId("nav-trash")).toBeVisible();
});

test("phone: the named folder list stays on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.getByTestId("menu-button").click();
  const nav = page.getByRole("navigation", { name: "Folders" });
  await expect(nav.getByTestId("nav-drive")).toBeVisible();
  const box = await nav.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
