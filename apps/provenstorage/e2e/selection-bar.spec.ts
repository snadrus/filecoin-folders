import { expect, test } from "@playwright/test";

test("a selection can be copied from the selection bar", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles([
    { name: "a.txt", mimeType: "text/plain", buffer: Buffer.from("a") },
    { name: "b.txt", mimeType: "text/plain", buffer: Buffer.from("b") },
  ]);
  await expect(page.getByTestId("entry").filter({ hasText: "b.txt" })).toBeVisible();
  await page.getByTestId("entry").filter({ hasText: "a.txt" }).click();
  await page.getByTestId("entry").filter({ hasText: "b.txt" }).click({ modifiers: ["Control"] });
  const bar = page.getByTestId("selection-bar");
  await expect(bar).toBeVisible();
  await expect(bar.getByTestId("batch-count")).toHaveText("2 selected");
  await bar.getByTestId("batch-copy").click();
  await expect(page.getByTestId("entry").filter({ hasText: "a (copy).txt" })).toBeVisible();
  await expect(page.getByTestId("entry").filter({ hasText: "b (copy).txt" })).toBeVisible();
});

test("phone: the selection bar stays on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello"),
  });
  await page.getByTestId("entry").filter({ hasText: "notes.txt" }).click();
  const bar = page.getByTestId("selection-bar");
  await expect(bar.getByTestId("batch-copy")).toBeVisible();
  const box = await bar.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(391);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
