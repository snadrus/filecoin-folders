import { expect, test, type Page } from "@playwright/test";

async function chord(page: Page) {
  await page.keyboard.press("Alt+g");
  await page.keyboard.press("k");
}

test("Alt+G then K focuses the latest message", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.keyboard.press("Shift+D");
  const toast = page.getByTestId("toast").filter({ hasText: "Nothing here to download." });
  await expect(toast).toBeVisible();
  await chord(page);
  await expect(toast).toBeFocused();
});

test("phone: a last-message note stays on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await chord(page);
  const toast = page.getByTestId("toast").filter({ hasText: "No recent message." });
  await expect(toast).toBeVisible();
  await expect(toast).toBeFocused();
  const box = await toast.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
