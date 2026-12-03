import { expect, test } from "@playwright/test";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

// t271u: a file, then a folder while the first commit is still landing. The upload window completes both at addPieces;
// the Transaction Log keeps the commits until they land; the second upload's transfer is not held behind the first landing.
test("second upload overlaps the first commit's landing; upload window completes at addPieces", async ({ page }) => {
  await page.goto("/?onboard=1&pay=ready&datasets=1");
  await page.getByTestId("connect-wallet").click();
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.waitForTimeout(2_000); // let onboarding finish attaching the real volume
  // Hold every registry commit until released, as a slow chain would.
  await page.evaluate(() => {
    type Reg = { commit: (i: { onSubmitted?: () => void }) => Promise<unknown> };
    type Vol = { configure(o: object): void; registry: Reg };
    const w = window as unknown as { __gates: (() => void)[]; __ffapp: { volume: Vol; replaceVolume(v: Vol, c: unknown): void } };
    w.__gates = [];
    const hold = (volume: Vol) => {
      volume.configure({ optimistic: true });
      const real = volume.registry.commit.bind(volume.registry);
      volume.registry.commit = async (input) => {
        input.onSubmitted?.();
        await new Promise<void>((resolve) => w.__gates.push(resolve));
        return real(input);
      };
    };
    hold(w.__ffapp.volume);
    // A first save may swap in the session's volume; hold its commits too.
    const app = w.__ffapp as unknown as Record<string, (...a: unknown[]) => void> & { volume: Vol };
    for (const name of ["replaceVolume", "upgrade"]) {
      const original = app[name]!.bind(app);
      app[name] = (...args: unknown[]) => {
        original(...args);
        if (app.volume) hold(app.volume);
      };
    }
  });
  const dir = mkdtempSync(path.join(tmpdir(), "ps-ovl-"));
  const file = path.join(dir, "first.txt");
  writeFileSync(file, "first");
  const folder = path.join(dir, "Second");
  mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(folder, "x.txt"), "x");

  await page.getByTestId("new-button").click();
  let chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "File upload" }).click();
  await (await chooser).setFiles(file);
  await expect(page.getByTestId("upload-title")).toHaveText("1 upload complete", { timeout: 15_000 });
  const gates = () => page.evaluate(() => (window as unknown as { __gates: unknown[] }).__gates.length);
  await expect.poll(gates).toBe(1); // first commit broadcast, not landed

  await page.getByTestId("new-button").click();
  chooser = page.waitForEvent("filechooser");
  await page.locator("[data-action=upload-folder]").click();
  await (await chooser).setFiles(folder);
  // Folder item completes while the first commit still has not landed.
  await expect(page.getByTestId("upload-title")).toHaveText("2 uploads complete", { timeout: 15_000 });
  await page.waitForTimeout(500);
  expect(await gates()).toBe(1); // second commit waits for the first to land

  await page.getByTestId("txlog-toggle").click();
  await expect(page.getByTestId("activity-item").filter({ hasText: /Save/ }).first()).toBeVisible();

  // Land them in order.
  for (let i = 0; i < 2; i++) {
    await expect.poll(() => page.evaluate(() => (window as unknown as { __gates: unknown[] }).__gates.length), { timeout: 15_000 }).toBeGreaterThan(0);
    await page.evaluate(() => (window as unknown as { __gates: (() => void)[] }).__gates.shift()!());
  }
  await expect(page.getByTestId("entry").filter({ hasText: "first.txt" })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId("entry").filter({ hasText: "Second" })).toBeVisible({ timeout: 15_000 });
});
