import { expect, test } from "@playwright/test";

test("a toast is announced", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.keyboard.press("Shift+D");
  const toast = page.getByTestId("toast").filter({ hasText: "Nothing here to download." });
  await expect(toast).toBeVisible();
  await expect(toast).toHaveAttribute("role", "status");
});

test("phone: an announced toast stays on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.keyboard.press("Shift+D");
  const toast = page.getByTestId("toast").filter({ hasText: "Nothing here to download." });
  await expect(toast).toHaveAttribute("role", "status");
  const box = await toast.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
