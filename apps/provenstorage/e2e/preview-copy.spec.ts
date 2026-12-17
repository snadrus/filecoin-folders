import { expect, test } from "@playwright/test";

test.beforeEach(async ({ context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
});

async function openNote(page: import("@playwright/test").Page) {
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello from the preview"),
  });
  await page.getByTestId("entry").filter({ hasText: "notes.txt" }).dblclick();
  await expect(page.getByTestId("preview-text")).toContainText("hello from the preview");
}

test("a text preview can be copied", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await openNote(page);
  await page.getByTestId("preview-copy").click();
  await expect(page.getByTestId("toast").filter({ hasText: "Text copied" })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("hello from the preview");
});

test("phone: copy stays on the text preview", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await openNote(page);
  const button = page.getByTestId("preview-copy");
  const box = await button.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  await button.click();
  await expect(page.getByTestId("toast").filter({ hasText: "Text copied" })).toBeVisible();
});
