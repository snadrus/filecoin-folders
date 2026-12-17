import { expect, test } from "@playwright/test";

async function clickEmpty(page: import("@playwright/test").Page) {
  await page.getByTestId("browser").evaluate((el) => {
    el.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}

test("a click on empty space clears the selection", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello"),
  });
  await page.getByTestId("entry").filter({ hasText: "notes.txt" }).click();
  await expect(page.locator("[data-testid=entry][aria-selected=true]")).toHaveCount(1);
  const browser = await page.getByTestId("browser").boundingBox();
  await page.mouse.click(browser!.x + 24, browser!.y + browser!.height - 24);
  await expect(page.locator("[data-testid=entry][aria-selected=true]")).toHaveCount(0);
});

test("phone: a click on empty space clears the selection", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello"),
  });
  await page.getByTestId("entry").filter({ hasText: "notes.txt" }).click();
  await expect(page.locator("[data-testid=entry][aria-selected=true]")).toHaveCount(1);
  await clickEmpty(page);
  await expect(page.locator("[data-testid=entry][aria-selected=true]")).toHaveCount(0);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
