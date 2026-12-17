import { expect, test } from "@playwright/test";

async function openDocs(page: import("@playwright/test").Page, phone: boolean) {
  await page.getByTestId(phone ? "new-fab" : "new-button").click();
  await page.getByTestId("new-menu").getByRole("button", { name: "New folder" }).click();
  await page.getByTestId("dialog-input").fill("Docs");
  await page.getByTestId("dialog-submit").click();
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello"),
  });
  const file = page.getByTestId("entry").filter({ hasText: "notes.txt" });
  await expect(file).toBeVisible();
  if (phone) await file.getByTestId("row-more").click();
  else await file.click({ button: "right" });
  await page.getByRole("button", { name: "Move to", exact: true }).click();
  await page.getByTestId("move-dest").selectOption({ label: "/Docs" });
  await page.getByTestId("move-confirm").click();
  await expect(file).toHaveCount(0);
  const folder = page.getByTestId("entry").filter({ hasText: "Docs" });
  if (phone) {
    await folder.getByTestId("row-more").click();
    await page.getByRole("button", { name: "Open", exact: true }).click();
  } else await folder.dblclick();
  await expect(page.getByTestId("breadcrumb").filter({ hasText: "Docs" })).toBeVisible();
  await page.keyboard.press("Escape");
}

test("the file menu acts on the open folder", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("file-menu").click();
  let menu = page.getByTestId("file-menu-panel");
  await expect(menu.getByRole("button", { name: "Rename" })).toBeDisabled();
  await expect(menu.getByRole("button", { name: "Download" })).toBeEnabled();
  await page.keyboard.press("Escape");
  await openDocs(page, false);
  await page.getByTestId("file-menu").click();
  menu = page.getByTestId("file-menu-panel");
  await expect(menu.getByRole("button", { name: "Rename" })).toBeEnabled();
  await menu.getByRole("button", { name: "Details" }).click();
  await expect(page.getByTestId("details").getByRole("heading", { name: "Docs" })).toBeVisible();
  await expect(page.getByTestId("detail-location")).toHaveText("My Folders");
});

test("phone: the open folder's file menu stays on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await openDocs(page, true);
  await page.getByTestId("file-menu").click();
  const menu = page.getByTestId("file-menu-panel");
  const details = menu.getByRole("button", { name: "Details" });
  await expect(details).toBeEnabled();
  const box = await menu.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  await details.click();
  await expect(page.getByTestId("details").getByRole("heading", { name: "Docs" })).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
