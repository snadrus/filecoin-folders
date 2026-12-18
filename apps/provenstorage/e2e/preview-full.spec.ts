import { expect, test } from "@playwright/test";

test("a preview can fill the screen", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "hello.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello preview"),
  });
  await page.getByTestId("entry").filter({ hasText: "hello.txt" }).dblclick();
  await expect(page.getByTestId("preview-text")).toHaveText("hello preview");
  await page.getByTestId("preview-fullscreen").click();
  await expect.poll(() => page.evaluate(() => document.fullscreenElement?.className ?? "")).toContain("preview");
  await page.getByTestId("preview-fullscreen").click();
  await expect.poll(() => page.evaluate(() => document.fullscreenElement)).toBeNull();
});

test("phone: the full screen button stays on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "hello.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello preview"),
  });
  await page.getByTestId("entry").filter({ hasText: "hello.txt" }).dblclick();
  const button = page.getByTestId("preview-fullscreen");
  await expect(button).toBeVisible();
  const box = await button.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  await button.click();
  await expect.poll(() => page.evaluate(() => document.fullscreenElement?.className ?? "")).toContain("preview");
});
