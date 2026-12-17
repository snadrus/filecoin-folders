import { expect, test } from "@playwright/test";

test("last opened puts the file you opened first", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles([
    { name: "a.txt", mimeType: "text/plain", buffer: Buffer.from("a") },
    { name: "b.txt", mimeType: "text/plain", buffer: Buffer.from("b") },
  ]);
  await page.getByTestId("entry").filter({ hasText: "b.txt" }).dblclick();
  await expect(page.getByTestId("preview-text")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByTestId("sort-select").selectOption("opened");
  await expect(page.getByTestId("entry").first()).toContainText("b.txt");
  await page.reload();
  await expect(page.getByTestId("sort-select")).toHaveValue("opened");
  await expect(page.getByTestId("entry").first()).toContainText("b.txt");
});

test("phone: last opened fits the toolbar", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  const sort = page.getByTestId("sort-select");
  await sort.selectOption("opened");
  await expect(sort).toHaveValue("opened");
  const box = await sort.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
