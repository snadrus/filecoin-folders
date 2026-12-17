import { expect, test, type Page } from "@playwright/test";

test.beforeEach(async ({ context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
});

async function uploadTwo(page: Page) {
  await page.getByTestId("file-input").setInputFiles([
    { name: "a.txt", mimeType: "text/plain", buffer: Buffer.from("a") },
    { name: "b.txt", mimeType: "text/plain", buffer: Buffer.from("b") },
  ]);
  await expect(page.getByTestId("entry").filter({ hasText: "a.txt" })).toBeVisible();
  await expect(page.getByTestId("entry").filter({ hasText: "b.txt" })).toBeVisible();
}

test("the selection bar copies every selected path", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await uploadTwo(page);
  await page.getByTestId("entry").filter({ hasText: "a.txt" }).click();
  await page.getByTestId("entry").filter({ hasText: "b.txt" }).click({ modifiers: ["Control"] });
  await page.getByTestId("batch-copy-path").click();
  await expect(page.getByTestId("toast").filter({ hasText: "Paths copied" })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("My Folders / a.txt\nMy Folders / b.txt");
});

test("phone: copy path stays on the selection bar", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "a.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("a"),
  });
  await page.getByTestId("entry").filter({ hasText: "a.txt" }).click();
  const button = page.getByTestId("batch-copy-path");
  await expect(button).toBeVisible();
  const box = await button.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  await button.click();
  await expect(page.getByTestId("toast").filter({ hasText: "Path copied" })).toBeVisible();
});
