import { expect, test } from "@playwright/test";

async function upload(page: import("@playwright/test").Page) {
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello"),
  });
}

test("Ctrl+C then Ctrl+V copies the file", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await upload(page);
  await page.getByTestId("entry").filter({ hasText: "notes.txt" }).click();
  await page.keyboard.press("Control+c");
  await page.keyboard.press("Control+v");
  await expect(page.locator("[data-testid=entry][aria-selected=true]")).toContainText("notes (copy).txt");
  await expect(page.getByTestId("entry").filter({ hasText: "notes.txt" })).toBeVisible();
});

test("a pasted file uploads into the folder", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  const pasted = await page.getByTestId("browser").evaluate((el) => {
    const data = new DataTransfer();
    data.items.add(new File(["hello"], "pasted.txt", { type: "text/plain" }));
    const event = new ClipboardEvent("paste", { bubbles: true, clipboardData: data });
    el.dispatchEvent(event);
    return event.clipboardData?.files.length ?? 0;
  });
  expect(pasted).toBeGreaterThan(0);
  await expect(page.getByTestId("entry").filter({ hasText: "pasted.txt" })).toBeVisible();
});

test("phone: a pasted copy stays on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await upload(page);
  await page.getByTestId("entry").filter({ hasText: "notes.txt" }).click();
  await page.keyboard.press("Control+c");
  await page.keyboard.press("Control+v");
  const row = page.getByTestId("entry").filter({ hasText: "notes (copy).txt" });
  await expect(row).toBeVisible();
  const box = await row.boundingBox();
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
