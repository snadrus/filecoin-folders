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
  await expect(page.getByTestId("breadcrumb").filter({ hasText: "Docs" })).toHaveAttribute("data-current", "true");
}

test("right-click the open folder name for its menu", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await openDocs(page, false);
  await page.getByTestId("breadcrumb").filter({ hasText: "Docs" }).click({ button: "right" });
  const menu = page.getByTestId("context-menu");
  await expect(menu.getByRole("button", { name: "Rename" })).toBeVisible();
  await expect(menu.getByRole("button", { name: "Manage versions" })).toHaveCount(0);
  await menu.getByRole("button", { name: "Rename" }).click();
  await expect(page.getByTestId("dialog-input")).toHaveValue("Docs");
});

test("phone: a held touch on the open folder name opens its menu", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await openDocs(page, true);
  await page.evaluate(() => {
    const crumb = document.querySelector<HTMLElement>("[data-testid=breadcrumb][data-current=true]");
    if (!crumb) throw new Error("missing crumb");
    const rect = crumb.getBoundingClientRect();
    crumb.dispatchEvent(new PointerEvent("pointerdown", {
      bubbles: true,
      cancelable: true,
      pointerType: "touch",
      pointerId: 1,
      isPrimary: true,
      clientX: rect.x + 8,
      clientY: rect.y + 8,
    }));
  });
  const menu = page.getByTestId("context-menu");
  await expect(menu.getByRole("button", { name: "Rename" })).toBeVisible();
  const box = await menu.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  expect(box!.y + box!.height).toBeLessThanOrEqual(844);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
