import { expect, test } from "@playwright/test";

const files = [
  { name: "a.txt", mimeType: "text/plain", buffer: Buffer.from("a") },
  { name: "b.txt", mimeType: "text/plain", buffer: Buffer.from("b") },
  { name: "c.txt", mimeType: "text/plain", buffer: Buffer.from("c") },
];

async function sweep(page: import("@playwright/test").Page) {
  const browser = await page.getByTestId("browser").boundingBox();
  const first = await page.getByTestId("entry").first().boundingBox();
  const last = await page.getByTestId("entry").last().boundingBox();
  await page.mouse.move(browser!.x + 4, first!.y + 8);
  await page.mouse.down();
  await page.mouse.move(last!.x + last!.width - 12, last!.y + last!.height - 4, { steps: 12 });
  await expect(page.getByTestId("marquee")).toBeVisible();
  await page.mouse.up();
}

test("dragging a box selects the rows it covers", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles(files);
  await expect(page.getByTestId("entry")).toHaveCount(3);
  await sweep(page);
  await expect(page.locator("[data-testid=entry][aria-selected=true]")).toHaveCount(3);
  await page.getByTestId("entry").filter({ hasText: "b.txt" }).click();
  await expect(page.locator("[data-testid=entry][aria-selected=true]")).toHaveCount(1);
});

test("phone: a drag box stays on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles(files);
  await expect(page.getByTestId("entry")).toHaveCount(3);
  await sweep(page);
  await expect(page.locator("[data-testid=entry][aria-selected=true]")).toHaveCount(3);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
