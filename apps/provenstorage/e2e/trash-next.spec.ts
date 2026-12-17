import { expect, test, type Page } from "@playwright/test";

async function upload(page: Page) {
  await page.getByTestId("file-input").setInputFiles([
    { name: "a.txt", mimeType: "text/plain", buffer: Buffer.from("a") },
    { name: "b.txt", mimeType: "text/plain", buffer: Buffer.from("b") },
    { name: "c.txt", mimeType: "text/plain", buffer: Buffer.from("c") },
  ]);
  await expect(page.getByTestId("entry").filter({ hasText: "c.txt" })).toBeVisible();
}

function selected(page: Page) {
  return page.locator("[data-testid=entry][aria-selected=true]");
}

test("trashing a file selects the next one", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await upload(page);
  await page.getByTestId("entry").filter({ hasText: "b.txt" }).click();
  await page.keyboard.press("Delete");
  await expect(page.getByTestId("entry").filter({ hasText: "b.txt" })).toHaveCount(0);
  await expect(selected(page)).toContainText("c.txt");
  await page.keyboard.press("Delete");
  await expect(selected(page)).toContainText("a.txt");
});

test("phone: trashing a file selects the next one", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await upload(page);
  await page.getByTestId("entry").filter({ hasText: "a.txt" }).locator(".row-more").click();
  await page.getByTestId("context-menu").getByRole("button", { name: "Move to trash", exact: true }).click();
  await expect(page.getByTestId("entry").filter({ hasText: "a.txt" })).toHaveCount(0);
  await expect(selected(page)).toContainText("b.txt");
  const box = await selected(page).boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
