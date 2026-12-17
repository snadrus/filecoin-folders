import { expect, test } from "@playwright/test";

async function hold(page: import("@playwright/test").Page, name: string) {
  await page.evaluate((label) => {
    const row = [...document.querySelectorAll<HTMLElement>("[data-testid=entry]")].find((el) => el.textContent?.includes(label));
    if (!row) throw new Error("missing row");
    const rect = row.getBoundingClientRect();
    row.dispatchEvent(new PointerEvent("pointerdown", {
      bubbles: true,
      cancelable: true,
      pointerType: "touch",
      pointerId: 1,
      isPrimary: true,
      clientX: rect.x + 12,
      clientY: rect.y + 12,
    }));
  }, name);
}

test("a held touch opens the item menu", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello"),
  });
  await hold(page, "notes.txt");
  const menu = page.getByTestId("context-menu");
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("button", { name: "Share" })).toBeVisible();
  const box = await menu.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  expect(box!.y + box!.height).toBeLessThanOrEqual(844);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});

test("a short touch does not open the item menu", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello"),
  });
  await hold(page, "notes.txt");
  await page.evaluate(() => {
    document.querySelector("[data-testid=entry]")?.dispatchEvent(new PointerEvent("pointerup", {
      bubbles: true,
      cancelable: true,
      pointerType: "touch",
      pointerId: 1,
      isPrimary: true,
    }));
  });
  await page.waitForTimeout(700);
  await expect(page.getByTestId("context-menu")).toHaveCount(0);
});
