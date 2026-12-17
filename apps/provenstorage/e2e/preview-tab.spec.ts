import { expect, test } from "@playwright/test";

test("a preview opens the file in a new tab", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello preview"),
  });
  await page.getByTestId("entry").filter({ hasText: "notes.txt" }).dblclick();
  await expect(page.getByTestId("preview-text")).toHaveText("hello preview");
  const popup = page.waitForEvent("popup");
  await page.getByTestId("preview-tab").click();
  const tab = await popup;
  await expect(tab).toHaveURL(/\/share\//);
  await tab.close();
});

test("phone: the preview new-tab button stays on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello preview"),
  });
  await page.getByTestId("entry").filter({ hasText: "notes.txt" }).dblclick();
  const button = page.getByTestId("preview-tab");
  await expect(button).toBeVisible();
  const box = await button.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  const popup = page.waitForEvent("popup");
  await button.click();
  const tab = await popup;
  await expect(tab).toHaveURL(/\/share\//);
  await tab.close();
});
