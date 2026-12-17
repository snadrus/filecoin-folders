import { expect, test, type Page } from "@playwright/test";

async function openDetails(page: Page, name: string, phone: boolean) {
  const row = page.getByTestId("entry").filter({ hasText: name });
  if (phone) await row.getByTestId("row-more").click();
  else await row.click({ button: "right" });
  await page.getByTestId("context-menu").getByRole("button", { name: "Details" }).click();
  await expect(page.getByTestId("activity")).toBeVisible();
}

test("details records an upload, a rename, a move, and a new version", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello"),
  });
  await openDetails(page, "notes.txt", false);
  await expect(page.getByTestId("activity-uploaded")).toContainText("You uploaded this");

  await page.getByTestId("entry").filter({ hasText: "notes.txt" }).click({ button: "right" });
  await page.getByTestId("context-menu").getByRole("button", { name: "Rename", exact: true }).click();
  await page.getByTestId("dialog-input").fill("letter.txt");
  await page.getByTestId("dialog-submit").click();
  await expect(page.getByTestId("activity-renamed")).toContainText("You renamed this from “notes.txt”");

  await page.getByRole("button", { name: "Close details" }).click();
  await page.getByTestId("entry").filter({ hasText: "letter.txt" }).click({ button: "right" });
  await page.getByTestId("context-menu").getByRole("button", { name: "Move to", exact: true }).click();
  await page.getByTestId("move-new-name").fill("Inbox");
  await page.getByTestId("move-new-folder").click();
  await page.getByTestId("move-confirm").click();
  await page.getByTestId("entry").filter({ hasText: "Inbox" }).dblclick();
  await expect(page.getByTestId("entry").filter({ hasText: "letter.txt" })).toBeVisible();
  await openDetails(page, "letter.txt", false);
  await expect(page.getByTestId("activity-moved")).toContainText("You moved this from My Folders");
  await expect(page.getByTestId("activity-uploaded")).toBeVisible();

  await page.getByRole("button", { name: "Close details" }).click();
  await page.getByTestId("file-input").setInputFiles({
    name: "letter.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("revised"),
  });
  await page.getByTestId("upload-conflict-ok").click();
  await expect(page.getByTestId("entry").filter({ hasText: "letter.txt" })).toHaveCount(1);
  await openDetails(page, "letter.txt", false);
  await expect(page.getByTestId("activity-version")).toContainText("You saved a new version");
});

test("phone: a file's activity stays on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello"),
  });
  await openDetails(page, "notes.txt", true);
  const line = page.getByTestId("activity-uploaded");
  await expect(line).toContainText("You uploaded this");
  const box = await line.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
