import { expect, test, type Page } from "@playwright/test";

test.beforeEach(async ({ context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
});

async function copied(page: Page): Promise<string> {
  return page.evaluate(() => navigator.clipboard.readText());
}

test("Ctrl+Alt+L copies the share link", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "hello.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello provenstorage"),
  });
  await page.getByTestId("entry").filter({ hasText: "hello.txt" }).click();
  await page.keyboard.press("Control+Alt+l");
  await expect(page.getByTestId("toast").filter({ hasText: "Link copied" })).toBeVisible();
  expect(await copied(page)).toContain("/share/");
  await expect(page.getByTestId("share-dialog")).toHaveCount(0);
  await page.evaluate(() => navigator.clipboard.writeText(""));
});

test("phone: Ctrl+Alt+L copies the link on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "hello.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello provenstorage"),
  });
  const file = page.getByTestId("entry").filter({ hasText: "hello.txt" });
  await file.click();
  await page.keyboard.press("Control+Alt+l");
  await expect(page.getByTestId("toast").filter({ hasText: "Link copied" })).toBeVisible();
  expect(await copied(page)).toContain("/share/");
  const box = await file.boundingBox();
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  await page.evaluate(() => navigator.clipboard.writeText(""));
});
