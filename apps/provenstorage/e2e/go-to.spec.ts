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

test("G then a letter jumps to Trash, and G then another letter finds a file", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles([
    { name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("hello") },
    { name: "goals.txt", mimeType: "text/plain", buffer: Buffer.from("goals") },
  ]);
  await page.getByTestId("browser").click();
  await page.keyboard.press("g");
  await page.keyboard.press("t");
  await expect(page.getByTestId("empty")).toHaveText("Trash is empty");
  await page.keyboard.press("g");
  await page.keyboard.press("n");
  await expect(page.getByTestId("entry").filter({ hasText: "goals.txt" })).toBeVisible();
  await page.keyboard.press("g");
  await page.keyboard.press("o");
  await expect(page.locator("[data-testid=entry][aria-selected=true]").first()).toContainText("goals.txt");
  await page.getByTestId("entry").filter({ hasText: "notes.txt" }).click();
  await page.keyboard.press("g");
  await page.waitForTimeout(700);
  await expect(page.locator("[data-testid=entry][aria-selected=true]").first()).toContainText("goals.txt");
});

test("phone: G then N stays on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello"),
  });
  await page.keyboard.press("g");
  await page.keyboard.press("t");
  await expect(page.getByTestId("empty")).toHaveText("Trash is empty");
  await page.keyboard.press("g");
  await page.keyboard.press("n");
  await expect(page.getByTestId("entry").filter({ hasText: "notes.txt" })).toBeVisible();
  const box = await page.getByTestId("browser").boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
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
