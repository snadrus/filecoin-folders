import { expect, test } from "@playwright/test";

test("item menu and File menu open a file in a new tab", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello"),
  });
  const file = page.getByTestId("entry").filter({ hasText: "notes.txt" });
  await expect(file).toBeVisible();

  const fromItem = page.waitForEvent("popup");
  await file.click({ button: "right" });
  await page.getByRole("button", { name: "Open in new tab" }).click();
  const itemTab = await fromItem;
  await expect(itemTab).toHaveURL(/\/share\//);
  await itemTab.close();

  await file.click();
  await page.getByTestId("file-menu").click();
  const fromFile = page.waitForEvent("popup");
  await page.getByTestId("file-menu-panel").getByRole("button", { name: "Open in new tab" }).click();
  const fileTab = await fromFile;
  await expect(fileTab).toHaveURL(/\/share\//);
  await fileTab.close();
});

test("phone: open in a new tab is in the item sheet", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello"),
  });
  await page.getByTestId("entry").filter({ hasText: "notes.txt" }).locator(".row-more").click();
  const menu = page.getByTestId("context-menu");
  const item = menu.getByRole("button", { name: "Open in new tab" });
  await expect(item).toBeVisible();
  const box = await item.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.y + box!.height).toBeLessThanOrEqual(844);
  const sheet = await menu.boundingBox();
  expect(sheet!.y + sheet!.height).toBeGreaterThan(700);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
