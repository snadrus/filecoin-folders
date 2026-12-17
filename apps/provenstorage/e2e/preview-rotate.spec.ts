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

test("an image preview rotates clockwise", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await openImage(page);
  const image = page.getByTestId("preview-image");
  await page.getByTestId("preview-rotate").click();
  await expect(image).toHaveAttribute("style", /rotate\(90deg\)/);
  await page.getByTestId("preview-rotate").click();
  await expect(image).toHaveAttribute("style", /rotate\(180deg\)/);
  await page.getByTestId("preview-zoom-in").click();
  await expect(image).toHaveAttribute("style", /width:\s*150%/);
  await expect(image).toHaveAttribute("style", /rotate\(180deg\)/);
});

test("phone: rotate stays on the image preview", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await openImage(page);
  const button = page.getByTestId("preview-rotate");
  await button.click();
  await expect(page.getByTestId("preview-image")).toHaveAttribute("style", /rotate\(90deg\)/);
  const box = await button.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
