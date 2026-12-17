import { expect, test, type Page } from "@playwright/test";

async function upload(page: Page) {
  await page.getByTestId("file-input").setInputFiles([
    { name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("n") },
    { name: "report.txt", mimeType: "text/plain", buffer: Buffer.from("r") },
    { name: "budget.txt", mimeType: "text/plain", buffer: Buffer.from("b") },
  ]);
  await expect(page.getByTestId("entry").filter({ hasText: "report.txt" })).toBeVisible();
}

function selected(page: Page) {
  return page.locator("[data-testid=entry][aria-selected=true]").first();
}

test("typing a name jumps to that file", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await upload(page);
  await page.getByTestId("browser").click();
  await page.keyboard.press("r");
  await expect(selected(page)).toContainText("report.txt");
  await page.waitForTimeout(900);
  await page.keyboard.press("b");
  await expect(selected(page)).toContainText("budget.txt");
  await page.keyboard.press("Control+/");
  await expect(page.getByTestId("shortcuts-dialog")).toContainText("Type the name");
});

test("phone: typing a name stays on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await upload(page);
  await page.getByTestId("browser").click();
  await page.keyboard.press("n");
  await expect(selected(page)).toContainText("notes.txt");
  const box = await selected(page).boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
