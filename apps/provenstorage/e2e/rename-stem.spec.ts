import { expect, test } from "@playwright/test";

test("rename highlights the name and keeps the extension", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello"),
  });
  await page.getByTestId("entry").filter({ hasText: "notes.txt" }).click();
  await page.keyboard.press("F2");
  const input = page.getByTestId("dialog-input");
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("notes.txt");
  const range = await input.evaluate((el: HTMLInputElement) => [el.selectionStart, el.selectionEnd]);
  expect(range).toEqual([0, "notes".length]);
  await page.keyboard.type("memo");
  await expect(input).toHaveValue("memo.txt");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("entry").filter({ hasText: "notes.txt" })).toBeVisible();
});

test("phone: the rename field stays on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello"),
  });
  await page.getByTestId("entry").filter({ hasText: "notes.txt" }).getByTestId("row-more").click();
  await page.getByTestId("context-menu").getByRole("button", { name: "Rename" }).click();
  const input = page.getByTestId("dialog-input");
  await expect(input).toHaveValue("notes.txt");
  const range = await input.evaluate((el: HTMLInputElement) => [el.selectionStart, el.selectionEnd]);
  expect(range).toEqual([0, "notes".length]);
  const box = await input.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
