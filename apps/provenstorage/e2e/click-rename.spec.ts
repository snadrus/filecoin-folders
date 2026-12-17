import { expect, test, type Page } from "@playwright/test";

async function upload(page: Page) {
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello"),
  });
  await expect(page.getByTestId("entry").filter({ hasText: "notes.txt" })).toBeVisible();
}

test("a second click on the name opens rename", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await upload(page);
  const row = page.getByTestId("entry").filter({ hasText: "notes.txt" });
  await row.click();
  await row.locator(".name").click();
  const input = page.getByTestId("dialog-input");
  await expect(input).toBeVisible();
  await expect(input).toHaveValue("notes.txt");
});

test("a double-click opens the file", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await upload(page);
  await page.getByTestId("entry").filter({ hasText: "notes.txt" }).dblclick();
  await expect(page.getByTestId("preview-text")).toBeVisible();
  await expect(page.getByTestId("dialog-input")).toHaveCount(0);
});

test("phone: the rename dialog fits", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await upload(page);
  const row = page.getByTestId("entry").filter({ hasText: "notes.txt" });
  await row.click();
  await row.locator(".name").click();
  const input = page.getByTestId("dialog-input");
  await expect(input).toBeVisible();
  const box = await input.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
