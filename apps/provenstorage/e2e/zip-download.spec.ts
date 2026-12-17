import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";

test("a folder and a multi-selection download as zip files", async ({ page }) => {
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
  const one = page.getByTestId("entry").filter({ hasText: "one.txt" });
  await expect(one).toBeVisible();
  await one.click({ button: "right" });
  await page.getByRole("button", { name: "Move to", exact: true }).click();
  await page.getByTestId("move-dest").selectOption({ label: "/Docs" });
  await page.getByTestId("move-confirm").click();
  await expect(one).toHaveCount(0);

  const folderDownload = page.waitForEvent("download");
  await page.getByTestId("entry").filter({ hasText: "Docs" }).click({ button: "right" });
  await page.getByRole("button", { name: "Download" }).click();
  const folder = await folderDownload;
  expect(folder.suggestedFilename()).toBe("Docs.zip");
  const folderBytes = await readFile((await folder.path())!);
  const folderText = folderBytes.toString("latin1");
  expect(folderText.startsWith("PK\u0003\u0004")).toBe(true);
  expect(folderText).toContain("Docs/one.txt");
  expect(folderText).toContain("hello");

  await page.keyboard.press("Control+a");
  const multiDownload = page.waitForEvent("download");
  await page.getByTestId("file-menu").click();
  await page.getByTestId("file-menu-panel").getByRole("button", { name: "Download" }).click();
  const multi = await multiDownload;
  expect(multi.suggestedFilename()).toBe("files.zip");
  const multiText = (await readFile((await multi.path())!)).toString("latin1");
  expect(multiText).toContain("Docs/");
  expect(multiText).toContain("two.txt");
  expect(multiText).toContain("there");
});

test("phone: a folder can be downloaded from the item sheet", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.getByTestId("new-fab").click();
  await page.getByRole("button", { name: "New folder" }).click();
  await page.getByTestId("dialog-input").fill("Docs");
  await page.getByTestId("dialog-submit").click();
  await page.getByTestId("entry").filter({ hasText: "Docs" }).locator(".row-more").click();
  const item = page.getByTestId("context-menu").getByRole("button", { name: "Download" });
  await expect(item).toBeEnabled();
  const box = await item.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const sheet = await page.getByTestId("context-menu").boundingBox();
  expect(sheet!.y + sheet!.height).toBeGreaterThan(700);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
