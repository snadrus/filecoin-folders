import { expect, test } from "@playwright/test";

const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);
const pdf = Buffer.from("%PDF-1.1\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");

test("image, PDF, and text files open a preview", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles([
    { name: "dot.png", mimeType: "image/png", buffer: png },
    { name: "note.pdf", mimeType: "application/pdf", buffer: pdf },
    { name: "hello.txt", mimeType: "text/plain", buffer: Buffer.from("hello preview") },
  ]);
  await page.getByTestId("entry").filter({ hasText: "dot.png" }).dblclick();
  await expect(page.getByTestId("preview-image")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("preview")).toHaveCount(0);
  await page.getByTestId("entry").filter({ hasText: "note.pdf" }).dblclick();
  await expect(page.getByTestId("preview-pdf")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByTestId("entry").filter({ hasText: "hello.txt" }).dblclick();
  await expect(page.getByTestId("preview-text")).toHaveText("hello preview");
});

test("phone: a text preview fits the screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "hello.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello preview"),
  });
  await page.getByTestId("entry").filter({ hasText: "hello.txt" }).dblclick();
  const body = page.getByTestId("preview-text");
  await expect(body).toHaveText("hello preview");
  const box = await page.getByTestId("preview").boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
