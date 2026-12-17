import { expect, test } from "@playwright/test";

async function finishDownload(page: import("@playwright/test").Page) {
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello from the download"),
  });
  const file = page.getByTestId("entry").filter({ hasText: "notes.txt" });
  await expect(file).toBeVisible();
  await file.click();
  const download = page.waitForEvent("download");
  await page.keyboard.press("Shift+D");
  await download;
  const panel = page.getByTestId("upload-panel");
  await expect(panel.getByTestId("upload-title")).toContainText("download complete");
  if ((await panel.getAttribute("data-collapsed")) === "true") await page.getByTestId("toggle-uploads").click();
  return panel;
}

test("a finished download opens from the transfer card", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  const panel = await finishDownload(page);
  await panel.getByTestId("open-download").click();
  await expect(page.getByTestId("preview-text")).toContainText("hello from the download");
});

test("phone: a finished download opens from the card", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  const panel = await finishDownload(page);
  const button = panel.getByTestId("open-download");
  const box = await button.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  await button.click();
  await expect(page.getByTestId("preview-text")).toContainText("hello from the download");
});
