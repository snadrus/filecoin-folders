import { expect, test } from "@playwright/test";

async function rename(page: import("@playwright/test").Page, phone: boolean) {
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello"),
  });
  const row = page.getByTestId("entry").filter({ hasText: "notes.txt" });
  if (phone) await row.getByTestId("row-more").click();
  else await row.click({ button: "right" });
  await page.getByRole("button", { name: "Rename", exact: true }).click();
  await page.getByTestId("dialog-input").fill("letter.txt");
  await page.getByTestId("dialog-submit").click();
  await expect(page.getByTestId("entry").filter({ hasText: "letter.txt" })).toHaveCount(1);
}

test("Ctrl+Y puts a renamed file back", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await rename(page, false);
  await page.keyboard.press("Control+z");
  await expect(page.getByTestId("entry").filter({ hasText: "notes.txt" })).toHaveCount(1);
  await page.keyboard.press("Control+y");
  await expect(page.getByTestId("entry").filter({ hasText: "letter.txt" })).toHaveCount(1);
  await expect(page.getByTestId("toast").filter({ hasText: "redone" })).toBeVisible();
  await page.keyboard.press("Control+z");
  await expect(page.getByTestId("entry").filter({ hasText: "notes.txt" })).toHaveCount(1);
});

test("phone: a redone file stays on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await rename(page, true);
  await page.keyboard.press("Control+z");
  await expect(page.getByTestId("entry").filter({ hasText: "notes.txt" })).toHaveCount(1);
  await page.keyboard.press("Control+y");
  const row = page.getByTestId("entry").filter({ hasText: "letter.txt" });
  await expect(row).toBeVisible();
  const box = await row.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
