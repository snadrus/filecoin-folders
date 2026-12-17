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

test("a double-click on the open folder's name renames it", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("breadcrumb").filter({ hasText: "My Folders" }).dblclick();
  await expect(page.getByTestId("dialog-input")).toHaveCount(0);
  await openDocs(page, false);
  await page.locator("[data-testid=breadcrumb][data-current=true]").dblclick();
  const input = page.getByTestId("dialog-input");
  await expect(input).toHaveValue("Docs");
  await input.fill("Papers");
  await page.getByTestId("dialog-submit").click();
  await expect(page.locator("[data-testid=breadcrumb][data-current=true]")).toHaveText("Papers");
});

test("phone: renaming from the folder name stays on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await openDocs(page, true);
  const crumb = page.locator("[data-testid=breadcrumb][data-current=true]");
  await crumb.dblclick();
  const input = page.getByTestId("dialog-input");
  await expect(input).toHaveValue("Docs");
  const box = await input.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  await input.fill("Papers");
  await page.getByTestId("dialog-submit").click();
  await expect(page.locator("[data-testid=breadcrumb][data-current=true]")).toHaveText("Papers");
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
