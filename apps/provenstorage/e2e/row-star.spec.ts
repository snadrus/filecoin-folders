import { expect, test } from "@playwright/test";

async function upload(page: import("@playwright/test").Page) {
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello"),
  });
  await expect(page.getByTestId("entry").filter({ hasText: "notes.txt" })).toBeVisible();
}

function star(page: import("@playwright/test").Page) {
  return page.getByTestId("entry").filter({ hasText: "notes.txt" }).getByTestId("row-star");
}

test("a star on the row adds and removes Starred", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await upload(page);
  const button = star(page);
  await expect(button).toHaveAttribute("aria-pressed", "false");
  await button.click();
  await expect(button).toHaveAttribute("aria-pressed", "true");
  await page.getByTestId("nav-starred").click();
  await expect(page.getByTestId("entry").filter({ hasText: "notes.txt" })).toBeVisible();
  await star(page).click();
  await expect(page.getByTestId("entry").filter({ hasText: "notes.txt" })).toHaveCount(0);
});

test("phone: the row star stays on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await upload(page);
  const button = star(page);
  const box = await button.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  await button.click();
  await expect(button).toHaveAttribute("aria-pressed", "true");
  await page.getByTestId("menu-button").click();
  await page.getByTestId("nav-starred").click();
  await expect(page.getByTestId("entry").filter({ hasText: "notes.txt" })).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
