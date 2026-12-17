import { expect, test, type Page } from "@playwright/test";

async function nest(page: Page, phone: boolean) {
  await page.getByTestId(phone ? "new-fab" : "new-button").click();
  await page.getByTestId("new-menu").getByRole("button", { name: "New folder" }).click();
  await page.getByTestId("dialog-input").fill("Docs");
  await page.getByTestId("dialog-submit").click();
  if (phone) await page.getByTestId("menu-button").click();
  await page.getByTestId("tree-node").filter({ hasText: "Docs" }).getByTestId("tree-open").click();
  await expect(page.getByTestId("breadcrumb").filter({ hasText: "Docs" })).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello"),
  });
  await expect(page.getByTestId("entry").filter({ hasText: "notes.txt" })).toBeVisible();
  await page.getByTestId("breadcrumb").filter({ hasText: "My Folders" }).click();
}

test("a folder's details include the size of files inside it", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await nest(page, false);
  await page.getByTestId("entry").filter({ hasText: "Docs" }).click({ button: "right" });
  await page.getByRole("button", { name: "Details" }).click();
  await expect(page.getByTestId("detail-contains")).toHaveText("1 item · 5 B");
});

test("phone: a folder size stays on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await nest(page, true);
  const folder = page.getByTestId("entry").filter({ hasText: "Docs" });
  await folder.getByTestId("row-more").click();
  await page.getByTestId("context-menu").getByRole("button", { name: "Details" }).click();
  const count = page.getByTestId("detail-contains");
  await expect(count).toHaveText("1 item · 5 B");
  const box = await count.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
