import { expect, test } from "@playwright/test";

async function chord(page: import("@playwright/test").Page) {
  await page.keyboard.press("Alt+g");
  await page.keyboard.press("c");
}

test("Alt+G then C focuses the file list", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("nav-drive").focus();
  await chord(page);
  await expect(page.getByTestId("browser")).toBeFocused();
});

test("phone: the file list stays on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await chord(page);
  const list = page.getByTestId("browser");
  await expect(list).toBeFocused();
  const box = await list.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
