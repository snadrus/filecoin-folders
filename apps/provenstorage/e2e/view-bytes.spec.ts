import { expect, test } from "@playwright/test";

test("the folder status totals the size of the files in view", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles([
    { name: "a.txt", mimeType: "text/plain", buffer: Buffer.from("a") },
    { name: "bb.txt", mimeType: "text/plain", buffer: Buffer.from("bb") },
  ]);
  await expect(page.getByTestId("selection-count")).toHaveText("2 selected");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("item-count")).toHaveText("2 files");
  await expect(page.getByTestId("view-bytes")).toHaveText("3 B");
  await page.getByTestId("entry").filter({ hasText: "a.txt" }).click();
  await expect(page.getByTestId("view-bytes")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("view-bytes")).toHaveText("3 B");
});

test("phone: the folder size stays on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "a.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("a"),
  });
  await expect(page.getByTestId("selection-count")).toHaveText("1 selected");
  await page.keyboard.press("Escape");
  const size = page.getByTestId("view-bytes");
  await expect(size).toHaveText("1 B");
  const box = await size.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
