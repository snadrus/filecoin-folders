import { expect, test } from "@playwright/test";

async function openNote(page: import("@playwright/test").Page) {
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello from the preview"),
  });
  await page.getByTestId("entry").filter({ hasText: "notes.txt" }).dblclick();
  await expect(page.getByTestId("preview-text")).toContainText("hello from the preview");
}

test("a text preview counts its words", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await openNote(page);
  await expect(page.getByTestId("preview-words")).toHaveText("4 words");
});

test("phone: the word count stays on the text preview", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await openNote(page);
  const count = page.getByTestId("preview-words");
  await expect(count).toHaveText("4 words");
  const box = await count.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
