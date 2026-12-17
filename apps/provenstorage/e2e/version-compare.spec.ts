import { expect, test } from "@playwright/test";

test("an older version can be compared with the current one", async ({ page }) => {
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
  await dialog.getByTestId("version-row").nth(1).getByTestId("version-compare").click();
  await expect(dialog).toHaveCount(0);
  const diff = page.getByTestId("preview-diff");
  await expect(diff.getByTestId("diff-del")).toContainText("first draft");
  await expect(diff.getByTestId("diff-add")).toContainText("second draft!");
});

test("phone: a version comparison stays on screen", async ({ page }) => {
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
  await page.getByTestId("versions-dialog").getByTestId("version-compare").click();
  const diff = page.getByTestId("preview-diff");
  await expect(diff).toBeVisible();
  const box = await diff.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
