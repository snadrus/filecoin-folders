import { expect, test, type Page } from "@playwright/test";

function wav(): Buffer {
  const samples = 200;
  const data = Buffer.alloc(44 + samples * 2);
  data.write("RIFF", 0);
  data.writeUInt32LE(36 + samples * 2, 4);
  data.write("WAVE", 8);
  data.write("fmt ", 12);
  data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20);
  data.writeUInt16LE(1, 22);
  data.writeUInt32LE(8000, 24);
  data.writeUInt32LE(16000, 28);
  data.writeUInt16LE(2, 32);
  data.writeUInt16LE(16, 34);
  data.write("data", 36);
  data.writeUInt32LE(samples * 2, 40);
  return data;
}

async function openAudio(page: Page) {
  await page.getByTestId("file-input").setInputFiles({
    name: "tone.wav",
    mimeType: "audio/wav",
    buffer: wav(),
  });
  await page.getByTestId("entry").filter({ hasText: "tone.wav" }).click();
  await page.keyboard.press("Control+Alt+P");
  await expect(page.getByTestId("preview-audio")).toBeVisible();
}

async function paused(page: Page): Promise<boolean> {
  return page.evaluate(() => document.querySelector<HTMLMediaElement>("[data-testid=preview-audio]")?.paused ?? true);
}

test("Space plays and pauses a preview", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await openAudio(page);
  await page.keyboard.press("Space");
  await expect.poll(() => paused(page)).toBe(false);
  await page.keyboard.press("Space");
  await expect.poll(() => paused(page)).toBe(true);
});

test("phone: an audio preview stays on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await openAudio(page);
  const box = await page.getByTestId("preview").boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  await page.keyboard.press("Space");
  await expect.poll(() => paused(page)).toBe(false);
});
