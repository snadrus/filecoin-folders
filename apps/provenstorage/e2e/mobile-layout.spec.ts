import { devices, expect, test } from "@playwright/test";

const SHOTS = process.env.SHOTS_DIR ?? "";
const TAG = process.env.SHOTS_TAG ?? "after";
const shot = async (page: import("@playwright/test").Page, name: string) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${TAG}-${name}.png` });
};
const { defaultBrowserType: _ignored, ...pixel } = devices["Pixel 7"];
test.use({ ...pixel, viewport: { width: 360, height: 780 } });

test("Android: full-width rows, folder-icon top bar, stable identity sheet", async ({ page }) => {
  await page.goto("/?onboard=1&pay=ready&datasets=1");
  await page.getByTestId("connect-wallet").click();
  await expect(page.getByTestId("menu-button")).toBeVisible();
  // a folder so the list has rows
  await page.getByTestId("new-fab").tap();
  await page.locator("[data-action=new-folder]").first().tap();
  await page.getByTestId("dialog-input").fill("funny");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("entry").first()).toBeVisible({ timeout: 20_000 });
  await shot(page, "1-list");

  // 1. rows span the container, ⋮ at the right edge
  const list = await page.getByTestId("entry").first().boundingBox();
  const more = await page.locator(".entry .row-more").first().boundingBox();
  const vw = page.viewportSize()!.width;
  expect(list!.x + list!.width).toBeGreaterThan(vw - 16);
  expect(more!.x + more!.width).toBeGreaterThan(vw - 16);

  // 2. top bar order: menu, search, account; no separate search row
  const m = (await page.getByTestId("menu-button").boundingBox())!;
  const s = (await page.getByTestId("search-box").boundingBox())!;
  const a = (await page.getByTestId("account").boundingBox())!;
  expect(m.x).toBeLessThan(s.x);
  expect(s.x).toBeLessThan(a.x);
  expect(Math.abs(m.y - s.y)).toBeLessThan(12);
  expect(Math.abs(a.y - s.y)).toBeLessThan(24);
  expect(s.width).toBeLessThan(60);
  expect(a.x + a.width).toBeGreaterThan(vw - 16);
  await expect(page.locator(".menu-folder")).toHaveText("folder");

  // search expands on tap
  await page.getByTestId("search-box").tap();
  await expect(page.getByTestId("search")).toBeFocused();
  const sb = (await page.getByTestId("search-box").boundingBox())!;
  expect(sb.width).toBeGreaterThan(vw - 32);
  await page.getByTestId("search").fill("fun");
  await shot(page, "2-search-open");
  await page.getByTestId("search").fill("");
  await page.locator(".browser").first().tap({ position: { x: 5, y: 300 } }).catch(() => {});
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

  // menu from folder icon
  await page.getByTestId("menu-button").tap();
  await expect(page.locator(".shell")).toHaveAttribute("data-drawer", "open");
  await page.waitForTimeout(400);
  await shot(page, "3-menu");
  await page.locator(".drawer-scrim").tap({ position: { x: 340, y: 400 } });

  // 3. identity menu: stable under re-renders for 3s+
  await page.getByTestId("account").tap();
  const menu = page.getByTestId("account-menu");
  await expect(menu).toBeVisible();
  await page.waitForTimeout(500);
  const rects: string[] = [];
  const anims: number[] = [];
  for (let i = 0; i < 14; i++) {
    await page.evaluate(() => (window as unknown as { __ffapp: { render(): void } }).__ffapp.render());
    const r = await menu.evaluate((el) => {
      const b = el.getBoundingClientRect();
      return { s: `${Math.round(b.top * 10)}/${Math.round(b.height * 10)}`, n: el.getAnimations().length };
    });
    rects.push(r.s);
    anims.push(r.n);
    await page.waitForTimeout(250);
  }
  await shot(page, "4-identity");
  expect(new Set(rects).size).toBe(1);
  expect(Math.max(...anims)).toBe(0);
  await page.keyboard.press("Escape");

  // Tx Log
  await page.getByTestId("menu-button").tap();
  await page.getByTestId("txlog-toggle").tap();
  await expect(page.getByTestId("txlog")).toBeVisible();
  await shot(page, "5-txlog");
});
