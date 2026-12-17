import { expect, test } from "@playwright/test";

test("search can stay inside the open folder", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("new-button").click();
  await page.getByRole("button", { name: "New folder" }).click();
  await page.getByTestId("dialog-input").fill("Docs");
  await page.getByTestId("dialog-submit").click();
  await page.getByTestId("file-input").setInputFiles({
    name: "outside.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("out"),
  });
  await page.getByTestId("entry").filter({ hasText: "Docs" }).dblclick();
  await expect(page.getByTestId("breadcrumb").filter({ hasText: "Docs" })).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "inside.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("in"),
  });
  await page.getByTestId("search").fill("txt");
  await expect(page.getByTestId("entry").filter({ hasText: "outside.txt" })).toBeVisible();
  await expect(page.getByTestId("entry").filter({ hasText: "inside.txt" })).toBeVisible();
  await page.getByTestId("location-folder").click();
  await expect(page.getByTestId("entry").filter({ hasText: "inside.txt" })).toBeVisible();
  await expect(page.getByTestId("entry").filter({ hasText: "outside.txt" })).toHaveCount(0);
  await page.getByTestId("location-any").click();
  await expect(page.getByTestId("entry").filter({ hasText: "outside.txt" })).toBeVisible();
});

test("phone: location chips stay on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.getByTestId("search-box").click();
  await page.getByTestId("search").pressSequentially("a");
  const chips = page.getByTestId("type-chips");
  await expect(page.getByTestId("location-folder")).toBeVisible();
  const box = await chips.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
