import { expect, test } from "@playwright/test";

async function upload(page: import("@playwright/test").Page) {
  await page.getByTestId("file-input").setInputFiles([
    { name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("the lighthouse stands on the coast") },
    { name: "other.txt", mimeType: "text/plain", buffer: Buffer.from("nothing special here") },
    { name: "clip.mp4", mimeType: "video/mp4", buffer: Buffer.from("video") },
  ]);
  await expect(page.getByTestId("entry").filter({ hasText: "clip.mp4" })).toBeVisible();
}

test("search finds a word inside a text file", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await upload(page);
  await page.getByTestId("search").fill("lighthouse");
  const hit = page.getByTestId("entry").filter({ hasText: "notes.txt" });
  await expect(hit).toBeVisible();
  await expect(hit.getByTestId("content-hit")).toContainText("lighthouse");
  await expect(page.getByTestId("entry").filter({ hasText: "other.txt" })).toHaveCount(0);
  await page.getByTestId("type-video").click();
  await expect(page.getByTestId("entry")).toHaveCount(0);
  await page.getByTestId("type-any").click();
  await page.getByTestId("search").fill("clip");
  await page.getByTestId("type-video").click();
  await expect(page.getByTestId("entry")).toHaveCount(1);
  await expect(page.getByTestId("entry").filter({ hasText: "clip.mp4" })).toBeVisible();
});

test("phone: a content match stays on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await upload(page);
  await page.getByTestId("search-box").click();
  await page.getByTestId("search").pressSequentially("lighthouse");
  const hit = page.getByTestId("content-hit");
  await expect(hit).toContainText("lighthouse");
  const box = await hit.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const chips = page.getByTestId("type-chips");
  await expect(chips).toBeVisible();
  const chipBox = await chips.boundingBox();
  expect(chipBox!.x).toBeGreaterThanOrEqual(0);
  expect(chipBox!.x + chipBox!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
