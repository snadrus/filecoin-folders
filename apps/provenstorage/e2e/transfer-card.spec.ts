import { expect, test } from "@playwright/test";

test("uploads and downloads share the status card", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello"),
  });
  const file = page.getByTestId("entry").filter({ hasText: "notes.txt" });
  await expect(file).toBeVisible();
  await file.click();
  const download = page.waitForEvent("download");
  await page.keyboard.press("Shift+D");
  await download;
  const panel = page.getByTestId("upload-panel");
  await expect(panel.getByTestId("upload-title")).toContainText("1 download complete");
  if ((await panel.getAttribute("data-collapsed")) === "true") await page.getByTestId("toggle-uploads").click();
  await expect(panel.getByTestId("download-finished")).toContainText("notes.txt");
  await expect(panel.locator(".upload-row").filter({ hasText: "notes.txt" })).toBeVisible();
});

test("phone: the transfer card stays on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello"),
  });
  const file = page.getByTestId("entry").filter({ hasText: "notes.txt" });
  await file.click();
  const download = page.waitForEvent("download");
  await page.keyboard.press("Shift+D");
  await download;
  const panel = page.getByTestId("upload-panel");
  await expect(panel.getByTestId("upload-title")).toContainText("download complete");
  const box = await panel.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(391);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
