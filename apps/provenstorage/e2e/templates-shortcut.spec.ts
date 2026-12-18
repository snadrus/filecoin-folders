import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";

test("a template file and a shortcut open the original", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("new-button").click();
  await page.getByRole("button", { name: "Meeting notes" }).click();
  const notes = page.getByTestId("entry").filter({ hasText: "Meeting notes.pspen" });
  await expect(notes).toBeVisible();
  const download = page.waitForEvent("download");
  await page.getByTestId("batch-download").click();
  const file = await download;
  expect(await readFile((await file.path())!, "utf8")).toContain("Agenda");

  await page.getByTestId("file-input").setInputFiles({
    name: "hello.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("purple boat"),
  });
  const hello = page.getByTestId("entry").filter({ hasText: "hello.txt" });
  await expect(hello).toBeVisible();
  await hello.click({ button: "right" });
  await page.getByTestId("context-menu").getByRole("button", { name: "Add shortcut" }).click();
  await page.getByTestId("dialog-input").fill("/");
  await page.getByTestId("dialog-submit").click();
  const link = page.getByTestId("entry").filter({ has: page.getByTestId("shortcut-badge") });
  await expect(link).toContainText("hello.txt shortcut");
  await link.dblclick();
  await expect(page.getByTestId("preview")).toContainText("purple boat");
});

test("phone: a template fits a 390px screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByTestId("new-fab").click();
  await page.getByRole("button", { name: "Meeting notes" }).click();
  const notes = page.getByTestId("entry").filter({ hasText: "Meeting notes.pspen" });
  await expect(notes).toBeVisible();
  const box = await notes.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
