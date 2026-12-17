import { expect, test } from "@playwright/test";

test("the search box has a clear button", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles([
    { name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("hello") },
    { name: "other.txt", mimeType: "text/plain", buffer: Buffer.from("there") },
  ]);
  await page.getByTestId("search").fill("notes");
  await expect(page.getByTestId("entry").filter({ hasText: "other.txt" })).toHaveCount(0);
  await page.getByTestId("clear-search").click();
  await expect(page.getByTestId("search")).toHaveValue("");
  await expect(page.getByTestId("clear-search")).toHaveCount(0);
  await expect(page.getByTestId("entry").filter({ hasText: "other.txt" })).toBeVisible();
  await expect(page.getByTestId("entry").filter({ hasText: "notes.txt" })).toBeVisible();
});

test("phone: the clear button stays on screen and clears the search", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles([
    { name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("hello") },
    { name: "other.txt", mimeType: "text/plain", buffer: Buffer.from("there") },
  ]);
  await page.getByTestId("search-box").click();
  await page.getByTestId("search").pressSequentially("notes");
  const clear = page.getByTestId("clear-search");
  await expect(clear).toBeVisible();
  const box = await clear.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  await clear.click();
  await expect(page.getByTestId("search")).toHaveValue("");
  await expect(page.getByTestId("entry").filter({ hasText: "other.txt" })).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
