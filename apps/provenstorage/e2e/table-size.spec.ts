import { expect, test } from "@playwright/test";

const csv = "name,size\nbeta,2\nalpha,10\ncarol,1\n";

async function openSheet(page: import("@playwright/test").Page) {
  await page.getByTestId("file-input").setInputFiles({
    name: "sizes.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(csv),
  });
  await page.getByTestId("entry").filter({ hasText: "sizes.csv" }).dblclick();
  await expect(page.getByTestId("preview-table").locator("td").first()).toHaveText("beta");
}

test("a spreadsheet preview names its rows and columns", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await openSheet(page);
  await expect(page.getByTestId("table-size")).toHaveText("3 rows · 2 columns");
});

test("phone: the spreadsheet size stays on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await openSheet(page);
  const size = page.getByTestId("table-size");
  await expect(size).toHaveText("3 rows · 2 columns");
  const box = await size.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
