import { expect, test } from "@playwright/test";

async function folderAndFile(page: import("@playwright/test").Page, phone: boolean) {
  await (phone ? page.getByTestId("new-fab") : page.getByTestId("new-button")).click();
  await page.getByRole("button", { name: "New folder" }).click();
  await page.getByTestId("dialog-input").fill("Docs");
  await page.getByTestId("dialog-submit").click();
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello"),
  });
}

test("undo puts a moved file back", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await folderAndFile(page, false);
  const file = page.getByTestId("entry").filter({ hasText: "notes.txt" });
  await file.click({ button: "right" });
  await page.getByRole("button", { name: "Move to", exact: true }).click();
  await page.getByTestId("move-dest").selectOption({ label: "/Docs" });
  await page.getByTestId("move-confirm").click();
  await expect(file).toHaveCount(0);
  await expect(page.getByTestId("toast")).toContainText("moved to Docs");
  await page.getByTestId("toast-action").click();
  await expect(page.getByTestId("entry").filter({ hasText: "notes.txt" })).toHaveCount(1);
});

test("phone: undo puts a moved file back", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await folderAndFile(page, true);
  const file = page.getByTestId("entry").filter({ hasText: "notes.txt" });
  await file.getByTestId("row-more").click();
  await page.getByRole("button", { name: "Move to", exact: true }).click();
  await page.getByTestId("move-dest").selectOption({ label: "/Docs" });
  await page.getByTestId("move-confirm").click();
  await expect(file).toHaveCount(0);
  const action = page.getByTestId("toast-action");
  await expect(action).toBeVisible();
  const box = await action.boundingBox();
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  await action.click();
  await expect(page.getByTestId("entry").filter({ hasText: "notes.txt" })).toHaveCount(1);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
