import { expect, test } from "@playwright/test";

async function upload(page: import("@playwright/test").Page) {
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello"),
  });
  await expect(page.getByTestId("entry").filter({ hasText: "notes.txt" })).toBeVisible();
}

async function dropOnTrash(page: import("@playwright/test").Page) {
  await page.evaluate(() => {
    const row = [...document.querySelectorAll<HTMLElement>("[data-testid=entry]")].find((el) => el.textContent?.includes("notes.txt"));
    const trash = document.querySelector<HTMLElement>("[data-testid=nav-trash]");
    if (!row || !trash) throw new Error("missing row");
    const transfer = new DataTransfer();
    row.dispatchEvent(new DragEvent("dragstart", { bubbles: true, cancelable: true, dataTransfer: transfer }));
    trash.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer }));
  });
}

test("dropping a file on Trash moves it there", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await upload(page);
  await dropOnTrash(page);
  await expect(page.getByTestId("entry").filter({ hasText: "notes.txt" })).toHaveCount(0);
  await page.getByTestId("nav-trash").click();
  await expect(page.getByTestId("entry").filter({ hasText: "notes.txt" })).toBeVisible();
});

test("phone: Trash stays in the drawer", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.getByTestId("menu-button").click();
  const trash = page.getByTestId("nav-trash");
  await expect(trash).toBeVisible();
  const box = await trash.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
