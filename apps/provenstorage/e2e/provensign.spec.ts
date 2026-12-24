import { expect, test } from "@playwright/test";

const pdf = Buffer.from(`%PDF-1.4
1 0 obj
<< /Type /Catalog /Pages 2 0 R >>
endobj
2 0 obj
<< /Type /Pages /Kids [3 0 R] /Count 1 >>
endobj
3 0 obj
<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>
endobj
4 0 obj
<< /Length 36 >>
stream
BT /F1 24 Tf 72 720 Td (Lease) Tj ET
endstream
endobj
5 0 obj
<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>
endobj
xref
0 6
0000000000 65535 f 
0000000009 00000 n 
0000000058 00000 n 
0000000115 00000 n 
0000000241 00000 n 
0000000327 00000 n 
trailer
<< /Size 6 /Root 1 0 R >>
startxref
397
%%EOF
`);

test("PDF preview shows Annotate & sign and opens /provensign/ with the file", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "Lease.pdf",
    mimeType: "application/pdf",
    buffer: pdf,
  });
  const file = page.getByTestId("entry").filter({ hasText: "Lease.pdf" });
  await expect(file).toBeVisible();
  await file.dblclick();
  await expect(page.getByTestId("preview-pdf")).toBeVisible();
  await expect(page.getByTestId("annotate-sign")).toHaveText("Annotate & sign");
  const popupPromise = page.context().waitForEvent("page");
  await page.getByTestId("annotate-sign").click();
  const editor = await popupPromise;
  expect(editor.url()).toMatch(/provensign/);
  expect(new URL(editor.url()).searchParams.get("name")).toBe("Lease.pdf");
  expect(new URL(editor.url()).searchParams.get("path")).toBe("/Lease.pdf");
  expect(new URL(editor.url()).searchParams.get("fifolders")).toBe("1");
  await editor.waitForFunction(() => (window as unknown as { __pdf?: { ready?: boolean } }).__pdf?.ready === true);
  await expect(editor.locator("#status")).toContainText(/Opened|Saved|Live|Signed/);
  await expect.poll(async () => editor.evaluate(() => (window as unknown as { __pdf: { pageCount: () => number } }).__pdf.pageCount())).toBeGreaterThan(0);
  await editor.close();
});

test("saving a signed or annotated PDF writes a new version", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "Lease.pdf",
    mimeType: "application/pdf",
    buffer: pdf,
  });
  const file = page.getByTestId("entry").filter({ hasText: "Lease.pdf" });
  await expect(file).toBeVisible();
  await file.click({ button: "right" });
  await page.getByTestId("context-menu").getByRole("button", { name: "Manage versions" }).click();
  await expect(page.getByTestId("versions-dialog")).toBeVisible();
  await expect(page.getByTestId("version-row")).toHaveCount(1);
  await page.getByTestId("versions-dialog").getByRole("button", { name: "Close" }).click();

  await file.dblclick();
  await expect(page.getByTestId("annotate-sign")).toBeVisible();
  const popupPromise = page.context().waitForEvent("page");
  await page.getByTestId("annotate-sign").click();
  const editor = await popupPromise;
  await expect.poll(async () => editor.evaluate(() => (window as unknown as { __pdf?: { pageCount?: () => number } }).__pdf?.pageCount?.() ?? 0)).toBeGreaterThan(0);
  await page.getByRole("button", { name: "Close preview" }).click();
  await expect(page.getByTestId("preview")).toHaveCount(0);
  await editor.getByRole("button", { name: "Sticky Note" }).click();
  await editor.locator("canvas.page-canvas").first().click({ position: { x: 120, y: 160 } });

  await expect.poll(async () => {
    await file.click({ button: "right" });
    await page.getByTestId("context-menu").getByRole("button", { name: "Manage versions" }).click();
    const count = await page.getByTestId("version-row").count();
    await page.getByTestId("versions-dialog").getByRole("button", { name: "Close" }).click();
    return count;
  }, { timeout: 20_000 }).toBeGreaterThan(1);
  await editor.close();
});

test("Shared with me keeps a /provensign/ #fp= private PDF link", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("nav-shared").click();
  const link = "https://cal.scionbase.ai/provensign/?name=Lease.pdf#fp=secret";
  await page.getByTestId("shared-input").fill(link);
  await page.getByTestId("shared-add").locator("button").click();
  const row = page.getByTestId("shared-row").filter({ hasText: "Lease.pdf" });
  await expect(row).toBeVisible();
  await expect(row.getByTestId("shared-kind")).toHaveText("PDF");
  await expect(row.getByTestId("shared-open")).toHaveAttribute("href", /\/provensign\/.*#fp=/);
});

test("desktop and phone PDF preview layouts stay within the viewport", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");
  await expect(page.getByTestId("nav-drive")).toBeVisible();
  await page.getByTestId("file-input").setInputFiles({
    name: "Lease.pdf",
    mimeType: "application/pdf",
    buffer: pdf,
  });
  await page.getByTestId("entry").filter({ hasText: "Lease.pdf" }).dblclick();
  await expect(page.getByTestId("annotate-sign")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= 1280)).toBe(true);
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByTestId("entry").filter({ hasText: "Lease.pdf" }).dblclick();
  await expect(page.getByTestId("annotate-sign")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= 390)).toBe(true);
  await page.getByRole("button", { name: "Close preview" }).click();
  await page.getByTestId("entry").filter({ hasText: "Lease.pdf" }).dblclick();
  await expect(page.getByTestId("annotate-sign")).toBeVisible();
  const popupPromise = page.context().waitForEvent("page");
  await page.getByTestId("annotate-sign").click();
  const editor = await popupPromise;
  await editor.setViewportSize({ width: 390, height: 844 });
  await expect.poll(async () => editor.evaluate(() => (window as unknown as { __pdf?: { pageCount?: () => number } }).__pdf?.pageCount?.() ?? 0)).toBeGreaterThan(0);
  expect(await editor.evaluate(() => document.documentElement.scrollWidth <= 390)).toBe(true);
  await editor.setViewportSize({ width: 1280, height: 800 });
  expect(await editor.evaluate(() => document.documentElement.scrollWidth <= 1280)).toBe(true);
  await editor.close();
});
