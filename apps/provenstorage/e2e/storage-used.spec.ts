import { expect, test } from "@playwright/test";

test("the nav shows how much is stored", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await expect(page.getByTestId("storage-used")).toHaveText("0 B stored");
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello"),
  });
  await expect(page.getByTestId("storage-used")).toHaveText("5 B stored");
});

test("phone: stored amount sits in the menu drawer", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByTestId("menu-button").click();
  const used = page.getByTestId("storage-used");
  await expect(used).toBeVisible();
  await expect(used).toHaveText("0 B stored");
  const box = await used.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
