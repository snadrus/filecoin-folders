import { expect, test, type Page } from "@playwright/test";

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const STL = Buffer.from("solid t\n" + [[[0, 0, 0], [10, 0, 0], [0, 10, 0]], [[0, 0, 0], [0, 0, 10], [10, 0, 0]], [[0, 0, 0], [0, 10, 0], [0, 0, 10]], [[10, 0, 0], [0, 0, 10], [0, 10, 0]]].map((t) => `facet normal 0 0 0\nouter loop\n${t.map((v) => `vertex ${v.join(" ")}\n`).join("")}endloop\nendfacet\n`).join("") + "endsolid t\n");
const OBJ = Buffer.from("v 0 0 0\nv 1 0 0\nv 0 1 0\nv 0 0 1\nf 1 2 3\nf 1 3 4\nf 1 4 2\nf 2 4 3\n");
const HTML = '<h1>Hi</h1><script>window.__htmlxss=1</script><img src=x onerror="window.__htmlxss=1">';
const files = [
  { name: "pic.png", mimeType: "image/png", buffer: PNG },
  { name: "vector.svg", mimeType: "image/svg+xml", buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="window.__svgxss=1"><script>window.__svgxss=1</script></svg>') },
  { name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("hello <b>text</b>") },
  { name: "table.csv", mimeType: "text/csv", buffer: Buffer.from("a,b\n1,<i>2</i>\n") },
  { name: "page.html", mimeType: "text/html", buffer: Buffer.from(HTML) },
  { name: "part.stl", mimeType: "", buffer: STL },
  { name: "part.obj", mimeType: "", buffer: OBJ },
];

async function open(page: Page, name: string) {
  await page.getByTestId("entry").filter({ hasText: name }).first().dblclick();
  await expect(page.getByTestId("preview")).toBeVisible();
}
const close = (page: Page) => page.locator("[data-action=close-preview]").click();

test("previews: native types, escaped text, sandboxed html, lazy 3D, downloads", async ({ page }) => {
  const chunks: string[] = [];
  page.on("request", (r) => /\.js(\?|$)/.test(r.url()) && chunks.push(r.url().split("/").pop()!));
  await page.goto("/");
  await expect(page.getByTestId("browser")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles(files);
  for (const f of files) await expect(page.getByTestId("entry").filter({ hasText: f.name })).toBeVisible({ timeout: 20_000 });
  const heavy = () => chunks.filter((c) => /three|STLLoader|OBJLoader|OrbitControls|model-viewer/i.test(c));
  expect(heavy()).toEqual([]);

  await open(page, "pic.png");
  await expect(page.getByTestId("preview-image")).toHaveJSProperty("complete", true);
  expect(await page.getByTestId("preview-image").getAttribute("src")).toMatch(/^blob:/);
  await close(page);

  await open(page, "vector.svg");
  await expect(page.locator(".preview-body img")).toHaveCount(1);
  await expect(page.locator(".preview-body script")).toHaveCount(0);
  await close(page);

  await open(page, "notes.txt");
  await expect(page.getByTestId("preview-text")).toHaveText("hello <b>text</b>");
  await expect(page.locator(".preview-body b")).toHaveCount(0);
  await close(page);

  await open(page, "table.csv");
  await expect(page.locator("[data-testid=preview-table] td")).toHaveCount(2);
  await expect(page.locator("[data-testid=preview-table] i")).toHaveCount(0);
  await close(page);

  await open(page, "page.html");
  await expect(page.getByTestId("preview-text")).toContainText("<script>");
  await page.getByTestId("preview-html-render").click();
  const frame = page.getByTestId("preview-html-frame");
  await expect(frame).toHaveAttribute("sandbox", "");
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => (window as unknown as { __htmlxss?: number }).__htmlxss)).toBeUndefined();
  await close(page);
  expect(await page.evaluate(() => (window as unknown as { __svgxss?: number }).__svgxss)).toBeUndefined();

  for (const [name, tri] of [["part.stl", 4], ["part.obj", 4]] as const) {
    await open(page, name);
    await expect(page.getByTestId("model-canvas")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("model-info")).toContainText(`${tri} triangles`);
    // Survives a drive re-render (e.g. a toast) without losing the canvas.
    await page.evaluate(() => window.dispatchEvent(new Event("resize")));
    await expect(page.getByTestId("model-canvas")).toHaveCount(1);
    if (name === "part.stl" && process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
    await close(page);
    await expect(page.getByTestId("model-canvas")).toHaveCount(0);
  }
  expect(heavy().length).toBeGreaterThan(0);

  // Download keeps the exact name and bytes.
  for (const f of [files[0]!, files[5]!]) {
    await page.getByTestId("entry").filter({ hasText: f.name }).first().click({ button: "right" });
    const [dl] = await Promise.all([page.waitForEvent("download"), page.getByTestId("context-menu").getByRole("button", { name: /^Download$/ }).click()]);
    expect(dl.suggestedFilename()).toBe(f.name);
    const path = await dl.path();
    expect((await import("node:fs")).readFileSync(path!).equals(f.buffer)).toBe(true);
  }
});
