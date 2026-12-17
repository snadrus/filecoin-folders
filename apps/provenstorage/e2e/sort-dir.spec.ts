import { expect, test, type Page } from "@playwright/test";

async function names(page: Page): Promise<string[]> {
  return page.locator("[data-testid=entry] .name").allTextContents();
}

test("reverse sort flips the list and stays after a reload", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles([
    { name: "a.txt", mimeType: "text/plain", buffer: Buffer.from("a") },
    { name: "z.txt", mimeType: "text/plain", buffer: Buffer.from("z") },
  ]);
  await expect.poll(() => names(page)).toEqual(["a.txt", "z.txt"]);
  await page.getByTestId("sort-dir").click();
  await expect.poll(() => names(page)).toEqual(["z.txt", "a.txt"]);
  await page.reload();
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await expect.poll(() => names(page)).toEqual(["z.txt", "a.txt"]);
});

test("phone: reverse sort works in the grid and stays on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles([
    { name: "a.txt", mimeType: "text/plain", buffer: Buffer.from("a") },
    { name: "z.txt", mimeType: "text/plain", buffer: Buffer.from("z") },
  ]);
  await page.getByTestId("view-grid").click();
  await page.getByTestId("sort-dir").click();
  await expect.poll(() => names(page)).toEqual(["z.txt", "a.txt"]);
  const box = await page.getByTestId("sort-dir").boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
