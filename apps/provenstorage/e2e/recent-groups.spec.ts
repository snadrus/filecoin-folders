import { expect, test } from "@playwright/test";

test("Recent groups files under Today", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello"),
  });
  await page.getByTestId("nav-recent").click();
  await expect(page.getByTestId("recent-group")).toHaveText("Today");
  await expect(page.getByTestId("entry").filter({ hasText: "notes.txt" })).toBeVisible();
});

test("phone: the Recent group stays on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello"),
  });
  await page.getByTestId("menu-button").click();
  await page.getByTestId("nav-recent").click();
  const group = page.getByTestId("recent-group");
  await expect(group).toHaveText("Today");
  const box = await group.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
