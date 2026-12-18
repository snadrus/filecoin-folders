import { expect, test, type Page } from "@playwright/test";

const NOTES = "https://cal.scionbase.ai/share/?name=notes.txt#fp=sharedsecret";
const BUDGET = "https://cal.scionbase.ai/share/?name=Budget.psgrid#fp=gridsheet";

async function expectNoShareStorage(page: Page) {
  await expect(page.getByTestId("shared-panel")).toHaveAttribute("data-settled", "1");
  const dump = await page.evaluate(() => JSON.stringify(localStorage));
  expect(dump).not.toContain("fifolders:shared-with-me");
  expect(dump).not.toContain("sharedsecret");
  expect(dump).not.toContain("gridsheet");
  expect(dump).not.toContain("#fp=");
}

test("shared links are remembered, pasted, copied, opened, and removed", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/?name=notes.txt#fp=sharedsecret");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("nav-shared").click();
  await expect(page.getByTestId("breadcrumb").filter({ hasText: "Shared with me" })).toBeVisible();
  const notes = page.getByTestId("shared-row").filter({ hasText: "notes.txt" });
  await expect(notes.getByTestId("shared-kind")).toHaveText("Document");
  await expect(notes.getByTestId("shared-opened")).not.toHaveText("");
  await expect(page.getByTestId("shared-note")).toHaveText("Saving Shared with me needs a private volume.");
  await expectNoShareStorage(page);

  await page.getByTestId("shared-input").fill(BUDGET);
  await page.getByTestId("shared-add").locator("button").click();
  const budget = page.getByTestId("shared-row").filter({ hasText: "Budget.psgrid" });
  await expect(budget.getByTestId("shared-kind")).toHaveText("Spreadsheet");
  await budget.getByTestId("shared-copy").click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain("Budget.psgrid");

  const popupPromise = page.waitForEvent("popup");
  await notes.getByTestId("shared-open").click();
  expect((await popupPromise).url()).toContain("notes.txt");

  await budget.getByTestId("shared-remove").click();
  await expect(budget).toHaveCount(0);
  await expect(notes).toBeVisible();
  await page.reload();
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("nav-shared").click();
  await expect(page.getByTestId("shared-row").filter({ hasText: "notes.txt" })).toBeVisible();
  await expect(page.getByTestId("shared-row").filter({ hasText: "Budget.psgrid" })).toHaveCount(0);
  await expectNoShareStorage(page);
});

test("a long hash that is not a share is ignored", async ({ page }) => {
  await page.goto("/#not-a-share-link-at-all");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("nav-shared").click();
  await expect(page.getByTestId("shared-panel")).toHaveAttribute("data-settled", "1");
  await expect(page.getByTestId("shared-row")).toHaveCount(0);
  await expect(page.getByTestId("shared-note")).toBeVisible();
  await expectNoShareStorage(page);
});

test("a private volume keeps a pasted share across reload", async ({ page }) => {
  await page.goto("/?private=1");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("nav-shared").click();
  await expect(page.getByTestId("shared-note")).toHaveCount(0);
  await page.getByTestId("shared-input").fill(BUDGET);
  await page.getByTestId("shared-add").locator("button").click();
  await expect(page.getByTestId("shared-row").filter({ hasText: "Budget.psgrid" })).toBeVisible();
  await expectNoShareStorage(page);
  await page.goto("/?private=1");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("nav-shared").click();
  await expect(page.getByTestId("shared-row").filter({ hasText: "Budget.psgrid" })).toBeVisible();
  await expect(page.getByTestId("shared-note")).toHaveCount(0);
  await expectNoShareStorage(page);
  await page.getByTestId("nav-drive").click();
  await expect(page.getByText(".provenstorage", { exact: true })).toHaveCount(0);
  await expect(page.getByText("shared-with-me.json", { exact: true })).toHaveCount(0);
});

test("phone: a shared link stays on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.getByTestId("menu-button").click();
  await page.getByTestId("nav-shared").click();
  await page.getByTestId("shared-input").fill(NOTES);
  await page.getByTestId("shared-add").locator("button").click();
  const row = page.getByTestId("shared-row");
  await expect(row.getByTestId("shared-name")).toHaveText("notes.txt");
  await expect(page.getByTestId("shared-note")).toBeVisible();
  await expectNoShareStorage(page);
  const box = await row.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
