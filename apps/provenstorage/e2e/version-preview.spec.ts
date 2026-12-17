import { expect, test } from "@playwright/test";

test("an older version can be previewed", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  const input = page.getByTestId("file-input");
  await input.setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("first draft") });
  await expect(page.getByTestId("entry").filter({ hasText: "notes.txt" })).toBeVisible();
  await input.setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("second draft!") });
  await page.getByTestId("upload-conflict-ok").click();
  const row = page.getByTestId("entry").filter({ hasText: "notes.txt" });
  await row.click({ button: "right" });
  await page.getByRole("button", { name: "Manage versions" }).click();
  const dialog = page.getByTestId("versions-dialog");
  await expect(dialog.getByTestId("version-row")).toHaveCount(2);
  await dialog.getByTestId("version-row").nth(1).getByTestId("version-preview").click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId("preview-text")).toContainText("first draft");
});

test("phone: version actions stay on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  const input = page.getByTestId("file-input");
  await input.setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("first draft") });
  await expect(page.getByTestId("entry").filter({ hasText: "notes.txt" })).toBeVisible();
  await input.setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("second draft!") });
  await page.getByTestId("upload-conflict-ok").click();
  const row = page.getByTestId("entry").filter({ hasText: "notes.txt" });
  await row.click({ button: "right" });
  await page.getByRole("button", { name: "Manage versions" }).click();
  const dialog = page.getByTestId("versions-dialog");
  const preview = dialog.getByTestId("version-preview").first();
  await expect(preview).toBeVisible();
  const box = await preview.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
