import { expect, test, type Page } from "@playwright/test";

async function folderAndFile(page: Page, phone: boolean) {
  await (phone ? page.getByTestId("new-fab") : page.getByTestId("new-button")).click();
  await page.getByRole("button", { name: "New folder" }).click();
  await page.getByTestId("dialog-input").fill("Docs");
  await page.getByTestId("dialog-submit").click();
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello"),
  });
  const file = page.getByTestId("entry").filter({ hasText: "notes.txt" });
  if (phone) await file.getByTestId("row-more").click();
  else await file.click({ button: "right" });
  await page.getByRole("button", { name: "Move to", exact: true }).click();
  await page.getByTestId("move-dest").selectOption({ label: "/Docs" });
  await page.getByTestId("move-confirm").click();
  await expect(file).toHaveCount(0);
  const docs = page.getByTestId("entry").filter({ hasText: "Docs" });
  if (phone) {
    await docs.getByTestId("row-more").click();
    await page.getByRole("button", { name: "Open", exact: true }).click();
  } else await docs.dblclick();
  await expect(page.getByTestId("entry").filter({ hasText: "notes.txt" })).toBeVisible();
}

async function dropOnMyFolders(page: Page) {
  await page.evaluate(() => {
    const row = [...document.querySelectorAll<HTMLElement>("[data-testid=entry]")].find((el) => el.textContent?.includes("notes.txt"));
    const crumb = [...document.querySelectorAll<HTMLElement>("[data-testid=breadcrumb]")].find((el) => el.textContent?.includes("My Folders"));
    if (!row || !crumb) throw new Error("missing row");
    const transfer = new DataTransfer();
    row.dispatchEvent(new DragEvent("dragstart", { bubbles: true, cancelable: true, dataTransfer: transfer }));
    crumb.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer }));
  });
}

test("dropping a file on a breadcrumb moves it there", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await folderAndFile(page, false);
  await dropOnMyFolders(page);
  await expect(page.getByTestId("entry").filter({ hasText: "notes.txt" })).toHaveCount(0);
  await page.getByTestId("breadcrumb").filter({ hasText: "My Folders" }).click();
  await expect(page.getByTestId("entry").filter({ hasText: "notes.txt" })).toBeVisible();
});

test("phone: a breadcrumb drop puts the file back", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await folderAndFile(page, true);
  await dropOnMyFolders(page);
  await expect(page.getByTestId("entry").filter({ hasText: "notes.txt" })).toHaveCount(0);
  const crumb = page.getByTestId("breadcrumb").filter({ hasText: "My Folders" });
  const box = await crumb.boundingBox();
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  await crumb.click();
  const row = page.getByTestId("entry").filter({ hasText: "notes.txt" });
  await expect(row).toBeVisible();
  const rowBox = await row.boundingBox();
  expect(rowBox!.x + rowBox!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
