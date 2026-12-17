import { expect, test } from "@playwright/test";

async function upload(page: import("@playwright/test").Page) {
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello"),
  });
}

test("grid view exposes a grid of files", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await upload(page);
  await page.getByTestId("view-grid").click();
  const grid = page.getByRole("grid", { name: "Files" });
  await expect(grid).toBeVisible();
  const row = grid.getByTestId("entry").filter({ hasText: "notes.txt" });
  await expect(row).toHaveAttribute("role", "row");
  await expect(row.locator("[role=gridcell]")).toBeVisible();
  await expect(row).toContainText("notes.txt");
});

test("phone: a grid card stays on screen and still opens its menu", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await upload(page);
  await page.getByTestId("view-grid").click();
  const row = page.getByTestId("entry").filter({ hasText: "notes.txt" });
  await expect(row).toBeVisible();
  const box = await row.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  await row.getByTestId("row-more").click();
  await expect(page.getByRole("button", { name: "Move to", exact: true })).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
