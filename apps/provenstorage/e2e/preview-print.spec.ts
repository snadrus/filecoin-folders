import { expect, test } from "@playwright/test";

test("a preview can print the file", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello preview"),
  });
  await page.getByTestId("entry").filter({ hasText: "notes.txt" }).dblclick();
  await expect(page.getByTestId("preview-text")).toHaveText("hello preview");
  await page.evaluate(() => {
    (window as unknown as { printed?: boolean }).printed = false;
    window.print = () => {
      (window as unknown as { printed?: boolean }).printed = true;
    };
  });
  await page.getByTestId("preview-print").click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { printed?: boolean }).printed)).toBe(true);
});

test("phone: the preview print button stays on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello preview"),
  });
  await page.getByTestId("entry").filter({ hasText: "notes.txt" }).dblclick();
  const button = page.getByTestId("preview-print");
  await expect(button).toBeVisible();
  const box = await button.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  await page.evaluate(() => {
    (window as unknown as { printed?: boolean }).printed = false;
    window.print = () => {
      (window as unknown as { printed?: boolean }).printed = true;
    };
  });
  await button.click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { printed?: boolean }).printed)).toBe(true);
});
