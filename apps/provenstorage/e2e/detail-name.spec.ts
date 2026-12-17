import { expect, test } from "@playwright/test";

test("details is a named pane", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello"),
  });
  await page.getByTestId("entry").filter({ hasText: "notes.txt" }).locator(".name").click();
  await page.getByTestId("details-toggle").click();
  const details = page.getByRole("complementary", { name: "Details" });
  await expect(details).toBeVisible();
  await expect(details.getByRole("heading", { name: "notes.txt" })).toBeVisible();
});

test("phone: the named details pane stays on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello"),
  });
  await page.getByTestId("entry").filter({ hasText: "notes.txt" }).locator(".name").click();
  await page.getByTestId("details-toggle").click();
  const details = page.getByRole("complementary", { name: "Details" });
  await expect(details).toBeVisible();
  const box = await details.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
