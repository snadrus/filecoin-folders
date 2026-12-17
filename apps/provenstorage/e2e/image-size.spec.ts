import { expect, test, type Page } from "@playwright/test";

const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

async function openImage(page: Page) {
  await page.getByTestId("file-input").setInputFiles({
    name: "dot.png",
    mimeType: "image/png",
    buffer: png,
  });
  await page.getByTestId("entry").filter({ hasText: "dot.png" }).dblclick();
  await expect(page.getByTestId("preview-image")).toBeVisible();
}

test("an image preview shows its pixel size", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await openImage(page);
  await expect(page.getByTestId("preview-dimensions")).toHaveText("1 × 1");
});

test("phone: the image size stays on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await openImage(page);
  const size = page.getByTestId("preview-dimensions");
  await expect(size).toHaveText("1 × 1");
  const box = await size.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
