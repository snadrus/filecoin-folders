/** Convert a saved ProvenGrid snapshot into the Book shape ProvenDeck live embeds read. */

export interface GridBook {
  sheets: { id: string; name: string; rows: number; cols: number; cells: Record<string, { v?: string }>; rowH: Record<string, never>; colW: Record<string, never>; freezeR: number; freezeC: number; merges: never[]; validations: never[]; rules: never[] }[];
  charts: never[];
}

function colIndex(letters: string): number {
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

function a1ToKey(ref: string): string | null {
  const hit = /^([A-Z]+)(\d+)$/.exec(ref.toUpperCase());
  if (!hit) return null;
  return `${Number(hit[2]) - 1},${colIndex(hit[1]!)}`;
}

function asBook(value: unknown): GridBook | null {
  if (!value || typeof value !== "object") return null;
  const rec = value as { book?: unknown; sheets?: unknown; type?: string };
  if (rec.book) return asBook(rec.book);
  if (!Array.isArray(rec.sheets) || !rec.sheets.length) return null;
  const sheets = rec.sheets.map((sheet, index) => {
    const row = sheet && typeof sheet === "object" ? (sheet as { id?: string; name?: string; cells?: Record<string, unknown>; rows?: number; cols?: number }) : {};
    const cells: Record<string, { v?: string }> = {};
    for (const [key, cell] of Object.entries(row.cells ?? {})) {
      const mapped = key.includes(",") ? key : a1ToKey(key);
      if (!mapped) continue;
      if (typeof cell === "string") cells[mapped] = { v: cell };
      else if (cell && typeof cell === "object" && "v" in cell) cells[mapped] = { v: String((cell as { v?: unknown }).v ?? "") };
    }
    return {
      id: row.id || `s${index + 1}`,
      name: row.name || `Sheet${index + 1}`,
      rows: row.rows ?? 1000,
      cols: row.cols ?? 26,
      cells,
      rowH: {},
      colW: {},
      freezeR: 0,
      freezeC: 0,
      merges: [],
      validations: [],
      rules: [],
    };
  });
  return { sheets, charts: [] };
}

/** Native `.psgrid` JSON, a p2p wrapper `{ book }`, or a live Book. */
export function bookFromGridBytes(bytes: Uint8Array): GridBook | null {
  try {
    return asBook(JSON.parse(new TextDecoder().decode(bytes)));
  } catch {
    return null;
  }
}

export function isGridFile(name: string): boolean {
  return /\.(psgrid|figrid|tregrid|felanumio)$/i.test(name);
}
