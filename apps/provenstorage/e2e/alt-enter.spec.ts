import { expect, test } from "@playwright/test";

test("Alt+Enter opens details for the selected file", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello"),
  });
  await page.keyboard.press("Alt+Enter");
  await expect(page.getByTestId("details")).toBeVisible();
  await expect(page.getByTestId("detail-type")).toHaveText("Text");
  await expect(page.getByTestId("details")).toContainText("notes.txt");
});

test("phone: Alt+Enter opens the details sheet on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello"),
  });
  await page.keyboard.press("Alt+Enter");
  const details = page.getByTestId("details");
  await expect(details).toBeVisible();
  await expect(page.getByTestId("detail-type")).toHaveText("Text");
  const box = await details.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
