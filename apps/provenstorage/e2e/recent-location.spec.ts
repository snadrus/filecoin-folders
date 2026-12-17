import { expect, test } from "@playwright/test";

test("starred and recent rows show the folder", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("new-button").click();
  await page.getByRole("button", { name: "New folder" }).click();
  await page.getByTestId("dialog-input").fill("Docs");
  await page.getByTestId("dialog-submit").click();
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello"),
  });
  const file = page.getByTestId("entry").filter({ hasText: "notes.txt" });
  await file.click({ button: "right" });
  await page.getByRole("button", { name: "Move to", exact: true }).click();
  await page.getByTestId("move-dest").selectOption({ label: "/Docs" });
  await page.getByTestId("move-confirm").click();
  await expect(file).toHaveCount(0);
  await page.getByTestId("entry").filter({ hasText: "Docs" }).dblclick();
  await page.getByTestId("entry").filter({ hasText: "notes.txt" }).click({ button: "right" });
  await page.getByRole("button", { name: "Star", exact: true }).click();
  await page.getByTestId("nav-starred").click();
  await expect(page.getByTestId("entry-where")).toHaveText("My Folders / Docs");
  await page.getByTestId("nav-recent").click();
  await expect(page.getByTestId("entry").filter({ hasText: "notes.txt" }).getByTestId("entry-where")).toHaveText("My Folders / Docs");
});

test("phone: a starred row shows its folder", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.getByTestId("new-fab").click();
  await page.getByRole("button", { name: "New folder" }).click();
  await page.getByTestId("dialog-input").fill("Docs");
  await page.getByTestId("dialog-submit").click();
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello"),
  });
  const file = page.getByTestId("entry").filter({ hasText: "notes.txt" });
  await file.getByTestId("row-more").click();
  await page.getByRole("button", { name: "Move to", exact: true }).click();
  await page.getByTestId("move-dest").selectOption({ label: "/Docs" });
  await page.getByTestId("move-confirm").click();
  await expect(file).toHaveCount(0);
  await page.getByTestId("entry").filter({ hasText: "Docs" }).getByTestId("row-more").click();
  await page.getByRole("button", { name: "Open", exact: true }).click();
  const inside = page.getByTestId("entry").filter({ hasText: "notes.txt" });
  await inside.getByTestId("row-more").click();
  await page.getByRole("button", { name: "Star", exact: true }).click();
  await page.getByTestId("menu-button").click();
  await page.getByTestId("nav-starred").click();
  const row = page.getByTestId("entry").filter({ hasText: "notes.txt" });
  await expect(row).toContainText("My Folders / Docs");
  const box = await row.boundingBox();
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
