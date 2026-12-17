import { expect, test, type Page } from "@playwright/test";

async function chord(page: Page, letter: string) {
  await page.keyboard.press("Alt+g");
  await page.keyboard.press(letter);
}

test("Alt+G then I, A, or U moves focus", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello"),
  });
  const file = page.getByTestId("entry").filter({ hasText: "notes.txt" });
  await expect(file).toBeVisible();
  await page.getByTestId("nav-drive").focus();
  await chord(page, "i");
  await expect(file).toBeFocused();
  await expect(file).toHaveAttribute("aria-selected", "true");
  await chord(page, "u");
  const uploads = page.getByTestId("upload-panel");
  if (await uploads.count()) await expect(uploads).toBeFocused();
  else await expect(page.getByTestId("txlog-toggle")).toBeFocused();
  const download = page.waitForEvent("download");
  await page.keyboard.press("Shift+D");
  await download;
  await chord(page, "a");
  await expect(page.getByTestId("download-queue")).toBeFocused();
});

test("phone: Alt+G then I keeps the file on screen", async ({ page }) => {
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
  await page.getByTestId("file-menu").focus();
  await chord(page, "i");
  await expect(file).toBeFocused();
  const box = await file.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
