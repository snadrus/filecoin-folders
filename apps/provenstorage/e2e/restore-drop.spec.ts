import { expect, test, type Page } from "@playwright/test";

async function upload(page: Page) {
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello"),
  });
  await expect(page.getByTestId("entry").filter({ hasText: "notes.txt" })).toBeVisible();
}

async function dropOnHome(page: Page) {
  await page.evaluate(() => {
    const row = [...document.querySelectorAll<HTMLElement>("[data-testid=entry]")].find((el) => el.textContent?.includes("notes.txt"));
    const home = document.querySelector<HTMLElement>("[data-testid=nav-drive]");
    if (!row || !home) throw new Error("missing row");
    const transfer = new DataTransfer();
    row.dispatchEvent(new DragEvent("dragstart", { bubbles: true, cancelable: true, dataTransfer: transfer }));
    home.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer }));
  });
}

test("dropping a trashed file on My Folders puts it back", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await upload(page);
  await page.getByTestId("entry").filter({ hasText: "notes.txt" }).click();
  await page.keyboard.press("Delete");
  await expect(page.getByTestId("entry").filter({ hasText: "notes.txt" })).toHaveCount(0);
  await page.getByTestId("nav-trash").click();
  await expect(page.getByTestId("entry").filter({ hasText: "notes.txt" })).toBeVisible();
  await dropOnHome(page);
  await expect(page.getByTestId("entry").filter({ hasText: "notes.txt" })).toHaveCount(0);
  await page.getByTestId("nav-drive").click();
  await expect(page.getByTestId("entry").filter({ hasText: "notes.txt" })).toBeVisible();
});

test("phone: My Folders stays in the drawer", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await upload(page);
  await page.getByTestId("entry").filter({ hasText: "notes.txt" }).locator(".row-more").click();
  await page.getByTestId("context-menu").getByRole("button", { name: "Move to trash", exact: true }).click();
  await page.getByTestId("menu-button").click();
  await page.getByTestId("nav-trash").click();
  await expect(page.getByTestId("entry").filter({ hasText: "notes.txt" })).toBeVisible();
  await page.getByTestId("menu-button").click();
  const home = page.getByTestId("nav-drive");
  await expect(home).toBeVisible();
  await dropOnHome(page);
  await expect(page.getByTestId("entry").filter({ hasText: "notes.txt" })).toHaveCount(0);
  await home.click();
  await expect(page.getByTestId("entry").filter({ hasText: "notes.txt" })).toBeVisible();
  const box = await page.getByTestId("entry").filter({ hasText: "notes.txt" }).boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
