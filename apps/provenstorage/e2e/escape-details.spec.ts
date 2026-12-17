import { expect, test } from "@playwright/test";

async function upload(page: import("@playwright/test").Page) {
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello"),
  });
  await page.getByTestId("entry").filter({ hasText: "notes.txt" }).click();
}

test("Escape closes details", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await upload(page);
  await page.getByRole("button", { name: "Info", exact: true }).click();
  await expect(page.getByTestId("details")).toContainText("notes.txt");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("details")).toHaveCount(0);
  await expect(page.getByTestId("entry").filter({ hasText: "notes.txt" })).toHaveAttribute("aria-selected", "true");
});

test("phone: Escape closes the details sheet", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await upload(page);
  await page.getByRole("button", { name: "Info", exact: true }).click();
  const panel = page.getByTestId("details");
  await expect(panel).toContainText("notes.txt");
  const box = await panel.boundingBox();
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
