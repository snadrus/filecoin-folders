import { expect, test, type Page } from "@playwright/test";

async function parkInDocs(page: Page, phone: boolean) {
  await page.getByTestId(phone ? "new-fab" : "new-button").click();
  await page.getByRole("button", { name: "New folder" }).click();
  await page.getByTestId("dialog-input").fill("Docs");
  await page.getByTestId("dialog-submit").click();
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello"),
  });
  const file = page.getByTestId("entry").filter({ hasText: "notes.txt" });
  await expect(file).toBeVisible();
  if (phone) await file.getByTestId("row-more").click();
  else await file.click({ button: "right" });
  await page.getByRole("button", { name: "Move to", exact: true }).click();
  await page.getByTestId("move-dest").selectOption({ label: "/Docs" });
  await page.getByTestId("move-confirm").click();
  await expect(file).toHaveCount(0);
}

test("details marks the matching folder in the location", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await parkInDocs(page, false);
  await page.getByTestId("search").fill("doc");
  await page.getByTestId("entry").filter({ hasText: "notes.txt" }).locator(".name").click();
  await page.getByTestId("details-toggle").click();
  const where = page.getByTestId("detail-location");
  await expect(where.getByTestId("search-hit")).toHaveText("Doc");
});

test("phone: a marked detail location stays on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await parkInDocs(page, true);
  await page.getByTestId("search-box").click();
  await page.getByTestId("search").pressSequentially("doc");
  await page.getByTestId("entry").filter({ hasText: "notes.txt" }).locator(".name").click();
  await page.getByTestId("details-toggle").click();
  const where = page.getByTestId("detail-location");
  await expect(where.getByTestId("search-hit")).toHaveText("Doc");
  const box = await where.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
