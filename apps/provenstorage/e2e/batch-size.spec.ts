import { expect, test } from "@playwright/test";

test("the selection bar totals the size of the selected files", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles([
    { name: "a.txt", mimeType: "text/plain", buffer: Buffer.from("a") },
    { name: "bb.txt", mimeType: "text/plain", buffer: Buffer.from("bb") },
  ]);
  await expect(page.getByTestId("entry").filter({ hasText: "bb.txt" })).toBeVisible();
  await page.getByTestId("entry").filter({ hasText: "a.txt" }).click();
  await page.getByTestId("entry").filter({ hasText: "bb.txt" }).click({ modifiers: ["Control"] });
  await expect(page.getByTestId("batch-count")).toHaveText("2 selected");
  await expect(page.getByTestId("batch-size")).toHaveText("3 B");
});

test("phone: the selection size stays on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "a.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("a"),
  });
  await page.getByTestId("entry").filter({ hasText: "a.txt" }).click();
  const size = page.getByTestId("batch-size");
  await expect(size).toHaveText("1 B");
  const box = await size.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
