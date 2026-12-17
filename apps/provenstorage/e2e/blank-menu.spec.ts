import { expect, test } from "@playwright/test";

test("a right-click on empty space offers new folder and upload", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("empty").click({ button: "right" });
  const menu = page.getByTestId("context-menu");
  await expect(menu.getByRole("button", { name: "New folder" })).toBeVisible();
  await expect(menu.getByRole("button", { name: "File upload" })).toBeVisible();
  await expect(menu.getByRole("button", { name: "Folder upload" })).toBeVisible();
  await menu.getByRole("button", { name: "New folder" }).click();
  await expect(page.getByTestId("dialog-input")).toBeVisible();
  await expect(menu).toHaveCount(0);
});

test("phone: the empty-space menu is a sheet", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.getByTestId("empty").click({ button: "right" });
  const item = page.getByTestId("context-menu").getByRole("button", { name: "New folder" });
  await expect(item).toBeVisible();
  const box = await item.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  expect(box!.y + box!.height).toBeLessThanOrEqual(844);
  await item.click();
  const field = page.getByTestId("dialog-input");
  await expect(field).toBeVisible();
  const dialog = await field.boundingBox();
  expect(dialog!.x + dialog!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
