import { expect, test } from "@playwright/test";

test("search type chips filter folders, documents, and images", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("new-button").click();
  await page.getByRole("button", { name: "New folder" }).click();
  await page.getByTestId("dialog-input").fill("alpha");
  await page.getByTestId("dialog-submit").click();
  await page.getByTestId("file-input").setInputFiles([
    { name: "alpha.txt", mimeType: "text/plain", buffer: Buffer.from("notes") },
    { name: "alpha.png", mimeType: "image/png", buffer: Buffer.from("png") },
  ]);
  await expect(page.getByTestId("entry")).toHaveCount(3);

  await page.getByTestId("search").fill("alpha");
  await expect(page.getByTestId("type-chips")).toBeVisible();
  await expect(page.getByTestId("entry")).toHaveCount(3);

  await page.getByTestId("type-folder").click();
  await expect(page.getByTestId("entry")).toHaveCount(1);
  await expect(page.getByTestId("entry").filter({ hasText: "alpha" })).toBeVisible();

  await page.getByTestId("type-document").click();
  await expect(page.getByTestId("entry")).toHaveCount(1);
  await expect(page.getByTestId("entry").filter({ hasText: "alpha.txt" })).toBeVisible();

  await page.getByTestId("type-image").click();
  await expect(page.getByTestId("entry")).toHaveCount(1);
  await expect(page.getByTestId("entry").filter({ hasText: "alpha.png" })).toBeVisible();

  await page.getByTestId("type-any").click();
  await expect(page.getByTestId("entry")).toHaveCount(3);
});

test("phone: type chips scroll inside the screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "alpha.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("notes"),
  });
  await expect(page.getByTestId("entry").filter({ hasText: "alpha.txt" })).toBeVisible();
  await page.getByTestId("search-box").click();
  await page.getByTestId("search").pressSequentially("alpha");
  const chips = page.getByTestId("type-chips");
  await expect(chips).toBeVisible();
  const box = await chips.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
