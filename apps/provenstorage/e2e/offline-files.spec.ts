import { expect, test } from "@playwright/test";

test("an offline copy still previews when the browser is offline", async ({ page, context }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles([
    { name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("cached line") },
    { name: "other.txt", mimeType: "text/plain", buffer: Buffer.from("stay online") },
  ]);
  const notes = page.getByTestId("entry").filter({ hasText: "notes.txt" });
  await expect(notes).toBeVisible();
  await notes.click({ button: "right" });
  await page.getByTestId("context-menu").getByRole("button", { name: "Make available offline" }).click();
  await expect(notes.getByTestId("offline-badge")).toBeVisible();
  await notes.click({ button: "right" });
  await page.getByTestId("context-menu").getByRole("button", { name: "Details" }).click();
  await expect(page.getByTestId("offline-details")).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Close details" }).click();
  await context.setOffline(true);
  await expect(page.getByTestId("offline-chip")).toBeVisible();
  await notes.dblclick();
  await expect(page.getByTestId("preview")).toContainText("cached line");
  await page.getByRole("button", { name: "Close preview" }).click();
  await page.getByTestId("offline-filter").click();
  await expect(notes).toBeVisible();
  await expect(page.getByTestId("entry").filter({ hasText: "other.txt" })).toHaveCount(0);
});

test("phone: offline actions fit a 390px screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("cached line"),
  });
  const notes = page.getByTestId("entry").filter({ hasText: "notes.txt" });
  await notes.getByTestId("row-more").click();
  const action = page.getByTestId("context-menu").getByRole("button", { name: "Make available offline" });
  await expect(action).toBeVisible();
  const box = await action.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  expect(box!.y + box!.height).toBeLessThanOrEqual(844);
  await action.click();
  await expect(notes.getByTestId("offline-badge")).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
