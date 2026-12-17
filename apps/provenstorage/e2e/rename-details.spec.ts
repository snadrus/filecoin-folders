import { expect, test } from "@playwright/test";

async function openDetails(page: import("@playwright/test").Page) {
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello"),
  });
  await page.getByTestId("entry").filter({ hasText: "notes.txt" }).click();
  await page.getByRole("button", { name: "Info", exact: true }).click();
  await expect(page.getByTestId("details")).toContainText("notes.txt");
}

test("details renames the file", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await openDetails(page);
  await page.getByTestId("rename-details").click();
  await page.getByTestId("dialog-input").fill("renamed.txt");
  await page.getByTestId("dialog-submit").click();
  await expect(page.getByTestId("entry").filter({ hasText: "renamed.txt" })).toBeVisible();
  await expect(page.getByTestId("details")).toContainText("renamed.txt");
  await expect(page.getByTestId("entry").filter({ hasText: "notes.txt" })).toHaveCount(0);
});

test("phone: rename from details stays on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await openDetails(page);
  const button = page.getByTestId("rename-details");
  const box = await button.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  await button.click();
  await expect(page.getByTestId("dialog-input")).toHaveValue("notes.txt");
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
