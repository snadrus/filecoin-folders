import { expect, test } from "@playwright/test";

test("the New menu and the item menu are announced", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("new-button").click();
  const created = page.getByTestId("new-menu");
  await expect(created).toHaveAttribute("role", "menu");
  await expect(created).toHaveAttribute("aria-label", "Create new");
  await expect(created.getByRole("button", { name: "New folder" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello"),
  });
  await page.getByTestId("entry").filter({ hasText: "notes.txt" }).click({ button: "right" });
  const menu = page.getByTestId("context-menu");
  await expect(menu).toHaveAttribute("role", "menu");
  await expect(menu).toHaveAttribute("aria-label", "Actions");
  await expect(menu.getByRole("button", { name: "Rename" })).toBeVisible();
});

test("phone: the announced New menu stays on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.getByTestId("new-fab").click();
  const created = page.getByTestId("new-menu");
  await expect(created).toHaveAttribute("role", "menu");
  await expect(created).toHaveAttribute("aria-label", "Create new");
  const box = await created.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  await page.keyboard.press("Escape");
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello"),
  });
  await page.getByTestId("entry").filter({ hasText: "notes.txt" }).getByTestId("row-more").click();
  const menu = page.getByTestId("context-menu");
  await expect(menu).toHaveAttribute("role", "menu");
  const item = await menu.boundingBox();
  expect(item!.x).toBeGreaterThanOrEqual(0);
  expect(item!.x + item!.width).toBeLessThanOrEqual(390);
});
