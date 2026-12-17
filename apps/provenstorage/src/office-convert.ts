/**
 * Turn an uploaded Word, Excel, or CSV file into a ProvenPen or ProvenGrid snapshot.
 * Returns null when the name is not one of those types, or when the bytes cannot be read.
 */

export interface ConvertedOffice {
  name: string;
  bytes: Uint8Array<ArrayBuffer>;
  mime: string;
}

function ownedBytes(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const copy = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(copy).set(bytes);
  return new Uint8Array(copy);
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export async function convertOfficeFile(name: string, bytes: Uint8Array): Promise<ConvertedOffice | null> {
  const lower = name.toLowerCase();
  const title = name.replace(/\.[^.]+$/, "") || name;
  try {
    if (lower.endsWith(".csv")) return sheetFile(title, csvCells(decoder.decode(bytes)));
    if (lower.endsWith(".docx")) {
      const xml = await zipText(bytes, "word/document.xml");
      if (!xml) return null;
      return docFile(title, docxParagraphs(xml));
    }
    if (lower.endsWith(".xlsx")) {
      const files = await unzip(bytes);
      const sheet = textOf(files, "xl/worksheets/sheet1.xml");
      if (!sheet) return null;
      return sheetFile(title, xlsxCells(sheet, textOf(files, "xl/sharedStrings.xml")));
    }
  } catch {
    return null;
  }
  return null;
}

function docFile(title: string, paragraphs: string[]): ConvertedOffice {
  const lines = paragraphs.length ? paragraphs : [""];
  const doc = { v: 1, type: "doc", title, content: lines.map((text) => ({ type: "paragraph", text })) };
  return { name: `${title}.pspen`, bytes: ownedBytes(encoder.encode(JSON.stringify(doc))), mime: "application/json" };
}

function sheetFile(title: string, cells: Record<string, string>): ConvertedOffice {
  const sheet = { v: 1, type: "sheet", title, sheets: [{ name: "Sheet1", cells }] };
  return { name: `${title}.psgrid`, bytes: ownedBytes(encoder.encode(JSON.stringify(sheet))), mime: "application/json" };
}

function csvCells(text: string): Record<string, string> {
  const cells: Record<string, string> = {};
  parseCsv(text).forEach((row, r) => {
    row.forEach((value, c) => {
      if (c > 25 || !value) return;
      cells[`${String.fromCharCode(65 + c)}${r + 1}`] = value;
    });
  });
  return cells;
}

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const src = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += ch;
      continue;
    }
    if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(cell);
      if (row.some((value) => value !== "")) rows.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((value) => value !== "")) rows.push(row);
  return rows;
}

function docxParagraphs(xml: string): string[] {
  return xml
    .split(/<\/w:p>/)
    .map((part) => [...part.matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g)].map((match) => decodeXml(match[1] ?? "")).join(""))
    .map((line) => line.trim())
    .filter(Boolean);
}

function xlsxCells(sheet: string, shared: string): Record<string, string> {
  const strings = shared
    ? [...shared.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map((match) =>
        [...match[1]!.matchAll(/<t[^>]*>([^<]*)<\/t>/g)].map((text) => decodeXml(text[1] ?? "")).join(""),
      )
    : [];
  const cells: Record<string, string> = {};
  for (const match of sheet.matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/g)) {
    const ref = /\br="([A-Z]+[0-9]+)"/.exec(match[1] ?? "")?.[1];
    if (!ref) continue;
    const kind = /\bt="([^"]+)"/.exec(match[1] ?? "")?.[1] ?? "";
    const value = /<v>([^<]*)<\/v>/.exec(match[2] ?? "")?.[1] ?? "";
    const inline = [...(match[2] ?? "").matchAll(/<t[^>]*>([^<]*)<\/t>/g)].map((text) => decodeXml(text[1] ?? "")).join("");
    const shown = kind === "s" ? (strings[Number(value)] ?? "") : kind === "inlineStr" ? inline : decodeXml(value);
    if (shown) cells[ref] = shown;
  }
  return cells;
}

function decodeXml(value: string): string {
  return value
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

async function zipText(bytes: Uint8Array, path: string): Promise<string> {
  const files = await unzip(bytes);
  return textOf(files, path);
}

function textOf(files: Map<string, Uint8Array>, path: string): string {
  const bytes = files.get(path);
  return bytes ? decoder.decode(bytes) : "";
}

async function unzip(bytes: Uint8Array): Promise<Map<string, Uint8Array>> {
  const out = new Map<string, Uint8Array>();
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 0;
  while (offset + 30 <= bytes.length && view.getUint32(offset, true) === 0x04034b50) {
    const flags = view.getUint16(offset + 6, true);
    const method = view.getUint16(offset + 8, true);
    let compSize = view.getUint32(offset + 18, true);
    const nameLen = view.getUint16(offset + 26, true);
    const extraLen = view.getUint16(offset + 28, true);
    const nameStart = offset + 30;
    const name = decoder.decode(bytes.subarray(nameStart, nameStart + nameLen));
    const dataStart = nameStart + nameLen + extraLen;
    if (flags & 0x8) break;
    const compressed = bytes.subarray(dataStart, dataStart + compSize);
    const data = method === 0 ? compressed : method === 8 ? await inflateRaw(compressed) : null;
    if (data && name && !name.endsWith("/")) out.set(name, data);
    offset = dataStart + compSize;
  }
  return out;
}

async function inflateRaw(bytes: Uint8Array): Promise<Uint8Array<ArrayBuffer>> {
  const stream = new Blob([ownedBytes(bytes)]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
