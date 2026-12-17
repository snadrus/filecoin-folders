import { expect, test } from "@playwright/test";

test("the toolbar counts folders and files when nothing is selected", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("new-button").click();
  await page.getByTestId("new-menu").getByRole("button", { name: "New folder" }).click();
  await page.getByTestId("dialog-input").fill("Docs");
  await page.getByTestId("dialog-submit").click();
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello"),
  });
  await expect(page.getByTestId("selection-count")).toHaveText("1 selected");
  const browser = await page.getByTestId("browser").boundingBox();
  await page.mouse.click(browser!.x + 24, browser!.y + browser!.height - 24);
  await expect(page.getByTestId("selection-count")).toHaveCount(0);
  await expect(page.getByTestId("item-count")).toHaveText("1 folder, 1 file");
});

test("phone: the item count stays on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles([
    { name: "a.txt", mimeType: "text/plain", buffer: Buffer.from("a") },
    { name: "b.txt", mimeType: "text/plain", buffer: Buffer.from("b") },
  ]);
  await expect(page.getByTestId("selection-count")).toHaveText("2 selected");
  await page.keyboard.press("Escape");
  const count = page.getByTestId("item-count");
  await expect(count).toHaveText("2 files");
  await expect(count).toBeVisible();
  const box = await count.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
