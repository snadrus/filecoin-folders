import { expect, test } from "@playwright/test";

const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

test("camera upload asks for one photo and adds it", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("new-button").click();
  const chooserPromise = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Camera" }).click();
  const chooser = await chooserPromise;
  expect(chooser.isMultiple()).toBe(false);
  await expect(page.getByTestId("camera-picker")).toHaveAttribute("capture", "environment");
  await chooser.setFiles({ name: "photo.png", mimeType: "image/png", buffer: png });
  await expect(page.getByTestId("entry").filter({ hasText: "photo.png" })).toBeVisible();
});

test("phone: camera sits in the create sheet", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByTestId("new-fab").click();
  const camera = page.getByRole("button", { name: "Camera" });
  await expect(camera).toBeVisible();
  const box = await camera.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  expect(box!.y + box!.height).toBeLessThanOrEqual(844);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
