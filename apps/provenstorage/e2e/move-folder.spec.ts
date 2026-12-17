import { expect, test, type Page } from "@playwright/test";

async function openMove(page: Page, name: string, phone: boolean) {
  const file = page.getByTestId("entry").filter({ hasText: name });
  if (phone) await file.getByTestId("row-more").click();
  else await file.click({ button: "right" });
  await page.getByRole("button", { name: "Move to", exact: true }).click();
  await expect(page.getByTestId("move-dest")).toBeVisible();
}

test("Move to can create the destination folder", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello"),
  });
  await openMove(page, "notes.txt", false);
  await page.getByTestId("move-new-name").fill("Inbox");
  await page.getByTestId("move-new-folder").click();
  await expect(page.getByTestId("move-dest")).toHaveValue(encodeURIComponent("/Inbox"));
  await page.getByTestId("move-confirm").click();
  await expect(page.getByTestId("entry").filter({ hasText: "notes.txt" })).toHaveCount(0);
  await page.getByTestId("entry").filter({ hasText: "Inbox" }).dblclick();
  await expect(page.getByTestId("entry").filter({ hasText: "notes.txt" })).toBeVisible();
});

test("phone: the new folder row stays on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello"),
  });
  await openMove(page, "notes.txt", true);
  const box = await page.getByTestId("move-new-folder").boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  await page.getByTestId("move-new-name").fill("Inbox");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("move-dest")).toHaveValue(encodeURIComponent("/Inbox"));
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
