import { expect, test } from "@playwright/test";

async function chord(page: import("@playwright/test").Page) {
  await page.keyboard.press("Alt+v");
  await page.keyboard.press("a");
}

test("Alt+V then A shows and hides activity", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  const startedOpen = (await page.getByTestId("txlog").count()) > 0;
  await chord(page);
  if (startedOpen) await expect(page.getByTestId("txlog")).toHaveCount(0);
  else await expect(page.getByTestId("txlog")).toBeVisible();
  await chord(page);
  if (startedOpen) await expect(page.getByTestId("txlog")).toBeVisible();
  else await expect(page.getByTestId("txlog")).toHaveCount(0);
});

test("phone: the activity panel stays on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  if ((await page.getByTestId("txlog").count()) === 0) await chord(page);
  const panel = page.getByTestId("txlog");
  await expect(panel).toBeVisible();
  const box = await panel.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
