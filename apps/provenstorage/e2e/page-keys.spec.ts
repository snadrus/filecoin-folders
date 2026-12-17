import { expect, test, type Page } from "@playwright/test";

const names = Array.from({ length: 12 }, (_, index) => `f${String(index).padStart(2, "0")}.txt`);

async function upload(page: Page) {
  await page.getByTestId("file-input").setInputFiles(
    names.map((name) => ({ name, mimeType: "text/plain", buffer: Buffer.from("x") })),
  );
  await expect(page.getByTestId("entry").filter({ hasText: "f11.txt" })).toBeVisible();
}

function selectedPath(page: Page) {
  return page.locator("[data-testid=entry][aria-selected=true]").first().getAttribute("data-path");
}

test("Page Down and Page Up jump through the files", async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 480 });
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await upload(page);
  await page.getByTestId("entry").filter({ hasText: "f00.txt" }).click();
  let presses = 0;
  while (presses < 20) {
    const path = decodeURIComponent((await selectedPath(page)) ?? "");
    if (path.endsWith("f11.txt")) break;
    await page.keyboard.press("PageDown");
    presses += 1;
  }
  expect(presses).toBeGreaterThan(0);
  expect(presses).toBeLessThan(names.length);
  presses = 0;
  while (presses < 20) {
    const path = decodeURIComponent((await selectedPath(page)) ?? "");
    if (path.endsWith("f00.txt")) break;
    await page.keyboard.press("PageUp");
    presses += 1;
  }
  expect(presses).toBeGreaterThan(0);
  expect(presses).toBeLessThan(names.length);
  await page.keyboard.press("Control+/");
  await expect(page.getByTestId("shortcuts-dialog")).toContainText("Page Up / Page Down");
});

test("phone: Page Down moves the selection", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 700 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await upload(page);
  await page.getByTestId("entry").filter({ hasText: "f00.txt" }).click();
  await page.keyboard.press("PageDown");
  const path = decodeURIComponent((await selectedPath(page)) ?? "");
  expect(path.endsWith("f00.txt")).toBe(false);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
