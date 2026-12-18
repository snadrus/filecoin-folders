import { expect, test, type Page } from "@playwright/test";

const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

function watch(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  return errors;
}

async function fits(page: Page, width: number): Promise<void> {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  const box = await page.locator("body").boundingBox();
  expect(box!.x + box!.width).toBeLessThanOrEqual(width + 1);
}

async function openNav(page: Page, id: string, phone: boolean): Promise<void> {
  if (phone) {
    await page.getByTestId("menu-button").click();
    await page.getByTestId(id).click();
  } else {
    await page.getByTestId(id).click();
  }
}

async function walk(page: Page, phone: boolean, width: number): Promise<void> {
  const errors = watch(page);
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  const places = ["nav-recent", "nav-starred", "nav-shared", "nav-loose", "nav-storage", "nav-trash", "nav-drive"];
  for (const id of places) {
    await openNav(page, id, phone);
    await expect(page.getByTestId("browser")).toBeVisible();
    await fits(page, width);
  }
  await page.getByTestId("view-grid").click();
  await fits(page, width);
  await page.getByTestId("view-list").click();
  await page.getByTestId("file-input").setInputFiles([
    { name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("# Hello\n\nA [link](https://example.com) and a table.\n") },
    { name: "photo.png", mimeType: "image/png", buffer: png },
    { name: "sheet.csv", mimeType: "text/csv", buffer: Buffer.from("Item,Amount\nPens,2") },
    { name: "clip.mp4", mimeType: "video/mp4", buffer: Buffer.from("not-a-real-video") },
    { name: "code.ts", mimeType: "text/plain", buffer: Buffer.from("export const n = 1;\n") },
  ]);
  await expect(page.getByTestId("entry").filter({ hasText: "notes.txt" })).toBeVisible();
  for (const name of ["photo.png", "notes.txt", "code.ts", "sheet.csv"]) {
    await page.getByTestId("entry").filter({ hasText: name }).dblclick();
    await expect(page.getByTestId("preview")).toBeVisible();
    const close = page.getByRole("button", { name: "Close preview" });
    const box = await close.boundingBox();
    expect(box, `Close preview for ${name}`).toBeTruthy();
    expect(box!.x).toBeGreaterThanOrEqual(-1);
    expect(box!.x + box!.width).toBeLessThanOrEqual(width + 1);
    await close.click();
    await expect(page.getByTestId("preview")).toBeHidden();
  }
  await page.getByTestId("entry").filter({ hasText: "notes.txt" }).click({ button: phone ? "left" : "right" });
  if (phone) await page.getByTestId("entry").filter({ hasText: "notes.txt" }).getByTestId("row-more").click();
  await page.getByTestId("context-menu").getByRole("button", { name: "Details" }).click();
  await expect(page.getByTestId("details")).toBeVisible();
  await fits(page, width);
  await page.getByRole("button", { name: "Close details" }).click();
  if (phone) await page.getByTestId("search-box").click();
  await page.getByTestId("search-filter").click();
  await expect(page.getByTestId("advanced-search")).toBeVisible();
  await fits(page, width);
  await page.getByRole("button", { name: "Cancel" }).click();
  if (phone) await page.getByTestId("new-fab").click();
  else await page.getByTestId("new-button").click();
  await expect(page.getByRole("button", { name: "Meeting notes" })).toBeVisible();
  await page.keyboard.press("Escape");
  const copy = await page.locator("body").innerText();
  const banned = copy.replace(/Filecoin Drive/g, "").match(/\bdrive\b/i);
  expect(banned).toBeNull();
  expect(errors.filter((line) => !/favicon|Download the React DevTools/i.test(line))).toEqual([]);
}

test("desktop walk stays inside 1280 and says folders", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await walk(page, false, 1280);
});

test("phone walk stays inside 390 and says folders", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await walk(page, true, 390);
});
