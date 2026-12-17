import { expect, test, type Page } from "@playwright/test";

async function openDocs(page: Page, phone: boolean) {
  await page.getByTestId(phone ? "new-fab" : "new-button").click();
  await page.getByTestId("new-menu").getByRole("button", { name: "New folder" }).click();
  await page.getByTestId("dialog-input").fill("Docs");
  await page.getByTestId("dialog-submit").click();
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello"),
  });
  const file = page.getByTestId("entry").filter({ hasText: "notes.txt" });
  await expect(file).toBeVisible();
  if (phone) await file.getByTestId("row-more").click();
  else await file.click({ button: "right" });
  await page.getByRole("button", { name: "Move to", exact: true }).click();
  await page.getByTestId("move-dest").selectOption({ label: "/Docs" });
  await page.getByTestId("move-confirm").click();
  await expect(file).toHaveCount(0);
  const folder = page.getByTestId("entry").filter({ hasText: "Docs" });
  if (phone) {
    await folder.getByTestId("row-more").click();
    await page.getByRole("button", { name: "Open", exact: true }).click();
  } else {
    await folder.dblclick();
  }
  await expect(page.getByTestId("breadcrumb").filter({ hasText: "Docs" })).toBeVisible();
  await page.keyboard.press("Escape");
}

test("Alt+A opens the item menu and Alt+Shift+A opens the folder menu", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.keyboard.press("Alt+Shift+A");
  await expect(page.getByTestId("context-menu")).toHaveCount(0);
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello"),
  });
  await page.keyboard.press("Alt+A");
  await expect(page.getByTestId("context-menu").getByRole("button", { name: "Rename" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Delete");
  await openDocs(page, false);
  await page.keyboard.press("Alt+Shift+A");
  await expect(page.getByTestId("context-menu").getByRole("button", { name: "Rename" })).toBeVisible();
});

test("phone: Alt+A keeps the item menu on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello"),
  });
  await page.keyboard.press("Alt+A");
  const menu = page.getByTestId("context-menu");
  await expect(menu.getByRole("button", { name: "Rename" })).toBeVisible();
  const box = await menu.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
