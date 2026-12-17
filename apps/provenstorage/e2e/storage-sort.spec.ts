import { expect, test } from "@playwright/test";

test("storage can sort by name without changing My Folders", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-storage")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles([
    { name: "amber.txt", mimeType: "text/plain", buffer: Buffer.from("hi") },
    { name: "zebra.bin", mimeType: "application/octet-stream", buffer: Buffer.alloc(4000, 1) },
  ]);
  await expect(page.getByTestId("entry").filter({ hasText: "zebra.bin" })).toBeVisible();
  await page.getByTestId("sort-select").selectOption("mtime");
  await page.getByTestId("nav-storage").click();
  await expect(page.getByTestId("sort-select")).toHaveValue("size");
  await expect(page.getByTestId("entry").first()).toContainText("zebra.bin");
  await page.getByTestId("sort-select").selectOption("name");
  await expect(page.getByTestId("entry").first()).toContainText("amber.txt");
  await page.getByTestId("sort-dir").click();
  await expect(page.getByTestId("entry").first()).toContainText("zebra.bin");
  await page.getByTestId("nav-drive").click();
  await expect(page.getByTestId("sort-select")).toHaveValue("mtime");
});

test("phone: storage sort stays on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles([
    { name: "amber.txt", mimeType: "text/plain", buffer: Buffer.from("hi") },
    { name: "zebra.bin", mimeType: "application/octet-stream", buffer: Buffer.alloc(4000, 1) },
  ]);
  await page.getByTestId("menu-button").click();
  await page.getByTestId("nav-storage").click();
  await expect(page.getByTestId("entry").first()).toContainText("zebra.bin");
  await page.getByTestId("sort-select").selectOption("name");
  const row = page.getByTestId("entry").filter({ hasText: "amber.txt" });
  await expect(row).toBeVisible();
  const box = await row.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(391);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
