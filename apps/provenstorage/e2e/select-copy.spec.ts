import { expect, test, type Page } from "@playwright/test";

function selected(page: Page) {
  return page.locator("[data-testid=entry][aria-selected=true]");
}

test("a copy starts selected", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello"),
  });
  await page.getByTestId("entry").filter({ hasText: "notes.txt" }).click({ button: "right" });
  await page.getByRole("button", { name: "Make a copy" }).click();
  await expect(selected(page)).toContainText("notes (copy).txt");
});

test("phone: a new copy stays selected on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello"),
  });
  await page.getByTestId("entry").filter({ hasText: "notes.txt" }).getByTestId("row-more").click();
  await page.getByTestId("context-menu").getByRole("button", { name: "Make a copy" }).click();
  const row = selected(page);
  await expect(row).toContainText("notes (copy).txt");
  const box = await row.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
