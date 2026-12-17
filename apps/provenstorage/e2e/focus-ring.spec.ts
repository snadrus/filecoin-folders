import { expect, test } from "@playwright/test";

async function ringWidth(page: import("@playwright/test").Page, testId: string) {
  const target = page.getByTestId(testId);
  await target.focus();
  return target.evaluate((el) => parseFloat(getComputedStyle(el).outlineWidth));
}

test("keyboard focus draws a ring", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  expect(await ringWidth(page, "nav-drive")).toBeGreaterThan(0);
  expect(await ringWidth(page, "file-menu")).toBeGreaterThan(0);
});

test("phone: a focus ring stays inside the screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const menu = page.getByTestId("menu-button");
  await menu.focus();
  expect(await menu.evaluate((el) => parseFloat(getComputedStyle(el).outlineWidth))).toBeGreaterThan(0);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
