import { expect, test } from "@playwright/test";

test("Ctrl+Z undoes a star and a move after the toast is gone", async ({ page }) => {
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
  await file.click();
  await page.keyboard.press("s");
  await expect(file.getByTestId("row-star")).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Dismiss" }).click();
  await expect(page.getByTestId("toast")).toHaveCount(0);
  await page.keyboard.press("Control+z");
  await expect(file.getByTestId("row-star")).toHaveAttribute("aria-pressed", "false");

  await file.click({ button: "right" });
  await page.getByTestId("context-menu").getByRole("button", { name: "Move to", exact: true }).click();
  await page.getByTestId("move-dest").selectOption({ label: "/Docs" });
  await page.getByTestId("move-confirm").click();
  await expect(file).toHaveCount(0);
  await page.getByRole("button", { name: "Dismiss" }).click();
  await page.keyboard.press("Control+z");
  await expect(page.getByTestId("entry").filter({ hasText: "notes.txt" })).toHaveCount(1);
});

test("phone: Ctrl+Z undoes a star", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello"),
  });
  const file = page.getByTestId("entry").filter({ hasText: "notes.txt" });
  await file.click();
  await page.keyboard.press("s");
  const star = file.getByTestId("row-star");
  await expect(star).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Dismiss" }).click();
  await page.keyboard.press("Control+z");
  await expect(star).toHaveAttribute("aria-pressed", "false");
  const box = await star.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
