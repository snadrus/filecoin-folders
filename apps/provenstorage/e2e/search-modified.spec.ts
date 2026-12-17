import { expect, test } from "@playwright/test";

test("search can keep only items modified today", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "alpha.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("today"),
  });
  await page.getByTestId("search").fill("alpha");
  await expect(page.getByTestId("modified-today")).toBeVisible();
  await page.getByTestId("modified-today").click();
  await expect(page.getByTestId("entry").filter({ hasText: "alpha.txt" })).toHaveCount(1);
  await page.getByTestId("modified-any").click();
  await expect(page.getByTestId("entry").filter({ hasText: "alpha.txt" })).toHaveCount(1);
});

test("phone: modified chips stay in the scrolling row", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "alpha.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("today"),
  });
  await expect(page.getByTestId("entry").filter({ hasText: "alpha.txt" })).toBeVisible();
  await page.getByTestId("search-box").click();
  await page.getByTestId("search").pressSequentially("alpha");
  const chips = page.getByTestId("type-chips");
  await expect(page.getByTestId("modified-week")).toBeVisible();
  const box = await chips.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
