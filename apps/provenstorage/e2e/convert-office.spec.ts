import { expect, test } from "@playwright/test";

test("converting uploads turns a csv into a ProvenGrid file", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("account").click();
  await page.getByTestId("convert-office").check();
  await page.getByTestId("file-input").setInputFiles({
    name: "Budget.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("Item,Amount\nPens,2"),
  });
  await expect(page.getByTestId("entry").filter({ hasText: "Budget.psgrid" })).toBeVisible();
  await expect(page.getByTestId("entry").filter({ hasText: "Budget.csv" })).toHaveCount(0);
});

test("phone: the convert setting stays on a 390px screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByTestId("account").click();
  const box = await page.getByTestId("convert-office").boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
