import { expect, test, type Page } from "@playwright/test";

async function openDocs(page: Page) {
  await page.getByTestId("new-button").click();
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
  await file.click({ button: "right" });
  await page.getByRole("button", { name: "Move to", exact: true }).click();
  await page.getByTestId("move-dest").selectOption({ label: "/Docs" });
  await page.getByTestId("move-confirm").click();
  await expect(file).toHaveCount(0);
  await page.getByTestId("entry").filter({ hasText: "Docs" }).dblclick();
  await expect(page.getByTestId("breadcrumb").filter({ hasText: "Docs" })).toBeVisible();
}

test("the tab names the open place", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await expect(page).toHaveTitle("My Folders - Filecoin Drive");
  await openDocs(page);
  await expect(page).toHaveTitle("Docs - Filecoin Drive");
  await page.getByTestId("nav-recent").click();
  await expect(page).toHaveTitle("Recent - Filecoin Drive");
  await page.getByTestId("nav-trash").click();
  await expect(page).toHaveTitle("Trash - Filecoin Drive");
  await page.getByTestId("nav-drive").click();
  await page.getByTestId("search").fill("notes");
  await expect(page).toHaveTitle("Search - Filecoin Drive");
});

test("phone: the tab still names the place", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await expect(page).toHaveTitle("My Folders - Filecoin Drive");
  await page.getByTestId("menu-button").click();
  await page.getByTestId("nav-starred").click();
  await expect(page).toHaveTitle("Starred - Filecoin Drive");
  await page.getByTestId("search-box").click();
  await page.getByTestId("search").pressSequentially("a");
  await expect(page).toHaveTitle("Search - Filecoin Drive");
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
