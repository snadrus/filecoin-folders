import { expect, test } from "@playwright/test";

async function upload(page: import("@playwright/test").Page) {
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello"),
  });
  return page.getByTestId("entry").filter({ hasText: "notes.txt" });
}

test("Shift+Space toggles a file and Alt+V then D opens details", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  const row = await upload(page);
  await expect(row).toHaveAttribute("aria-selected", "true");
  await row.focus();
  await page.keyboard.press("Shift+Space");
  await expect(row).toHaveAttribute("aria-selected", "false");
  await page.keyboard.press("Shift+Space");
  await expect(row).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Alt+v");
  await page.keyboard.press("d");
  await expect(page.getByTestId("details")).toBeVisible();
  await expect(page.getByTestId("details")).toContainText("notes.txt");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+/");
  const dialog = page.getByTestId("shortcuts-dialog");
  await expect(dialog).toContainText("Shift+Space");
  await expect(dialog).toContainText("Alt+V, then D");
});

test("phone: details opened from the chord stay on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  const row = await upload(page);
  await row.focus();
  await page.keyboard.press("Alt+v");
  await page.keyboard.press("d");
  const details = page.getByTestId("details");
  await expect(details).toBeVisible();
  const box = await details.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
