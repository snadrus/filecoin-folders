import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, basename } from "node:path";
import { expect, test } from "@playwright/test";

test("Shift+U uploads files and Shift+I opens a folder picker", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  const files = page.waitForEvent("filechooser");
  await page.keyboard.press("Shift+U");
  const fileChooser = await files;
  expect(fileChooser.isMultiple()).toBe(true);
  await fileChooser.setFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("hello") });
  await expect(page.getByTestId("entry").filter({ hasText: "notes.txt" })).toBeVisible();

  await page.getByTestId("browser").click();
  const folders = page.waitForEvent("filechooser");
  await page.keyboard.down("Shift");
  await page.keyboard.press("i");
  await page.keyboard.up("Shift");
  const folderChooser = await folders;
  await expect(page.getByTestId("folder-picker")).toHaveAttribute("webkitdirectory", "");
  const dir = mkdtempSync(join(tmpdir(), "fifolders-"));
  writeFileSync(join(dir, "inside.txt"), "in");
  await folderChooser.setFiles(dir);
  await expect(page.getByTestId("entry").filter({ hasText: basename(dir) })).toBeVisible();
});

test("phone: Shift+U uploads a file", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  const files = page.waitForEvent("filechooser");
  await page.keyboard.press("Shift+U");
  const chooser = await files;
  await chooser.setFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("hello") });
  const row = page.getByTestId("entry").filter({ hasText: "notes.txt" });
  await expect(row).toBeVisible();
  const box = await row.boundingBox();
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
