import { expect, test } from "@playwright/test";

test.beforeEach(async ({ context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
});

test("the selection bar copies every selected name", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles([
    { name: "a.txt", mimeType: "text/plain", buffer: Buffer.from("a") },
    { name: "b.txt", mimeType: "text/plain", buffer: Buffer.from("b") },
  ]);
  await expect(page.getByTestId("entry").filter({ hasText: "b.txt" })).toBeVisible();
  await page.getByTestId("entry").filter({ hasText: "a.txt" }).click();
  await page.getByTestId("entry").filter({ hasText: "b.txt" }).click({ modifiers: ["Control"] });
  await page.getByTestId("batch-copy-name").click();
  await expect(page.getByTestId("toast").filter({ hasText: "Names copied" })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("a.txt\nb.txt");
});

test("phone: copy name stays on the selection bar", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "a.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("a"),
  });
  await page.getByTestId("entry").filter({ hasText: "a.txt" }).click();
  const button = page.getByTestId("batch-copy-name");
  await expect(button).toBeVisible();
  const box = await button.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  await button.click();
  await expect(page.getByTestId("toast").filter({ hasText: "Name copied" })).toBeVisible();
});
