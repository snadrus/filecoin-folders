import { expect, test } from "@playwright/test";

test("Escape clears the search", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles([
    { name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("hello") },
    { name: "other.txt", mimeType: "text/plain", buffer: Buffer.from("there") },
  ]);
  await page.getByTestId("search").fill("notes");
  await expect(page.getByTestId("entry").filter({ hasText: "other.txt" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("search")).toHaveValue("");
  await expect(page.getByTestId("entry").filter({ hasText: "other.txt" })).toBeVisible();
  await expect(page.getByTestId("entry").filter({ hasText: "notes.txt" })).toBeVisible();
  await page.getByTestId("entry").filter({ hasText: "notes.txt" }).click();
  await expect(page.getByTestId("selection-count")).toHaveText("1 selected");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("selection-count")).toHaveCount(0);
});

test("phone: Escape clears the search on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello"),
  });
  await page.getByTestId("search-box").click();
  await page.getByTestId("search").pressSequentially("notes");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("search")).toHaveValue("");
  const box = await page.getByTestId("search-box").boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
