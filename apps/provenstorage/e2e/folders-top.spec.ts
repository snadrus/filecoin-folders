import { expect, test } from "@playwright/test";

test("folders can sort in with the files", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("new-button").click();
  await page.getByTestId("new-menu").getByRole("button", { name: "New folder" }).click();
  await page.getByTestId("dialog-input").fill("Zed");
  await page.getByTestId("dialog-submit").click();
  await page.getByTestId("file-input").setInputFiles({
    name: "a.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("a"),
  });
  await expect(page.getByTestId("entry").first()).toContainText("Zed");
  const toggle = page.getByTestId("folders-on-top");
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByTestId("entry").first()).toContainText("a.txt");
  await page.reload();
  await expect(page.getByTestId("folders-on-top")).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByTestId("entry").first()).toContainText("a.txt");
});

test("phone: folders on top stays on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  const toggle = page.getByTestId("folders-on-top");
  await expect(toggle).toBeVisible();
  const box = await toggle.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
