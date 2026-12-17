import { expect, test } from "@playwright/test";

async function upload(page: import("@playwright/test").Page) {
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello preview"),
  });
  await expect(page.getByTestId("entry").filter({ hasText: "notes.txt" })).toBeVisible();
}

test("Enter in search opens the result", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await upload(page);
  await page.getByTestId("search").fill("notes");
  await page.getByTestId("search").press("Enter");
  await expect(page.getByTestId("preview-text")).toHaveText("hello preview");
});

test("phone: Enter in search keeps the preview on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await upload(page);
  await page.getByTestId("search-box").click();
  await page.getByTestId("search").pressSequentially("notes");
  await page.getByTestId("search").press("Enter");
  const preview = page.getByTestId("preview");
  await expect(page.getByTestId("preview-text")).toHaveText("hello preview");
  const box = await preview.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
