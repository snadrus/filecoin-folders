import { expect, test } from "@playwright/test";

test("details name a text file and a folder", async ({ page }) => {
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
  await file.click({ button: "right" });
  await page.getByRole("button", { name: "Details" }).click();
  await expect(page.getByTestId("detail-type")).toHaveText("Text");
  await page.getByLabel("Close details").click();

  await file.click({ button: "right" });
  await page.getByRole("button", { name: "Move to", exact: true }).click();
  await page.getByTestId("move-dest").selectOption({ label: "/Docs" });
  await page.getByTestId("move-confirm").click();
  await expect(file).toHaveCount(0);
  await page.getByTestId("entry").filter({ hasText: "Docs" }).click({ button: "right" });
  await page.getByRole("button", { name: "Details" }).click();
  await expect(page.getByTestId("detail-type")).toHaveText("Folder");
});

test("phone: the type stays on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello"),
  });
  await page.getByTestId("entry").filter({ hasText: "notes.txt" }).locator(".row-more").click();
  await page.getByTestId("context-menu").getByRole("button", { name: "Details" }).click();
  const type = page.getByTestId("detail-type");
  await expect(type).toHaveText("Text");
  await expect(type).toBeVisible();
  const box = await type.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
