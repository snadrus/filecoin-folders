import { expect, test } from "@playwright/test";

test("a folder can take a color and keep it", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("new-button").click();
  await page.getByRole("button", { name: "New folder" }).click();
  await page.getByTestId("dialog-input").fill("Docs");
  await page.getByTestId("dialog-submit").click();
  const folder = page.getByTestId("entry").filter({ hasText: "Docs" });
  await expect(folder).toBeVisible();
  await folder.click({ button: "right" });
  await page.getByTestId("folder-color-blue").click();
  await expect(folder.locator(".file-icon")).toHaveCSS("color", "rgb(26, 115, 232)");

  await page.reload();
  await expect(page.getByTestId("entry").filter({ hasText: "Docs" }).locator(".file-icon")).toHaveCSS("color", "rgb(26, 115, 232)");
});

test("phone: folder colors stay inside the sheet", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.getByTestId("new-fab").click();
  await page.getByRole("button", { name: "New folder" }).click();
  await page.getByTestId("dialog-input").fill("Docs");
  await page.getByTestId("dialog-submit").click();
  await page.getByTestId("entry").filter({ hasText: "Docs" }).locator(".row-more").click();
  const colors = page.getByTestId("folder-colors");
  await expect(colors).toBeVisible();
  const box = await colors.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  await page.getByTestId("folder-color-green").click();
  await expect(page.getByTestId("entry").filter({ hasText: "Docs" }).locator(".file-icon")).toHaveCSS("color", "rgb(24, 128, 56)");
});
