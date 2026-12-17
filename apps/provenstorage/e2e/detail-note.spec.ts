import { expect, test } from "@playwright/test";

async function upload(page: import("@playwright/test").Page) {
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello"),
  });
  await expect(page.getByTestId("entry").filter({ hasText: "notes.txt" })).toBeVisible();
}

async function openDetails(page: import("@playwright/test").Page, name: string, phone: boolean) {
  const row = page.getByTestId("entry").filter({ hasText: name });
  if (phone) await row.getByTestId("row-more").click();
  else await row.click({ button: "right" });
  await page.getByRole("button", { name: "Details", exact: true }).click();
  await expect(page.getByTestId("details").getByRole("heading", { name })).toBeVisible();
}

test("a description stays with the file", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await upload(page);
  await openDetails(page, "notes.txt", false);
  const note = page.getByTestId("detail-description");
  await note.fill("Meeting notes");
  await expect(note).toHaveValue("Meeting notes");
  await page.reload();
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await openDetails(page, "notes.txt", false);
  await expect(page.getByTestId("detail-description")).toHaveValue("Meeting notes");
  await page.getByRole("button", { name: "Close details" }).click();
  await page.getByTestId("entry").filter({ hasText: "notes.txt" }).click();
  await page.keyboard.press("F2");
  await page.getByTestId("dialog-input").fill("memo.txt");
  await page.getByTestId("dialog-submit").click();
  await expect(page.getByTestId("entry").filter({ hasText: "memo.txt" })).toBeVisible();
  await openDetails(page, "memo.txt", false);
  await expect(page.getByTestId("detail-description")).toHaveValue("Meeting notes");
});

test("phone: the description field stays on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await upload(page);
  await openDetails(page, "notes.txt", true);
  const note = page.getByTestId("detail-description");
  const box = await note.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  await note.fill("On the phone");
  await expect(note).toHaveValue("On the phone");
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
