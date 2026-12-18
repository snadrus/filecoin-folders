import { expect, test } from "@playwright/test";

test("advanced search filters by name, words inside a file, and trash", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles([
    { name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("purple marker") },
    { name: "other.txt", mimeType: "text/plain", buffer: Buffer.from("hello") },
  ]);
  await expect(page.getByTestId("entry").filter({ hasText: "other.txt" })).toBeVisible();
  await page.getByTestId("search-filter").click();
  await page.getByTestId("advanced-name").fill("notes");
  await page.getByTestId("advanced-apply").click();
  await expect(page.getByTestId("search-crumb")).toHaveText("Search results");
  await expect(page.getByTestId("entry").filter({ hasText: "notes.txt" })).toBeVisible();
  await expect(page.getByTestId("entry").filter({ hasText: "other.txt" })).toHaveCount(0);

  await page.getByTestId("search-filter").click();
  await page.getByTestId("advanced-name").fill("");
  await page.getByTestId("advanced-words").fill("purple");
  await page.getByTestId("advanced-apply").click();
  await expect(page.getByTestId("entry").filter({ hasText: "notes.txt" })).toBeVisible();
  await expect(page.getByTestId("content-hit")).toContainText("purple");
  await expect(page.getByTestId("entry").filter({ hasText: "other.txt" })).toHaveCount(0);

  await page.getByTestId("clear-search").click();
  await page.getByTestId("entry").filter({ hasText: "other.txt" }).click({ button: "right" });
  await page.getByTestId("context-menu").getByRole("button", { name: "Move to trash", exact: true }).click();
  await expect(page.getByTestId("entry").filter({ hasText: "other.txt" })).toHaveCount(0);
  await page.getByTestId("search-filter").click();
  await page.getByTestId("advanced-location").selectOption("trash");
  await page.getByTestId("advanced-apply").click();
  await expect(page.getByTestId("entry").filter({ hasText: "other.txt" })).toBeVisible();
  await expect(page.getByTestId("entry").filter({ hasText: "notes.txt" })).toHaveCount(0);
});

test("phone: advanced search fits the screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  const filter = page.getByTestId("search-filter");
  await expect(filter).toBeVisible();
  await filter.click();
  const dialog = page.getByTestId("advanced-form");
  await expect(dialog).toBeVisible();
  const box = await dialog.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  await page.getByTestId("advanced-name").fill("notes");
  await page.getByTestId("advanced-apply").click();
  await expect(dialog).toHaveCount(0);
});
