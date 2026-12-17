import { expect, test } from "@playwright/test";

test.beforeEach(async ({ context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
});

async function copied(page: import("@playwright/test").Page): Promise<string> {
  return page.evaluate(() => navigator.clipboard.readText());
}

test("copy path copies the file and the open folder", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("file-menu").click();
  await expect(page.getByTestId("file-menu-panel").getByRole("button", { name: "Copy path", exact: true })).toBeDisabled();
  await page.keyboard.press("Escape");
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
  await page.getByTestId("context-menu").getByRole("button", { name: "Copy path", exact: true }).click();
  await expect(page.getByTestId("toast").filter({ hasText: "Path copied" })).toBeVisible();
  expect(await copied(page)).toBe("My Folders / notes.txt");
  await file.click({ button: "right" });
  await page.getByRole("button", { name: "Move to", exact: true }).click();
  await page.getByTestId("move-dest").selectOption({ label: "/Docs" });
  await page.getByTestId("move-confirm").click();
  await expect(file).toHaveCount(0);
  const folder = page.getByTestId("entry").filter({ hasText: "Docs" });
  await folder.dblclick();
  await expect(page.getByTestId("breadcrumb").filter({ hasText: "Docs" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByTestId("file-menu").click();
  await page.getByTestId("file-menu-panel").getByRole("button", { name: "Copy path", exact: true }).click();
  await expect(page.getByTestId("toast").filter({ hasText: "Path copied" })).toBeVisible();
  expect(await copied(page)).toBe("My Folders / Docs");
});

test("phone: copy path stays on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByTestId("file-menu")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("hello"),
  });
  await page.getByTestId("entry").filter({ hasText: "notes.txt" }).getByTestId("row-more").click();
  const button = page.getByTestId("context-menu").getByRole("button", { name: "Copy path", exact: true });
  const box = await button.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  await button.click();
  await expect(page.getByTestId("toast").filter({ hasText: "Path copied" })).toBeVisible();
  expect(await copied(page)).toBe("My Folders / notes.txt");
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
