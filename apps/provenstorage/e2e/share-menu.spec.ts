import { expect, test } from "@playwright/test";

test("share is on the item menu and the file menu", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "hello.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello provenstorage"),
  });
  const file = page.getByTestId("entry").filter({ hasText: "hello.txt" });
  await expect(file).toBeVisible();

  await file.click({ button: "right" });
  const itemMenu = page.getByTestId("context-menu");
  await expect(itemMenu.getByRole("button", { name: "Share" })).toBeVisible();
  await itemMenu.getByRole("button", { name: "Share" }).click();
  const dialog = page.getByTestId("share-dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("heading", { name: /Share/ })).toContainText("hello.txt");
  await expect(dialog.getByTestId("share-note")).toContainText("Anyone with the link");
  await expect(dialog.getByTestId("share-link")).toHaveAttribute("href", /\/share\//);
  await expect(dialog.getByRole("button", { name: /Viewer|Commenter|Editor/ })).toHaveCount(0);
  await dialog.getByTestId("copy-share").click();
  await expect(page.getByTestId("toast")).toContainText("Link copied");
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId("details")).toHaveCount(0);

  await page.getByTestId("file-menu").click();
  const fileMenu = page.getByTestId("file-menu-panel");
  await expect(fileMenu.getByRole("button", { name: "Share" })).toBeEnabled();
  await fileMenu.getByRole("button", { name: "Share" }).click();
  await expect(page.getByTestId("share-dialog")).toBeVisible();
  await expect(page.getByTestId("share-link")).toHaveAttribute("href", /\/share\//);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("share-dialog")).toHaveCount(0);
});

test("phone: share stays in the row sheet and the file button stays compact", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "note.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("phone share"),
  });
  const file = page.getByTestId("entry").filter({ hasText: "note.txt" });
  await expect(file).toBeVisible();

  const fileButton = page.getByTestId("file-menu");
  const box = await fileButton.boundingBox();
  expect(box).toBeTruthy();
  expect(box!.width).toBeLessThanOrEqual(48);
  expect(box!.height).toBeLessThanOrEqual(48);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);

  await file.locator(".row-more").click();
  const sheet = page.getByTestId("context-menu");
  await expect(sheet.getByRole("button", { name: "Share" })).toBeVisible();
  const sheetBox = await sheet.boundingBox();
  expect(sheetBox!.y + sheetBox!.height).toBeGreaterThan(700);
  await sheet.getByRole("button", { name: "Share" }).click();
  const dialog = page.getByTestId("share-dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByTestId("share-link")).toBeVisible();
  const dialogBox = await dialog.locator(".dialog").boundingBox();
  expect(dialogBox!.width).toBeLessThanOrEqual(390);
  await dialog.getByRole("button", { name: "Close" }).click();
});
