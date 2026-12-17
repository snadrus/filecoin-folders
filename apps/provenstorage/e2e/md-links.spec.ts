import { expect, test } from "@playwright/test";

const md = "# Notes\n\n[Docs](https://example.com/docs)\n\n[bad](javascript:alert(1))\n\n| Name | Size |\n| --- | --- |\n| Ada | 2 |\n";

test("a markdown preview shows links and a table", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.md",
    mimeType: "text/markdown",
    buffer: Buffer.from(md),
  });
  await page.getByTestId("entry").filter({ hasText: "notes.md" }).dblclick();
  const preview = page.getByTestId("preview-markdown");
  await expect(preview.getByRole("link", { name: "Docs" })).toHaveAttribute("href", "https://example.com/docs");
  await expect(preview.locator("a")).toHaveCount(1);
  await expect(preview.getByTestId("md-table").locator("td").first()).toHaveText("Ada");
});

test("phone: a markdown table stays on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.md",
    mimeType: "text/markdown",
    buffer: Buffer.from(md),
  });
  await page.getByTestId("entry").filter({ hasText: "notes.md" }).dblclick();
  const table = page.getByTestId("md-table");
  await expect(table.locator("td").first()).toHaveText("Ada");
  const box = await table.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
