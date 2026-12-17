import { expect, test, type Page } from "@playwright/test";

async function chord(page: Page, letter: string) {
  await page.keyboard.press("Alt+g");
  await page.keyboard.press(letter);
}

test("Alt+G jumps to Recent, Trash, and My Folders", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello"),
  });
  await expect(page.getByTestId("entry").filter({ hasText: "notes.txt" })).toHaveCount(1);
  await chord(page, "r");
  await expect(page.getByTestId("entry").filter({ hasText: "notes.txt" })).toHaveCount(1);
  await chord(page, "t");
  await expect(page.getByTestId("empty")).toHaveText("Trash is empty");
  await chord(page, "d");
  await expect(page.getByTestId("entry").filter({ hasText: "notes.txt" })).toHaveCount(1);
});

test("phone: Alt+G jumps between places", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello"),
  });
  await chord(page, "s");
  await expect(page.getByTestId("empty")).toHaveText("No starred items");
  await chord(page, "n");
  await expect(page.getByTestId("entry").filter({ hasText: "notes.txt" })).toHaveCount(1);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
