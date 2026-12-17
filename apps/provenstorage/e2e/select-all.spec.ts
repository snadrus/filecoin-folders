import { expect, test } from "@playwright/test";

async function uploadTwo(page: import("@playwright/test").Page) {
  await page.getByTestId("file-input").setInputFiles([
    { name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("hello") },
    { name: "other.txt", mimeType: "text/plain", buffer: Buffer.from("there") },
  ]);
  await expect(page.getByTestId("entry")).toHaveCount(2);
}

test("the toolbar checkbox selects and clears every row", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await uploadTwo(page);
  const box = page.getByRole("checkbox", { name: "Select all" });
  await expect(box).toHaveAttribute("aria-checked", "true");
  await box.click();
  await expect(page.locator("[data-testid=entry][aria-selected=true]")).toHaveCount(0);
  await box.click();
  await expect(page.locator("[data-testid=entry][aria-selected=true]")).toHaveCount(2);
  await expect(page.getByTestId("selection-count")).toHaveText("2 selected");
  await expect(box).toHaveAttribute("aria-checked", "true");
  await page.getByTestId("entry").filter({ hasText: "notes.txt" }).click();
  await expect(box).toHaveAttribute("aria-checked", "mixed");
  await box.click();
  await expect(page.locator("[data-testid=entry][aria-selected=true]")).toHaveCount(2);
  await box.click();
  await expect(page.locator("[data-testid=entry][aria-selected=true]")).toHaveCount(0);
  await expect(page.getByTestId("selection-count")).toHaveCount(0);
});

test("phone: select all stays on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await uploadTwo(page);
  const box = page.getByRole("checkbox", { name: "Select all" });
  const bounds = await box.boundingBox();
  expect(bounds!.x).toBeGreaterThanOrEqual(0);
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(390);
  await box.click();
  await box.click();
  await expect(page.getByTestId("selection-count")).toHaveText("2 selected");
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
