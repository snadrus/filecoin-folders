import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";

test("the selection bar downloads files and a folder as a zip", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("new-button").click();
  await page.getByRole("button", { name: "New folder" }).click();
  await page.getByTestId("dialog-input").fill("Docs");
  await page.getByTestId("dialog-submit").click();
  await page.getByTestId("file-input").setInputFiles([
    { name: "one.txt", mimeType: "text/plain", buffer: Buffer.from("hello") },
    { name: "two.txt", mimeType: "text/plain", buffer: Buffer.from("there") },
  ]);
  await expect(page.getByTestId("entry").filter({ hasText: "two.txt" })).toBeVisible();
  await page.getByTestId("entry").filter({ hasText: "one.txt" }).click();
  await page.getByTestId("entry").filter({ hasText: "two.txt" }).click({ modifiers: ["Control"] });
  const multi = page.waitForEvent("download");
  await page.getByTestId("batch-download").click();
  const files = await multi;
  expect(files.suggestedFilename()).toBe("files.zip");
  const packed = (await readFile((await files.path())!)).toString("latin1");
  expect(packed.startsWith("PK\u0003\u0004")).toBe(true);
  expect(packed).toContain("one.txt");
  expect(packed).toContain("hello");
  expect(packed).toContain("two.txt");

  await page.keyboard.press("Escape");
  await page.getByTestId("entry").filter({ hasText: "Docs" }).dblclick();
  await expect(page.getByTestId("breadcrumb").filter({ hasText: "Docs" })).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "inside.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("inside"),
  });
  await expect(page.getByTestId("entry").filter({ hasText: "inside.txt" })).toBeVisible();
  await page.getByTestId("breadcrumb").filter({ hasText: "My Folders" }).click();
  await page.getByTestId("entry").filter({ hasText: "Docs" }).click();
  const folderDownload = page.waitForEvent("download");
  await page.getByTestId("batch-download").click();
  const folder = await folderDownload;
  expect(folder.suggestedFilename()).toBe("Docs.zip");
  const folderBytes = (await readFile((await folder.path())!)).toString("latin1");
  expect(folderBytes).toContain("inside.txt");
  expect(folderBytes).toContain("inside");
});

test("phone: selection download stays on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello"),
  });
  await page.getByTestId("entry").filter({ hasText: "notes.txt" }).click();
  const button = page.getByTestId("batch-download");
  await expect(button).toBeVisible();
  const box = await button.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  const download = page.waitForEvent("download");
  await button.click();
  expect((await download).suggestedFilename()).toBe("notes.txt");
});
