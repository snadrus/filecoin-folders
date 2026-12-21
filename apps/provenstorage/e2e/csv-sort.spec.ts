import { expect, test } from "@playwright/test";

const csv = "name,size\nbeta,2\nalpha,10\ncarol,1\n";

test("a spreadsheet preview sorts by a column", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "sizes.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(csv),
  });
  await page.getByTestId("entry").filter({ hasText: "sizes.csv" }).dblclick();
  const table = page.getByTestId("preview-table");
  await expect(table.locator("td").first()).toHaveText("beta");
  await table.getByTestId("csv-sort").first().click();
  await expect(table.locator("td").first()).toHaveText("alpha");
  await table.getByTestId("csv-sort").nth(1).click();
  await expect(table.locator("td").first()).toHaveText("carol");
  await table.getByTestId("csv-sort").nth(1).click();
  await expect(table.locator("td").first()).toHaveText("alpha");
});

test("phone: a spreadsheet preview stays on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "sizes.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(csv),
  });
  await page.getByTestId("entry").filter({ hasText: "sizes.csv" }).dblclick();
  const table = page.getByTestId("preview-table");
  await expect(table.locator("td").first()).toHaveText("beta");
  await table.getByTestId("csv-sort").first().click();
  await expect(table.locator("td").first()).toHaveText("alpha");
  const box = await table.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
