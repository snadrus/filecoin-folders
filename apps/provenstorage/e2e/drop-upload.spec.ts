import { expect, test } from "@playwright/test";

test("dropping a file uploads it", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.evaluate(() => {
    const transfer = new DataTransfer();
    transfer.items.add(new File(["hello drop"], "dropped.txt", { type: "text/plain" }));
    document.querySelector("[data-testid=browser]")!.dispatchEvent(new DragEvent("drop", { bubbles: true, dataTransfer: transfer }));
  });
  await expect(page.getByTestId("entry").filter({ hasText: "dropped.txt" })).toBeVisible();
});

test("phone: a dropped file stays in the list", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.evaluate(() => {
    const transfer = new DataTransfer();
    transfer.items.add(new File(["hi"], "dropped.txt", { type: "text/plain" }));
    document.querySelector("[data-testid=browser]")!.dispatchEvent(new DragEvent("drop", { bubbles: true, dataTransfer: transfer }));
  });
  const row = page.getByTestId("entry").filter({ hasText: "dropped.txt" });
  await expect(row).toBeVisible();
  const box = await row.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
