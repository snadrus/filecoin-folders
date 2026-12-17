import { expect, test, type Page } from "@playwright/test";

async function nest(page: Page, phone: boolean) {
  await page.getByTestId(phone ? "new-fab" : "new-button").click();
  await page.getByTestId("new-menu").getByRole("button", { name: "New folder" }).click();
  await page.getByTestId("dialog-input").fill("Docs");
  await page.getByTestId("dialog-submit").click();
  await expect(page.getByTestId("entry").filter({ hasText: "Docs" })).toBeVisible();
  if (phone) await page.getByTestId("menu-button").click();
  await page.getByTestId("tree-node").filter({ hasText: "Docs" }).getByTestId("tree-open").click();
  await expect(page.getByTestId("breadcrumb").filter({ hasText: "Docs" })).toBeVisible();
  await page.getByTestId(phone ? "new-fab" : "new-button").click();
  await page.getByTestId("new-menu").getByRole("button", { name: "New folder" }).click();
  await page.getByTestId("dialog-input").fill("Plans");
  await page.getByTestId("dialog-submit").click();
  await expect(page.getByTestId("entry").filter({ hasText: "Plans" })).toBeVisible();
  await page.getByTestId("breadcrumb").filter({ hasText: "My Folders" }).click();
  if (!phone) await expect(page.getByTestId("tree-node").filter({ hasText: "Plans" })).toBeVisible();
}

test("arrow keys expand and walk the folder tree", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await nest(page, false);
  await page.getByRole("button", { name: "Collapse Docs" }).click();
  await expect(page.getByTestId("tree-node").filter({ hasText: "Plans" })).toHaveCount(0);
  const docs = page.getByTestId("tree-node").filter({ hasText: "Docs" }).getByTestId("tree-open");
  await docs.focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId("tree-node").filter({ hasText: "Plans" })).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByTestId("tree-node").filter({ hasText: "Plans" }).getByTestId("tree-open")).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(page.getByTestId("tree-node").filter({ hasText: "Docs" }).getByTestId("tree-open")).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(page.getByTestId("tree-node").filter({ hasText: "Plans" })).toHaveCount(0);
});

test("phone: arrow keys expand the folder tree in the menu", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await nest(page, true);
  await page.getByTestId("menu-button").click();
  await page.getByRole("button", { name: "Collapse Docs" }).click();
  const docs = page.getByTestId("tree-node").filter({ hasText: "Docs" }).getByTestId("tree-open");
  await docs.focus();
  await page.keyboard.press("ArrowRight");
  const plans = page.getByTestId("tree-node").filter({ hasText: "Plans" });
  await expect(plans).toBeVisible();
  const box = await plans.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
