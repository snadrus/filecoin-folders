import { expect, test } from "@playwright/test";

async function threeFiles(page: import("@playwright/test").Page) {
  await page.getByTestId("new-button").click();
  await page.getByTestId("new-menu").getByRole("button", { name: "New folder" }).click();
  await page.getByTestId("dialog-input").fill("Docs");
  await page.getByTestId("dialog-submit").click();
  await page.getByTestId("file-input").setInputFiles([
    { name: "a.txt", mimeType: "text/plain", buffer: Buffer.from("a") },
    { name: "b.txt", mimeType: "text/plain", buffer: Buffer.from("b") },
    { name: "c.txt", mimeType: "text/plain", buffer: Buffer.from("c") },
  ]);
}

test("shift-click and ctrl-click select, and a drag moves the selection", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await threeFiles(page);
  await page.getByTestId("entry").filter({ hasText: "a.txt" }).click();
  await page.getByTestId("entry").filter({ hasText: "c.txt" }).click({ modifiers: ["Shift"] });
  await expect(page.locator("[data-testid=entry][aria-selected=true]")).toHaveCount(3);
  await page.getByTestId("entry").filter({ hasText: "b.txt" }).click({ modifiers: ["Control"] });
  await expect(page.getByTestId("entry").filter({ hasText: "b.txt" })).toHaveAttribute("aria-selected", "false");
  await expect(page.locator("[data-testid=entry][aria-selected=true]")).toHaveCount(2);
  await page.evaluate(() => {
    const row = [...document.querySelectorAll<HTMLElement>("[data-testid=entry]")].find((el) => el.textContent?.includes("a.txt"));
    const folder = [...document.querySelectorAll<HTMLElement>("[data-testid=entry]")].find((el) => el.textContent?.includes("Docs"));
    if (!row || !folder) throw new Error("missing row");
    const transfer = new DataTransfer();
    row.dispatchEvent(new DragEvent("dragstart", { bubbles: true, cancelable: true, dataTransfer: transfer }));
    folder.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer }));
  });
  await expect(page.getByTestId("entry").filter({ hasText: "a.txt" })).toHaveCount(0);
  await expect(page.getByTestId("entry").filter({ hasText: "c.txt" })).toHaveCount(0);
  await expect(page.getByTestId("entry").filter({ hasText: "b.txt" })).toBeVisible();
  await page.getByTestId("entry").filter({ hasText: "Docs" }).dblclick();
  await expect(page.getByTestId("entry").filter({ hasText: "a.txt" })).toBeVisible();
  await expect(page.getByTestId("entry").filter({ hasText: "c.txt" })).toBeVisible();
});

test("phone: a shift-click selection stays on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.getByTestId("new-fab").click();
  await page.getByTestId("new-menu").getByRole("button", { name: "New folder" }).click();
  await page.getByTestId("dialog-input").fill("Docs");
  await page.getByTestId("dialog-submit").click();
  await page.getByTestId("file-input").setInputFiles([
    { name: "a.txt", mimeType: "text/plain", buffer: Buffer.from("a") },
    { name: "b.txt", mimeType: "text/plain", buffer: Buffer.from("b") },
  ]);
  await page.getByTestId("entry").filter({ hasText: "a.txt" }).click();
  await page.getByTestId("entry").filter({ hasText: "b.txt" }).click({ modifiers: ["Shift"] });
  await expect(page.locator("[data-testid=entry][aria-selected=true]")).toHaveCount(2);
  const row = page.getByTestId("entry").filter({ hasText: "b.txt" });
  const box = await row.boundingBox();
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
