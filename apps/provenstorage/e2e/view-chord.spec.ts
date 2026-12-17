import { expect, test } from "@playwright/test";

async function chord(page: import("@playwright/test").Page) {
  await page.keyboard.press("Alt+v");
  await page.keyboard.press("l");
}

test("Alt+V then L switches list and grid", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await expect(page.getByTestId("view-list")).toHaveAttribute("aria-pressed", "true");
  await chord(page);
  await expect(page.getByTestId("view-grid")).toHaveAttribute("aria-pressed", "true");
  await chord(page);
  await expect(page.getByTestId("view-list")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Control+/");
  await expect(page.getByTestId("shortcuts-dialog")).toContainText("Alt+V, then L");
});

test("phone: Alt+V then L keeps the grid on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello"),
  });
  await chord(page);
  const file = page.getByTestId("entry").filter({ hasText: "notes.txt" });
  await expect(file).toBeVisible();
  await expect(page.getByTestId("view-grid")).toHaveAttribute("aria-pressed", "true");
  const box = await file.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
