import { expect, test } from "@playwright/test";

test("storage can filter the largest files by type", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-storage")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles([
    { name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("hi") },
    { name: "photo.png", mimeType: "image/png", buffer: Buffer.alloc(2000, 1) },
  ]);
  await expect(page.getByTestId("entry").filter({ hasText: "photo.png" })).toBeVisible();
  await page.getByTestId("nav-storage").click();
  await expect(page.getByTestId("type-chips")).toBeVisible();
  await expect(page.getByTestId("entry").filter({ hasText: "photo.png" })).toBeVisible();
  await expect(page.getByTestId("entry").filter({ hasText: "notes.txt" })).toBeVisible();
  await page.getByTestId("type-image").click();
  await expect(page.getByTestId("entry").filter({ hasText: "photo.png" })).toBeVisible();
  await expect(page.getByTestId("entry").filter({ hasText: "notes.txt" })).toHaveCount(0);
});

test("phone: storage filters stay on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello"),
  });
  await expect(page.getByTestId("entry").filter({ hasText: "notes.txt" })).toBeVisible();
  await page.getByTestId("menu-button").click();
  await page.getByTestId("nav-storage").click();
  const chips = page.getByTestId("type-chips");
  await expect(chips).toBeVisible();
  const box = await chips.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(391);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
