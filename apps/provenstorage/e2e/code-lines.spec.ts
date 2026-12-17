import { expect, test } from "@playwright/test";

const source = 'const name = "hi"\nreturn name\n';

test("a code preview numbers its lines", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "app.js",
    mimeType: "text/javascript",
    buffer: Buffer.from(source),
  });
  await page.getByTestId("entry").filter({ hasText: "app.js" }).dblclick();
  const code = page.getByTestId("preview-code");
  await expect(code.getByTestId("code-no").nth(0)).toHaveText("1");
  await expect(code.getByTestId("code-no").nth(1)).toHaveText("2");
  await expect(code.locator(".tok-kw").first()).toHaveText("const");
});

test("phone: numbered code stays on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "app.js",
    mimeType: "text/javascript",
    buffer: Buffer.from(source),
  });
  await page.getByTestId("entry").filter({ hasText: "app.js" }).dblclick();
  const code = page.getByTestId("preview-code");
  await expect(code.getByTestId("code-no").nth(1)).toHaveText("2");
  const box = await code.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
