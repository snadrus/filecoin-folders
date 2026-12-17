import { expect, test } from "@playwright/test";

async function uploadPair(page: import("@playwright/test").Page) {
  await page.getByTestId("file-input").setInputFiles([
    { name: "aaa.txt", mimeType: "text/plain", buffer: Buffer.from("a") },
    { name: "zzz.txt", mimeType: "text/plain", buffer: Buffer.from("z") },
  ]);
  await expect(page.getByTestId("entry").filter({ hasText: "zzz.txt" })).toBeVisible();
}

test("Ctrl+Down moves focus and leaves the selection", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await uploadPair(page);
  const first = page.getByTestId("entry").filter({ hasText: "aaa.txt" });
  const second = page.getByTestId("entry").filter({ hasText: "zzz.txt" });
  await first.click();
  await page.keyboard.press("Control+ArrowDown");
  await expect(first).toHaveAttribute("aria-selected", "true");
  await expect(second).toHaveAttribute("aria-selected", "false");
  await expect(second).toBeFocused();
  await page.keyboard.press("Control+/");
  await expect(page.getByTestId("shortcuts-dialog")).toContainText("Ctrl+↑");
});

test("phone: Ctrl+Down keeps the next row on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await uploadPair(page);
  const first = page.getByTestId("entry").filter({ hasText: "aaa.txt" });
  const second = page.getByTestId("entry").filter({ hasText: "zzz.txt" });
  await first.click();
  await page.keyboard.press("Control+ArrowDown");
  await expect(first).toHaveAttribute("aria-selected", "true");
  await expect(second).toBeFocused();
  const box = await second.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
