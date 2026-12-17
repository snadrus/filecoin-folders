import { expect, test, type Page } from "@playwright/test";

async function drag(page: Page, name: string, type: "dragstart" | "dragend") {
  await page.evaluate(({ name, type }) => {
    const row = [...document.querySelectorAll<HTMLElement>("[data-testid=entry]")].find((el) => el.textContent?.includes(name));
    const transfer = new DataTransfer();
    row?.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: transfer }));
  }, { name, type });
}

test("dragging several files shows how many", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles([
    { name: "a.txt", mimeType: "text/plain", buffer: Buffer.from("a") },
    { name: "b.txt", mimeType: "text/plain", buffer: Buffer.from("b") },
  ]);
  await expect(page.getByTestId("selection-count")).toHaveText("2 selected");
  await drag(page, "a.txt", "dragstart");
  await expect(page.getByTestId("drag-count")).toHaveText("2 items");
  await drag(page, "a.txt", "dragend");
  await expect(page.getByTestId("drag-count")).toHaveCount(0);
});

test("phone: the drag count stays on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles([
    { name: "a.txt", mimeType: "text/plain", buffer: Buffer.from("a") },
    { name: "b.txt", mimeType: "text/plain", buffer: Buffer.from("b") },
  ]);
  await drag(page, "a.txt", "dragstart");
  const box = await page.getByTestId("drag-count").boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  await drag(page, "a.txt", "dragend");
  await expect(page.getByTestId("drag-count")).toHaveCount(0);
});
