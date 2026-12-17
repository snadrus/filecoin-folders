import { expect, test, type Page } from "@playwright/test";

async function upload(page: Page) {
  await page.getByTestId("file-input").setInputFiles([
    { name: "a.txt", mimeType: "text/plain", buffer: Buffer.from("aaa") },
    { name: "b.txt", mimeType: "text/plain", buffer: Buffer.from("bbb") },
    { name: "c.txt", mimeType: "text/plain", buffer: Buffer.from("ccc") },
  ]);
  await expect(page.getByTestId("entry").filter({ hasText: "c.txt" })).toBeVisible();
}

function title(page: Page) {
  return page.getByTestId("preview").locator("h2");
}

test("previous and next walk the open preview", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await upload(page);
  await page.getByTestId("entry").filter({ hasText: "b.txt" }).dblclick();
  await expect(title(page)).toHaveText("b.txt");
  await expect(page.getByTestId("preview-text")).toHaveText("bbb");
  await page.getByTestId("preview-next").click();
  await expect(title(page)).toHaveText("c.txt");
  await expect(page.getByTestId("preview-next")).toBeDisabled();
  await page.keyboard.press("ArrowLeft");
  await expect(title(page)).toHaveText("b.txt");
  await page.keyboard.press("ArrowLeft");
  await expect(title(page)).toHaveText("a.txt");
  await expect(page.getByTestId("preview-prev")).toBeDisabled();
});

test("phone: preview arrows stay on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await upload(page);
  await page.getByTestId("entry").filter({ hasText: "a.txt" }).dblclick();
  await expect(title(page)).toHaveText("a.txt");
  const next = page.getByTestId("preview-next");
  const box = await next.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  await next.click();
  await expect(title(page)).toHaveText("b.txt");
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
