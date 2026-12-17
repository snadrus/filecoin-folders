import { expect, test, type Page } from "@playwright/test";

async function stubPrint(page: Page) {
  await page.evaluate(() => {
    const mark = () => {
      (window as unknown as { __printed: number }).__printed = ((window as unknown as { __printed?: number }).__printed ?? 0) + 1;
    };
    window.print = mark;
  });
}

test("Ctrl+P prints an open preview", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.keyboard.press("Control+p");
  await expect(page.getByTestId("toast").filter({ hasText: "Open a file to print it." })).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "hello.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello preview"),
  });
  await page.getByTestId("entry").filter({ hasText: "hello.txt" }).click();
  await page.keyboard.press("Control+Alt+P");
  await expect(page.getByTestId("preview-text")).toHaveText("hello preview");
  await stubPrint(page);
  await page.keyboard.press("Control+p");
  await expect.poll(() => page.evaluate(() => (window as unknown as { __printed?: number }).__printed ?? 0)).toBe(1);
  await page.emulateMedia({ media: "print" });
  await expect(page.getByTestId("nav-drive")).toBeHidden();
  await expect(page.getByTestId("preview-text")).toBeVisible();
});

test("phone: a printable preview stays on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "hello.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello preview"),
  });
  await page.getByTestId("entry").filter({ hasText: "hello.txt" }).click();
  await page.keyboard.press("Control+Alt+P");
  const preview = page.getByTestId("preview");
  await expect(page.getByTestId("preview-text")).toHaveText("hello preview");
  await stubPrint(page);
  await page.keyboard.press("Control+p");
  const box = await preview.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
