import { expect, test, type Page } from "@playwright/test";

async function showCount(page: Page) {
  const all = page.getByTestId("select-all");
  await expect(all).toBeVisible();
  if ((await all.getAttribute("aria-checked")) === "true") await all.click();
  await expect(page.getByTestId("selection-count")).toHaveCount(0);
}

test("a search counts results", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles([
    { name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("a") },
    { name: "photo.png", mimeType: "image/png", buffer: Buffer.from("b") },
  ]);
  await expect(page.getByTestId("selection-count")).toHaveText("2 selected");
  await showCount(page);
  await expect(page.getByTestId("item-count")).toHaveText("2 files");
  await page.getByTestId("search").fill("note");
  await expect(page.getByTestId("entry")).toHaveCount(1);
  await showCount(page);
  await expect(page.getByTestId("item-count")).toHaveText("1 result");
  await page.getByTestId("search").fill("o");
  await expect(page.getByTestId("entry")).toHaveCount(2);
  await showCount(page);
  await expect(page.getByTestId("item-count")).toHaveText("2 results");
});

test("phone: the result count stays on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles([
    { name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("a") },
    { name: "photo.png", mimeType: "image/png", buffer: Buffer.from("b") },
  ]);
  await expect(page.getByTestId("selection-count")).toHaveText("2 selected");
  await page.getByTestId("search-box").click();
  await page.getByTestId("search").pressSequentially("o");
  await expect(page.getByTestId("entry")).toHaveCount(2);
  await showCount(page);
  const count = page.getByTestId("item-count");
  await expect(count).toHaveText("2 results");
  const box = await count.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
