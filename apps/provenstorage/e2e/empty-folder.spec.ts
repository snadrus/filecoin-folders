import { expect, test } from "@playwright/test";

test("an empty folder offers a new folder", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("empty-new-folder").click();
  await page.getByTestId("dialog-input").fill("Docs");
  await page.getByTestId("dialog-submit").click();
  await expect(page.getByTestId("entry").filter({ hasText: "Docs" })).toBeVisible();
  await expect(page.getByTestId("empty")).toHaveCount(0);
});

test("phone: empty-folder actions stay on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  for (const id of ["empty-upload", "empty-new-folder"]) {
    const box = await page.getByTestId(id).boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  }
  await page.getByTestId("empty-new-folder").click();
  await expect(page.getByTestId("dialog-input")).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
