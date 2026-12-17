import { expect, test } from "@playwright/test";

async function upload(page: import("@playwright/test").Page) {
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello"),
  });
}

test("undo restores a renamed file", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await upload(page);
  await page.getByTestId("entry").filter({ hasText: "notes.txt" }).click({ button: "right" });
  await page.getByRole("button", { name: "Rename", exact: true }).click();
  await page.getByTestId("dialog-input").fill("letter.txt");
  await page.getByTestId("dialog-submit").click();
  await expect(page.getByTestId("entry").filter({ hasText: "letter.txt" })).toHaveCount(1);
  await expect(page.getByTestId("toast")).toContainText("renamed to");
  await page.getByTestId("toast-action").click();
  await expect(page.getByTestId("entry").filter({ hasText: "notes.txt" })).toHaveCount(1);
  await expect(page.getByTestId("entry").filter({ hasText: "letter.txt" })).toHaveCount(0);
});

test("phone: undo restores a renamed file", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await upload(page);
  const row = page.getByTestId("entry").filter({ hasText: "notes.txt" });
  await row.getByTestId("row-more").click();
  await page.getByRole("button", { name: "Rename", exact: true }).click();
  await page.getByTestId("dialog-input").fill("letter.txt");
  await page.getByTestId("dialog-submit").click();
  const action = page.getByTestId("toast-action");
  await expect(action).toBeVisible();
  const box = await action.boundingBox();
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  await action.click();
  await expect(page.getByTestId("entry").filter({ hasText: "notes.txt" })).toHaveCount(1);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
