import { expect, test } from "@playwright/test";

const pdf = Buffer.from(`%PDF-1.4
1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj
2 0 obj << /Type /Pages /Count 2 /Kids [3 0 R 4 0 R] >> endobj
3 0 obj << /Type /Page /Parent 2 0 R >> endobj
4 0 obj << /Type /Page /Parent 2 0 R >> endobj
%%EOF`);

test("a multi-page PDF preview can move between pages", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({ name: "notes.pdf", mimeType: "application/pdf", buffer: pdf });
  await page.getByTestId("entry").filter({ hasText: "notes.pdf" }).dblclick();
  await expect(page.getByTestId("pdf-page")).toHaveText("Page 1 of 2");
  await expect(page.getByTestId("pdf-prev")).toBeDisabled();
  await page.getByTestId("pdf-next").click();
  await expect(page.getByTestId("pdf-page")).toHaveText("Page 2 of 2");
  await expect(page.getByTestId("pdf-next")).toBeDisabled();
  await expect(page.getByTestId("preview-pdf")).toHaveAttribute("src", /#page=2$/);
});

test("phone: PDF page controls stay on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({ name: "notes.pdf", mimeType: "application/pdf", buffer: pdf });
  await page.getByTestId("entry").filter({ hasText: "notes.pdf" }).dblclick();
  const nav = page.getByTestId("pdf-pages");
  await expect(nav).toBeVisible();
  const box = await nav.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
