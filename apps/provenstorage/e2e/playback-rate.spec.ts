import { expect, test } from "@playwright/test";

const wav = Buffer.from("RIFF$\0\0\0WAVEfmt \x10\0\0\0\x01\0\x01\0\x40\x1f\0\0\x40\x1f\0\0\x01\0\x08\0data\0\0\0\0");

test("audio and video previews can change speed", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({ name: "clip.wav", mimeType: "audio/wav", buffer: wav });
  await page.getByTestId("entry").filter({ hasText: "clip.wav" }).dblclick();
  await page.getByTestId("rate-15").click();
  await expect(page.getByTestId("rate-15")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("rate-1")).toHaveAttribute("aria-pressed", "false");
  expect(await page.getByTestId("preview-audio").evaluate((el: HTMLAudioElement) => el.playbackRate)).toBe(1.5);
  await page.getByRole("button", { name: "Close preview" }).click();
  await page.getByTestId("file-input").setInputFiles({ name: "clip.mp4", mimeType: "video/mp4", buffer: Buffer.from("not-a-real-movie") });
  await page.getByTestId("entry").filter({ hasText: "clip.mp4" }).dblclick();
  await page.getByTestId("rate-2").click();
  expect(await page.getByTestId("preview-video").evaluate((el: HTMLVideoElement) => el.playbackRate)).toBe(2);
});

test("phone: playback speeds stay on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({ name: "clip.wav", mimeType: "audio/wav", buffer: wav });
  await page.getByTestId("entry").filter({ hasText: "clip.wav" }).dblclick();
  const bar = page.getByTestId("rate-bar");
  await expect(bar).toBeVisible();
  const box = await bar.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
