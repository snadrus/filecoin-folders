import { expect, test } from "@playwright/test";

test("the top bar is a named banner", async ({ page }) => {
  await page.goto("/");
  const banner = page.getByRole("banner", { name: "ProvenStorage" });
  await expect(banner.getByTestId("search")).toBeVisible();
  await expect(banner.getByTestId("account")).toBeVisible();
});

test("phone: the named top bar stays on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  const banner = page.getByRole("banner", { name: "ProvenStorage" });
  await expect(banner.getByTestId("menu-button")).toBeVisible();
  const box = await banner.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
