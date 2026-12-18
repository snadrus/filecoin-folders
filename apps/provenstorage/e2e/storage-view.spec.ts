import { expect, test } from "@playwright/test";

test("storage lists the largest file first and can trash it", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-storage")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles([
    { name: "small.txt", mimeType: "text/plain", buffer: Buffer.from("hi") },
    { name: "big.bin", mimeType: "application/octet-stream", buffer: Buffer.alloc(4000, 1) },
  ]);
  await expect(page.getByTestId("entry").filter({ hasText: "big.bin" })).toBeVisible();
  await page.getByTestId("nav-storage").click();
  await expect(page.getByTestId("breadcrumb").filter({ hasText: "Storage" })).toBeVisible();
  await expect(page.getByTestId("entry").first()).toContainText("big.bin");
  await page.getByTestId("entry").filter({ hasText: "big.bin" }).getByTestId("storage-trash").click();
  await expect(page.getByTestId("entry").filter({ hasText: "big.bin" })).toHaveCount(0);
  await expect(page.getByTestId("entry").filter({ hasText: "small.txt" })).toBeVisible();
});

test("phone: storage stays on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello from a phone"),
  });
  await expect(page.getByTestId("entry").filter({ hasText: "notes.txt" })).toBeVisible();
  await page.getByTestId("menu-button").click();
  await page.getByTestId("nav-storage").click();
  const row = page.getByTestId("entry").filter({ hasText: "notes.txt" });
  await expect(row).toBeVisible();
  await expect(row.getByTestId("storage-trash")).toBeVisible();
  const box = await row.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(391);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
