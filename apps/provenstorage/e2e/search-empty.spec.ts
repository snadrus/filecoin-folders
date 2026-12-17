import { expect, test } from "@playwright/test";

test("a search with no matches says No results", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello"),
  });
  await page.getByTestId("search").fill("zzzz-missing");
  await expect(page.getByTestId("empty")).toHaveText("No results");
  await expect(page.getByTestId("entry")).toHaveCount(0);
});

test("phone: the empty search stays on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.getByTestId("search-box").click();
  await page.getByTestId("search").pressSequentially("zzzz-missing");
  const empty = page.getByTestId("empty");
  await expect(empty).toHaveText("No results");
  const box = await empty.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
