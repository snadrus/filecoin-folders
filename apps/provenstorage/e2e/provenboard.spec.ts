import { expect, test } from "@playwright/test";

const blankBoard = Buffer.from(JSON.stringify({
  v: 1,
  type: "board",
  title: "Sprint",
  objects: [],
  camera: { x: 0, y: 0, zoom: 1 },
}));

test("New > ProvenBoard whiteboard opens /provenboard/ and lists a .psboard in /ProvenBoard", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("new-button").click();
  await expect(page.getByTestId("new-menu")).toContainText("ProvenBoard whiteboard");
  const popupPromise = page.context().waitForEvent("page");
  await page.getByRole("button", { name: "ProvenBoard whiteboard" }).click();
  const board = await popupPromise;
  expect(board.url()).toMatch(/provenboard/);
  expect(new URL(board.url()).searchParams.get("path")).toBe("/ProvenBoard/Untitled board.psboard");
  expect(new URL(board.url()).searchParams.get("fifolders")).toBe("1");
  await board.waitForFunction(() => (window as unknown as { __board?: { ready?: boolean } }).__board?.ready === true);
  await expect(page.getByTestId("entry").filter({ hasText: "ProvenBoard" })).toBeVisible();
  await page.getByTestId("entry").filter({ hasText: "ProvenBoard" }).dblclick();
  await expect(page.getByTestId("entry").filter({ hasText: "Untitled board.psboard" })).toBeVisible({ timeout: 20_000 });
  await board.close();
});

test("opening a .psboard routes to /provenboard/", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "Sprint.psboard",
    mimeType: "application/vnd.felaboard+json",
    buffer: blankBoard,
  });
  const file = page.getByTestId("entry").filter({ hasText: "Sprint.psboard" });
  await expect(file).toBeVisible();
  const popupPromise = page.context().waitForEvent("page");
  await file.dblclick();
  const board = await popupPromise;
  expect(board.url()).toMatch(/provenboard/);
  expect(new URL(board.url()).searchParams.get("name")).toBe("Sprint.psboard");
  await board.close();
});

test("saving a whiteboard writes a new version of the .psboard", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "Sprint.psboard",
    mimeType: "application/vnd.felaboard+json",
    buffer: blankBoard,
  });
  const file = page.getByTestId("entry").filter({ hasText: "Sprint.psboard" });
  await expect(file).toBeVisible();
  await file.click({ button: "right" });
  await page.getByTestId("context-menu").getByRole("button", { name: "Manage versions" }).click();
  await expect(page.getByTestId("versions-dialog")).toBeVisible();
  await expect(page.getByTestId("version-row")).toHaveCount(1);
  await page.getByTestId("versions-dialog").getByRole("button", { name: "Close" }).click();

  const popupPromise = page.context().waitForEvent("page");
  await file.dblclick();
  const board = await popupPromise;
  await board.waitForFunction(() => (window as unknown as { __board?: { ready?: boolean } }).__board?.ready === true);
  await expect(board.locator("#title")).toHaveValue("Sprint");
  await board.locator("[data-tool=sticky]").click();
  await board.locator("#viewport").click({ position: { x: 180, y: 160 } });

  await expect.poll(async () => {
    await file.click({ button: "right" });
    await page.getByTestId("context-menu").getByRole("button", { name: "Manage versions" }).click();
    const count = await page.getByTestId("version-row").count();
    await page.getByTestId("versions-dialog").getByRole("button", { name: "Close" }).click();
    return count;
  }, { timeout: 25_000 }).toBeGreaterThan(1);
  await board.close();
});

test("Shared with me shows Whiteboard and keeps a /provenboard/ #fp= private link", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("nav-shared").click();
  const link = "https://cal.scionbase.ai/provenboard/?name=Sprint.psboard#fp=secret";
  await page.getByTestId("shared-input").fill(link);
  await page.getByTestId("shared-add").locator("button").click();
  const row = page.getByTestId("shared-row").filter({ hasText: "Sprint.psboard" });
  await expect(row).toBeVisible();
  await expect(row.getByTestId("shared-kind")).toHaveText("Whiteboard");
  await expect(row.getByTestId("shared-open")).toHaveAttribute("href", /\/provenboard\/.*#fp=/);
});

test("desktop and phone layouts stay within the viewport with ProvenBoard in New", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= 1280)).toBe(true);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByTestId("new-fab").click();
  await expect(page.getByTestId("new-menu")).toContainText("ProvenBoard whiteboard");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= 390)).toBe(true);

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  const popupPromise = page.context().waitForEvent("page");
  await page.getByTestId("new-button").click();
  await page.getByRole("button", { name: "ProvenBoard whiteboard" }).click();
  const board = await popupPromise;
  await board.waitForFunction(() => (window as unknown as { __board?: { ready?: boolean } }).__board?.ready === true);
  await board.setViewportSize({ width: 1280, height: 800 });
  expect(await board.evaluate(() => document.documentElement.scrollWidth <= 1280)).toBe(true);
  await board.setViewportSize({ width: 390, height: 844 });
  expect(await board.evaluate(() => document.documentElement.scrollWidth <= 390)).toBe(true);
  await board.close();
});
