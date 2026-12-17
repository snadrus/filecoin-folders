import { expect, test } from "@playwright/test";

test("the file area is a named main landmark", async ({ page }) => {
  await page.goto("/");
  const main = page.getByRole("main", { name: "Files" });
  await expect(main.getByTestId("browser")).toBeVisible();
  await expect(main.getByTestId("nav-drive")).toHaveCount(0);
});

test("phone: the named file area stays on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  const main = page.getByRole("main", { name: "Files" });
  await expect(main.getByTestId("browser")).toBeVisible();
  const box = await main.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
