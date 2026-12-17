import { expect, test } from "@playwright/test";

async function upload(page: import("@playwright/test").Page) {
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello from the card"),
  });
  await expect(page.getByTestId("entry").filter({ hasText: "notes.txt" })).toBeVisible();
  const panel = page.getByTestId("upload-panel");
  await expect(panel.getByTestId("upload-title")).toContainText("1 upload complete");
  if ((await panel.getAttribute("data-collapsed")) === "true") await page.getByTestId("toggle-uploads").click();
  return panel;
}

test("a finished upload opens from the transfer card", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  const panel = await upload(page);
  await panel.getByTestId("open-upload").click();
  await expect(page.getByTestId("preview-text")).toContainText("hello from the card");
});

test("phone: a finished upload opens from the card", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  const panel = await upload(page);
  const button = panel.getByTestId("open-upload");
  const box = await button.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  await button.click();
  await expect(page.getByTestId("preview-text")).toContainText("hello from the card");
});
