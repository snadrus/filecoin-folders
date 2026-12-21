import { expect, test, type Page } from "@playwright/test";

async function newFolder(page: Page, name: string, phone: boolean) {
  await page.getByTestId(phone ? "new-fab" : "new-button").click();
  await page.getByTestId("new-menu").getByRole("button", { name: "New folder" }).click();
  await page.getByTestId("dialog-input").fill(name);
  await page.getByTestId("dialog-submit").click();
  await expect(page.getByTestId("entry").filter({ hasText: name })).toBeVisible();
}

test("the sidebar folder tree expands and accepts a drop", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await newFolder(page, "Docs", false);
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello"),
  });
  const file = page.getByTestId("entry").filter({ hasText: "notes.txt" });
  await expect(file).toBeVisible();
  await page.getByTestId("entry").filter({ hasText: "Docs" }).dblclick();
  await expect(page.getByTestId("breadcrumb").filter({ hasText: "Docs" })).toBeVisible();
  await newFolder(page, "Plans", false);
  await page.getByTestId("breadcrumb").filter({ hasText: "My Folders" }).click();
  await expect(page.getByTestId("tree-node").filter({ hasText: "Plans" })).toBeVisible();
  await page.getByRole("button", { name: "Collapse Docs" }).click();
  await expect(page.getByTestId("tree-node").filter({ hasText: "Plans" })).toHaveCount(0);
  await page.getByRole("button", { name: "Expand Docs" }).click();
  const docs = page.getByTestId("tree-node").filter({ hasText: "Docs" });
  await expect(docs).toBeVisible();
  await file.dragTo(docs);
  await expect(file).toHaveCount(0);
  await docs.getByTestId("tree-open").click();
  await expect(page.getByTestId("breadcrumb").filter({ hasText: "Docs" })).toBeVisible();
  await expect(page.getByTestId("entry").filter({ hasText: "notes.txt" })).toBeVisible();
});

test("phone: the folder tree stays in the menu", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await newFolder(page, "Docs", true);
  await page.getByTestId("menu-button").click();
  const docs = page.getByTestId("tree-node").filter({ hasText: "Docs" });
  await expect(docs).toBeVisible();
  const box = await docs.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  await docs.getByTestId("tree-open").click();
  await expect(page.getByTestId("breadcrumb").filter({ hasText: "Docs" })).toBeVisible();
});
