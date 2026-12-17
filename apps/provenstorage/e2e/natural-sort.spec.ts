import { expect, test, type Page } from "@playwright/test";

async function names(page: Page): Promise<string[]> {
  return page.locator("[data-testid=entry] .name").allTextContents();
}

test("names with numbers sort in counting order", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles([
    { name: "file10.txt", mimeType: "text/plain", buffer: Buffer.from("10") },
    { name: "file2.txt", mimeType: "text/plain", buffer: Buffer.from("2") },
  ]);
  await expect.poll(() => names(page)).toEqual(["file2.txt", "file10.txt"]);
});

test("phone: counted names stay on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles([
    { name: "file10.txt", mimeType: "text/plain", buffer: Buffer.from("10") },
    { name: "file2.txt", mimeType: "text/plain", buffer: Buffer.from("2") },
  ]);
  await expect.poll(() => names(page)).toEqual(["file2.txt", "file10.txt"]);
  const row = page.getByTestId("entry").filter({ hasText: "file10.txt" });
  await expect(row).toBeVisible();
  const box = await row.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
