import { expect, test } from "@playwright/test";

test("a code file preview colors keywords", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "app.js",
    mimeType: "text/javascript",
    buffer: Buffer.from('const name = "hi"\n// note\n'),
  });
  await page.getByTestId("entry").filter({ hasText: "app.js" }).dblclick();
  const code = page.getByTestId("preview-code");
  await expect(code.locator(".tok-kw").first()).toHaveText("const");
  await expect(code.locator(".tok-lit").first()).toHaveText('"hi"');
});

test("phone: a code preview stays on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "app.js",
    mimeType: "text/javascript",
    buffer: Buffer.from('const name = "hi"\n'),
  });
  await page.getByTestId("entry").filter({ hasText: "app.js" }).dblclick();
  const code = page.getByTestId("preview-code");
  await expect(code.locator(".tok-kw").first()).toHaveText("const");
  const box = await code.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
