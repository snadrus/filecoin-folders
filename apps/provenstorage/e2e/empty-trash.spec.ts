import { expect, test } from "@playwright/test";

test("empty trash deletes everything in trash", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles([
    { name: "one.txt", mimeType: "text/plain", buffer: Buffer.from("one") },
    { name: "two.txt", mimeType: "text/plain", buffer: Buffer.from("two") },
  ]);
  for (const name of ["one.txt", "two.txt"]) {
    await page.getByTestId("entry").filter({ hasText: name }).click({ button: "right" });
    await page.getByRole("button", { name: "Move to trash" }).click();
    await expect(page.getByTestId("entry").filter({ hasText: name })).toHaveCount(0);
  }

  await page.getByTestId("nav-trash").click();
  await expect(page.getByTestId("entry")).toHaveCount(2);
  await page.getByTestId("empty-trash").click();
  await expect(page.getByTestId("dialog-note")).toContainText("deleted forever");
  await page.getByTestId("empty-trash-confirm").click();
  await expect(page.getByTestId("empty")).toContainText("Trash is empty");
  await expect(page.getByTestId("empty-trash")).toHaveCount(0);

  await page.getByTestId("nav-drive").click();
  await expect(page.getByTestId("entry").filter({ hasText: "one.txt" })).toHaveCount(0);
  await expect(page.getByTestId("entry").filter({ hasText: "two.txt" })).toHaveCount(0);
});

test("phone: empty trash stays on one line", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "gone.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("gone"),
  });
  await page.getByTestId("entry").filter({ hasText: "gone.txt" }).locator(".row-more").click();
  await page.getByTestId("context-menu").getByRole("button", { name: "Move to trash" }).click();
  await page.getByTestId("menu-button").click();
  await page.getByTestId("nav-trash").click();
  const button = page.getByTestId("empty-trash");
  await expect(button).toBeVisible();
  const box = await button.boundingBox();
  expect(box!.width).toBeGreaterThan(48);
  expect(box!.width).toBeLessThan(200);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
