import { expect, test } from "@playwright/test";

async function twoFiles(page: import("@playwright/test").Page) {
  await page.getByTestId("file-input").setInputFiles([
    { name: "a.txt", mimeType: "text/plain", buffer: Buffer.from("a") },
    { name: "b.txt", mimeType: "text/plain", buffer: Buffer.from("b") },
  ]);
}

test("the toolbar counts the selection", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await twoFiles(page);
  await expect(page.getByTestId("selection-count")).toHaveText("2 selected");
  const browser = await page.getByTestId("browser").boundingBox();
  await page.mouse.click(browser!.x + 24, browser!.y + browser!.height - 24);
  await expect(page.getByTestId("selection-count")).toHaveCount(0);
  await page.getByTestId("entry").filter({ hasText: "a.txt" }).click();
  await expect(page.getByTestId("selection-count")).toHaveText("1 selected");
  await page.getByTestId("entry").filter({ hasText: "b.txt" }).click({ modifiers: ["Shift"] });
  await expect(page.getByTestId("selection-count")).toHaveText("2 selected");
  const again = await page.getByTestId("browser").boundingBox();
  await page.mouse.click(again!.x + 24, again!.y + again!.height - 24);
  await expect(page.getByTestId("selection-count")).toHaveCount(0);
});

test("phone: the selection count stays on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await twoFiles(page);
  const count = page.getByTestId("selection-count");
  await expect(count).toHaveText("2 selected");
  const box = await count.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
