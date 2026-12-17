import { expect, test } from "@playwright/test";

const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

async function openImage(page: import("@playwright/test").Page) {
  await page.getByTestId("file-input").setInputFiles({
    name: "dot.png",
    mimeType: "image/png",
    buffer: png,
  });
  await page.getByTestId("entry").filter({ hasText: "dot.png" }).dblclick();
  await expect(page.getByTestId("preview-image")).toBeVisible();
}

test("an image preview zooms in and out", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await openImage(page);
  const image = page.getByTestId("preview-image");
  await expect(page.getByTestId("preview-zoom-out")).toBeDisabled();
  await page.getByTestId("preview-zoom-in").click();
  await expect(image).toHaveAttribute("style", /width:\s*150%/);
  await page.keyboard.press("+");
  await expect(image).toHaveAttribute("style", /width:\s*200%/);
  await page.keyboard.press("-");
  await expect(image).toHaveAttribute("style", /width:\s*150%/);
  await page.keyboard.press("Escape");
  await page.getByTestId("file-input").setInputFiles({
    name: "hello.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello preview"),
  });
  await page.getByTestId("entry").filter({ hasText: "hello.txt" }).dblclick();
  await expect(page.getByTestId("preview-text")).toBeVisible();
  await expect(page.getByTestId("preview-zoom-in")).toHaveCount(0);
});

test("phone: image zoom stays on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await openImage(page);
  const zoom = page.getByTestId("preview-zoom-in");
  const box = await zoom.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  await zoom.click();
  await expect(page.getByTestId("preview-image")).toHaveAttribute("style", /width:\s*150%/);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
