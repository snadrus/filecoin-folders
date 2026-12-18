import { expect, test } from "@playwright/test";

test("the toolbar count is announced", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello"),
  });
  const selected = page.getByTestId("selection-count");
  await expect(selected).toHaveText("1 selected");
  await expect(selected).toHaveAttribute("role", "status");
  await page.getByTestId("select-all").click();
  const count = page.getByTestId("item-count");
  await expect(count).toHaveText("1 file");
  await expect(count).toHaveAttribute("aria-live", "polite");
});

test("phone: the announced count stays on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello"),
  });
  const selected = page.getByTestId("selection-count");
  await expect(selected).toHaveText("1 selected");
  const box = await selected.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
