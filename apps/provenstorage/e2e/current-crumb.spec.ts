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
}

test("the open folder is the current breadcrumb", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await expect(page.getByTestId("breadcrumb").filter({ hasText: "My Folders" })).toHaveAttribute("aria-current", "page");
  await openDocs(page, false);
  const here = page.getByTestId("breadcrumb").filter({ hasText: "Docs" });
  await expect(here).toHaveAttribute("aria-current", "page");
  await expect(here).not.toHaveRole("button");
  await page.getByTestId("breadcrumb").filter({ hasText: "My Folders" }).click();
  await expect(page.getByTestId("entry").filter({ hasText: "Docs" })).toBeVisible();
  await expect(page.getByTestId("breadcrumb").filter({ hasText: "Docs" })).toHaveCount(0);
});

test("phone: the current breadcrumb stays on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await openDocs(page, true);
  const here = page.getByTestId("breadcrumb").filter({ hasText: "Docs" });
  await expect(here).toHaveAttribute("aria-current", "page");
  const box = await here.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
