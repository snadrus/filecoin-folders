import { expect, test } from "@playwright/test";

test("a middle-click opens the file or folder in a new tab", async ({ page }) => {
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
  const fileTab = page.waitForEvent("popup");
  await file.click({ button: "middle" });
  const opened = await fileTab;
  await expect(opened).toHaveURL(/\/share\//);
  await opened.close();

  const folder = page.getByTestId("entry").filter({ hasText: "Docs" });
  const folderTab = page.waitForEvent("popup");
  await folder.click({ button: "middle" });
  const docs = await folderTab;
  await expect(docs).toHaveURL(/Docs/);
  await docs.close();
  await expect(page.getByTestId("entry").filter({ hasText: "notes.txt" })).toBeVisible();
});

test("phone: a middle-click still opens the file", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello"),
  });
  const file = page.getByTestId("entry").filter({ hasText: "notes.txt" });
  await expect(file).toBeVisible();
  const box = await file.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const popup = page.waitForEvent("popup");
  await file.click({ button: "middle" });
  const tab = await popup;
  await expect(tab).toHaveURL(/\/share\//);
  await tab.close();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
