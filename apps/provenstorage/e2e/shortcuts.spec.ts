import { expect, test } from "@playwright/test";

test("slash searches, Ctrl+F finds, Ctrl+/ lists shortcuts, Ctrl+Alt+A shares", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles([
    { name: "alpha.txt", mimeType: "text/plain", buffer: Buffer.from("alpha") },
    { name: "beta.txt", mimeType: "text/plain", buffer: Buffer.from("beta") },
  ]);
  await expect(page.getByTestId("entry").filter({ hasText: "beta.txt" })).toBeVisible();

  await page.keyboard.press("/");
  const search = page.getByTestId("search");
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("");
  await search.fill("beta");
  await expect(page.getByTestId("entry")).toHaveCount(1);
  await expect(page.getByTestId("entry").filter({ hasText: "beta.txt" })).toBeVisible();

  await search.fill("");
  await page.getByTestId("entry").filter({ hasText: "alpha.txt" }).click();
  await page.keyboard.press("Control+f");
  await expect(search).toBeFocused();

  await page.keyboard.press("Control+/");
  const list = page.getByTestId("shortcuts-dialog");
  await expect(list).toBeVisible();
  await expect(list).toContainText("Ctrl+F");
  await expect(list).toContainText("Ctrl+/");
  await expect(list).toContainText("Ctrl+Alt+A");
  await expect(list.getByText("/", { exact: true })).toBeVisible();
  const box = await list.locator(".dialog").boundingBox();
  expect(box!.width).toBeLessThanOrEqual(1280);
  await page.keyboard.press("Escape");
  await expect(list).toHaveCount(0);

  await page.getByTestId("entry").filter({ hasText: "alpha.txt" }).click();
  await page.keyboard.press("Control+Alt+a");
  await expect(page.getByTestId("share-dialog")).toBeVisible();
  await expect(page.getByTestId("share-link")).toHaveAttribute("href", /\/share\//);
  await page.keyboard.press("Escape");

  await page.getByTestId("entry").filter({ hasText: "alpha.txt" }).click();
  await page.keyboard.press("v");
  await expect(page.getByTestId("browser")).toHaveAttribute("data-view", "grid");
  await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId("entry").filter({ hasText: "beta.txt" })).toHaveAttribute("data-selected", "true");
  await page.keyboard.press("v");
  await expect(page.getByTestId("browser")).toHaveAttribute("data-view", "list");

  await page.keyboard.press("#");
  await expect(page.getByTestId("entry").filter({ hasText: "beta.txt" })).toHaveCount(0);
  await expect(page.getByTestId("toast")).toContainText("moved to trash");
});

test("phone: the shortcut list fits a narrow screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.keyboard.press("Control+/");
  const dialog = page.getByTestId("shortcuts-dialog").locator(".dialog");
  await expect(dialog).toBeVisible();
  const box = await dialog.boundingBox();
  expect(box!.width).toBeLessThanOrEqual(390);
  expect(box!.x).toBeGreaterThanOrEqual(0);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  await expect(dialog).toContainText("Ctrl+Alt+A");
});
