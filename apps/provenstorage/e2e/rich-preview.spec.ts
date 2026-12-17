import { expect, test } from "@playwright/test";

test("markdown and json previews are formatted", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "readme.md",
    mimeType: "text/markdown",
    buffer: Buffer.from("# Hello\n\n- one\n- **two**\n\n<script>alert(1)</script>\n"),
  });
  await page.getByTestId("entry").filter({ hasText: "readme.md" }).dblclick();
  const md = page.getByTestId("preview-markdown");
  await expect(md.getByRole("heading", { name: "Hello" })).toBeVisible();
  await expect(md.locator("li").nth(1)).toHaveText("two");
  await expect(md).toContainText("<script>");
  await page.getByRole("button", { name: "Close preview" }).click();
  await page.getByTestId("file-input").setInputFiles({
    name: "data.json",
    mimeType: "application/json",
    buffer: Buffer.from('{"b":1,"a":2}'),
  });
  await page.getByTestId("entry").filter({ hasText: "data.json" }).dblclick();
  await expect(page.getByTestId("preview-json")).toContainText('"a": 2');
});

test("phone: a markdown preview stays on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "readme.md",
    mimeType: "text/markdown",
    buffer: Buffer.from("# Hello\n\nA short note.\n"),
  });
  await page.getByTestId("entry").filter({ hasText: "readme.md" }).dblclick();
  const md = page.getByTestId("preview-markdown");
  await expect(md.getByRole("heading", { name: "Hello" })).toBeVisible();
  const box = await md.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
