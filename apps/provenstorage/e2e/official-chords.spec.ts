import { expect, test } from "@playwright/test";

async function upload(page: import("@playwright/test").Page) {
  await page.getByTestId("file-input").setInputFiles({
    name: "hello.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello preview"),
  });
  await page.getByTestId("entry").filter({ hasText: "hello.txt" }).click();
}

test("Ctrl+Alt+S stars and Ctrl+Alt+P previews", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await upload(page);
  const star = page.getByTestId("entry").filter({ hasText: "hello.txt" }).getByTestId("row-star");
  await expect(star).toHaveAttribute("aria-pressed", "false");
  await page.keyboard.press("Control+Alt+S");
  await expect(star).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Control+Alt+P");
  await expect(page.getByTestId("preview-text")).toHaveText("hello preview");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+/");
  const dialog = page.getByTestId("shortcuts-dialog");
  await expect(dialog).toContainText("Ctrl+Alt+S");
  await expect(dialog).toContainText("Ctrl+Alt+P");
});

test("phone: Ctrl+Alt+P keeps the preview on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await upload(page);
  await page.keyboard.press("Control+Alt+P");
  const preview = page.getByTestId("preview");
  await expect(page.getByTestId("preview-text")).toHaveText("hello preview");
  const box = await preview.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
