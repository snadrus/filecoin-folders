import { expect, test } from "@playwright/test";

async function uploadTwo(page: import("@playwright/test").Page) {
  await page.getByTestId("file-input").setInputFiles([
    { name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("aaa") },
    { name: "other.txt", mimeType: "text/plain", buffer: Buffer.from("bbb") },
  ]);
  await expect(page.getByTestId("entry")).toHaveCount(2);
}

test("Home and End jump to the first and last file", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await uploadTwo(page);
  const notes = page.getByTestId("entry").filter({ hasText: "notes.txt" });
  const other = page.getByTestId("entry").filter({ hasText: "other.txt" });
  await notes.click();
  await page.keyboard.press("End");
  await expect(other).toHaveAttribute("aria-selected", "true");
  await expect(notes).toHaveAttribute("aria-selected", "false");
  await page.keyboard.press("Home");
  await expect(notes).toHaveAttribute("aria-selected", "true");
  await expect(other).toHaveAttribute("aria-selected", "false");
  await page.keyboard.press("Shift+End");
  await expect(notes).toHaveAttribute("aria-selected", "true");
  await expect(other).toHaveAttribute("aria-selected", "true");
});

test("phone: End stays on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await uploadTwo(page);
  await page.getByTestId("entry").filter({ hasText: "notes.txt" }).click();
  await page.keyboard.press("End");
  await expect(page.getByTestId("entry").filter({ hasText: "other.txt" })).toHaveAttribute("aria-selected", "true");
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
