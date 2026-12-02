import { expect, test } from "@playwright/test";
import { LIVE, editorReady, focusDoc, newFromDrive, text, url } from "./helpers";

// Old Fi* links and files from before the rename must keep working.

test.describe("pre-rename links", () => {
  for (const [old, now] of [
    ["fipen/", "provenpen/"],
    ["figrid/", "provengrid/"],
    ["ficlub/", "provenclub/"],
    ["fideploy/", "provendeploy/"],
    ["felarumi/", "provenpen/"],
    ["felanumio/", "provengrid/"],
    ["trepen/", "provenpen/"],
    ["tregrid/", "provengrid/"],
    ["proofpen/", "provenpen/"],
    ["proofgrid/", "provengrid/"],
  ]) {
    test(`/${old} still opens: lands on /${now} and keeps the query and hash`, async ({ page }) => {
      await page.goto(url(`${old}?room=abc123#key=xyz`));
      await page.waitForURL(new RegExp(`/${now}\\?room=abc123#key=xyz$`));
      await expect(page.locator("body")).not.toContainText("404");
    });
  }

  test("an old /fipen/ share link opens the editor", async ({ page }) => {
    await page.goto(url("fipen/"));
    await page.waitForURL(/\/provenpen\/$/);
    await expect(page.locator("#blank")).toBeVisible();
  });
});

test.describe("pre-rename files", () => {
  test.skip(LIVE, "needs the mock-chain build");

  test("a new document is saved as .trepen under /TrePen, and an old .fipen file still reopens", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByTestId("nav-drive")).toBeVisible();
    const doc = await newFromDrive(page, "ProvenPen document");
    await editorReady(doc);
    await focusDoc(doc);
    await doc.keyboard.type("written once");
    await doc.keyboard.press("Control+s");
    await expect(doc.locator("#status")).toHaveText("Saved to Filecoin", { timeout: 20_000 });
    await doc.close();
    await page.bringToFront();
    const fresh = page.getByTestId("entry").filter({ hasText: ".trepen" }).first();
    await expect(fresh).toBeVisible();
    await expect(page.getByTestId("entry").filter({ hasText: ".fipen" })).toHaveCount(0);

    // Rename it to the pre-rename extension: this is what a file saved before the rename looks like.
    await fresh.click();
    await page.keyboard.press("F2");
    await page.getByTestId("dialog-input").fill("Old notes.fipen");
    await page.keyboard.press("Enter");
    const row = page.getByTestId("entry").filter({ hasText: "Old notes.fipen" }).first();
    await expect(row).toBeVisible({ timeout: 20_000 });
    const popup = page.context().waitForEvent("page");
    await row.dblclick();
    const again = await popup;
    await again.bringToFront();
    expect(new URL(again.url()).searchParams.get("path") ?? "").toMatch(/\.fipen$/);
    await editorReady(again);
    await expect.poll(() => text(again), { timeout: 20_000 }).toBe("written once");
  });
});
