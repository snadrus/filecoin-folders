import { expect, test, type Page } from "@playwright/test";

async function folder(page: Page, name: string, phone: boolean) {
  await page.getByTestId(phone ? "new-fab" : "new-button").click();
  await page.getByTestId("new-menu").getByRole("button", { name: "New folder" }).click();
  await page.getByTestId("dialog-input").fill(name);
  await page.getByTestId("dialog-submit").click();
}

async function moveFile(page: Page, name: string, dest: string, phone: boolean) {
  const file = page.getByTestId("entry").filter({ hasText: name });
  if (phone) await file.getByTestId("row-more").click();
  else await file.click({ button: "right" });
  await page.getByRole("button", { name: "Move to", exact: true }).click();
  await page.getByTestId("move-dest").selectOption({ label: dest });
  await page.getByTestId("move-confirm").click();
  await expect(file).toHaveCount(0);
}

test("move remembers the last folder", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await folder(page, "Docs", false);
  await folder(page, "Notes", false);
  await page.getByTestId("file-input").setInputFiles({
    name: "a.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("a"),
  });
  await moveFile(page, "a.txt", "/Docs", false);
  await page.getByTestId("file-input").setInputFiles({
    name: "b.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("b"),
  });
  await page.getByTestId("entry").filter({ hasText: "b.txt" }).click({ button: "right" });
  await page.getByRole("button", { name: "Move to", exact: true }).click();
  await expect(page.getByTestId("move-dest")).toHaveValue(encodeURIComponent("/Docs"));
  await page.getByRole("button", { name: "Cancel" }).click();
  await page.reload();
  await page.getByTestId("entry").filter({ hasText: "b.txt" }).click({ button: "right" });
  await page.getByRole("button", { name: "Move to", exact: true }).click();
  await expect(page.getByTestId("move-dest")).toHaveValue(encodeURIComponent("/Docs"));
});

test("phone: the remembered folder stays on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await folder(page, "Docs", true);
  await page.getByTestId("file-input").setInputFiles({
    name: "a.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("a"),
  });
  await moveFile(page, "a.txt", "/Docs", true);
  await page.getByTestId("file-input").setInputFiles({
    name: "b.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("b"),
  });
  await page.getByTestId("entry").filter({ hasText: "b.txt" }).getByTestId("row-more").click();
  await page.getByTestId("context-menu").getByRole("button", { name: "Move to", exact: true }).click();
  const dest = page.getByTestId("move-dest");
  await expect(dest).toHaveValue(encodeURIComponent("/Docs"));
  const box = await dest.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
