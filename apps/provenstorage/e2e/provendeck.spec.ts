import { expect, test } from "@playwright/test";

test("New > Presentation opens ProvenDeck and lists a .psdeck folder", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("new-button").click();
  await expect(page.getByTestId("new-menu")).toContainText("ProvenDeck presentation");
  await expect(page.getByTestId("new-menu")).toContainText("Pitch Deck");
  await expect(page.getByTestId("new-menu")).toContainText("Project Update");
  const popupPromise = page.context().waitForEvent("page");
  await page.getByRole("button", { name: "ProvenDeck presentation" }).click();
  const deck = await popupPromise;
  expect(deck.url()).toMatch(/provendeck/);
  expect(new URL(deck.url()).searchParams.get("path")).toBe("/ProvenDeck/Untitled presentation.psdeck");
  expect(new URL(deck.url()).searchParams.get("fifolders")).toBe("1");
  await deck.close();
  await expect(page.getByTestId("entry").filter({ hasText: "ProvenDeck" })).toBeVisible();
});

test("opening a .pptx routes to ProvenDeck", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "Slides.pptx",
    mimeType: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    buffer: Buffer.from("PK"),
  });
  const file = page.getByTestId("entry").filter({ hasText: "Slides.pptx" });
  await expect(file).toBeVisible();
  const popupPromise = page.context().waitForEvent("page");
  await file.dblclick();
  const deck = await popupPromise;
  expect(deck.url()).toMatch(/provendeck/);
  expect(new URL(deck.url()).searchParams.get("name")).toBe("Slides.pptx");
  await deck.close();
});

test("Shared with me keeps a /provendeck/ #fp= link without writing plaintext localStorage", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("nav-shared").click();
  const link = "https://cal.scionbase.ai/provendeck/?name=Pitch.psdeck#fp=secret";
  await page.getByTestId("shared-input").fill(link);
  await page.getByTestId("shared-add").locator("button").click();
  const row = page.getByTestId("shared-row").filter({ hasText: "Pitch.psdeck" });
  await expect(row).toBeVisible();
  await expect(row.getByTestId("shared-kind")).toHaveText("Presentation");
  const dump = await page.evaluate(() => JSON.stringify(localStorage));
  expect(dump).not.toContain("fifolders:shared-with-me");
  expect(dump).not.toContain("#fp=secret");
});

test("desktop and phone layouts stay within the viewport with Presentation in New", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= 1280)).toBe(true);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByTestId("new-fab").click();
  await expect(page.getByTestId("new-menu")).toContainText("ProvenDeck presentation");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= 390)).toBe(true);
});
