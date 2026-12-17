import { expect, test, type Page } from "@playwright/test";

async function makeDocs(page: Page, phone: boolean) {
  await page.getByTestId(phone ? "new-fab" : "new-button").click();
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
  return file;
}

async function openFolder(page: Page, phone: boolean) {
  const folder = page.getByTestId("entry").filter({ hasText: "Docs" });
  if (phone) {
    await folder.getByTestId("row-more").click();
    await page.getByRole("button", { name: "Open", exact: true }).click();
  } else {
    await folder.dblclick();
  }
  await expect(page.getByTestId("breadcrumb").filter({ hasText: "Docs" })).toBeVisible();
}

test("Ctrl+X then Ctrl+V moves the file", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  const file = await makeDocs(page, false);
  await file.click();
  await page.keyboard.press("Control+x");
  await expect(file).toHaveAttribute("data-cut", "true");
  await openFolder(page, false);
  await page.keyboard.press("Control+v");
  await expect(page.getByTestId("entry").filter({ hasText: "notes.txt" })).toBeVisible();
  await page.keyboard.press("Alt+ArrowUp");
  await expect(page.getByTestId("entry").filter({ hasText: "notes.txt" })).toHaveCount(0);
  await expect(page.getByTestId("entry").filter({ hasText: "Docs" })).toBeVisible();
  await page.keyboard.press("Control+/");
  await expect(page.getByTestId("shortcuts-dialog")).toContainText("Ctrl+X");
});

test("phone: a cut file stays on screen until it is pasted", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  const file = await makeDocs(page, true);
  await file.click();
  await page.keyboard.press("Control+x");
  await expect(file).toHaveAttribute("data-cut", "true");
  const box = await file.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  await openFolder(page, true);
  await page.keyboard.press("Control+v");
  await expect(page.getByTestId("entry").filter({ hasText: "notes.txt" })).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
