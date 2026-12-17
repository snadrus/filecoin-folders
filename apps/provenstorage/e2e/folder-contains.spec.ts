import { expect, test } from "@playwright/test";

test("a folder's details say how many items it contains", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("new-button").click();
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
  await file.click({ button: "right" });
  await page.getByRole("button", { name: "Details" }).click();
  await expect(page.getByTestId("detail-contains")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await file.click({ button: "right" });
  await page.getByTestId("context-menu").getByRole("button", { name: "Move to", exact: true }).click();
  await page.getByTestId("move-dest").selectOption({ label: "/Docs" });
  await page.getByTestId("move-confirm").click();
  await expect(file).toHaveCount(0);
  await page.getByTestId("entry").filter({ hasText: "Docs" }).click({ button: "right" });
  await page.getByRole("button", { name: "Details" }).click();
  await expect(page.getByTestId("detail-contains")).toHaveText("1 item · 5 B");
});

test("phone: a folder count stays on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.getByTestId("new-fab").click();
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
  await file.getByTestId("row-more").click();
  await page.getByTestId("context-menu").getByRole("button", { name: "Move to", exact: true }).click();
  await page.getByTestId("move-dest").selectOption({ label: "/Docs" });
  await page.getByTestId("move-confirm").click();
  await expect(file).toHaveCount(0);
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
