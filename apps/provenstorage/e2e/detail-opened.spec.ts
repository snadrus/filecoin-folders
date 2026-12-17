import { expect, test } from "@playwright/test";

test("details show when a file was opened", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles([
    { name: "a.txt", mimeType: "text/plain", buffer: Buffer.from("a") },
    { name: "b.txt", mimeType: "text/plain", buffer: Buffer.from("b") },
  ]);
  await page.getByTestId("entry").filter({ hasText: "a.txt" }).click({ button: "right" });
  await page.getByRole("button", { name: "Details" }).click();
  await expect(page.getByTestId("detail-opened")).toHaveText("—");
  await page.keyboard.press("Escape");
  await page.getByTestId("entry").filter({ hasText: "b.txt" }).dblclick();
  await expect(page.getByTestId("preview-text")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByTestId("entry").filter({ hasText: "b.txt" }).click({ button: "right" });
  await page.getByRole("button", { name: "Details" }).click();
  await expect(page.getByTestId("detail-opened")).not.toHaveText("—");
});

test("phone: the opened line stays on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello"),
  });
  await page.getByTestId("entry").filter({ hasText: "notes.txt" }).getByTestId("row-more").click();
  await page.getByTestId("context-menu").getByRole("button", { name: "Details" }).click();
  const opened = page.getByTestId("detail-opened");
  await expect(opened).toHaveText("—");
  const box = await opened.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
