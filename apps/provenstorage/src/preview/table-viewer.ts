/** CSV/TSV as a table. Cells are set with textContent only; reads at most 1 MB and 500 rows. */
const MAX_BYTES = 1024 * 1024;
const MAX_ROWS = 500;

export function parseDelimited(text: string, delimiter: string, maxRows = MAX_ROWS): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length && rows.length < maxRows; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += c;
    } else if (c === '"' && cell === "") quoted = true;
    else if (c === delimiter) {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  if (rows.length < maxRows && (cell !== "" || row.length)) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

/** Sort data rows by one column. Numbers sort numerically when every value is numeric. */
export function columnSort(rows: readonly string[][], col: number, dir: 1 | -1): string[][] {
  const values = rows.map((row) => (row[col] ?? "").trim());
  const numeric = values.every((value) => value === "" || Number.isFinite(Number(value)));
  return [...rows].sort((a, b) => {
    const av = (a[col] ?? "").trim();
    const bv = (b[col] ?? "").trim();
    if (numeric) {
      const an = av === "" ? Number.NEGATIVE_INFINITY : Number(av);
      const bn = bv === "" ? Number.NEGATIVE_INFINITY : Number(bv);
      return (an - bn) * dir;
    }
    return av.localeCompare(bv, undefined, { numeric: true, sensitivity: "base" }) * dir;
  });
}

export function mountTable(host: HTMLElement, bytes: Uint8Array, delimiter: string): () => void {
  const cut = bytes.byteLength > MAX_BYTES;
  const rows = parseDelimited(new TextDecoder().decode(cut ? bytes.subarray(0, MAX_BYTES) : bytes), delimiter);
  const header = rows[0] ?? [];
  let body = rows.slice(1);
  let sortCol = -1;
  let sortDir: 1 | -1 = 1;
  host.replaceChildren();
  const scroll = document.createElement("div");
  scroll.className = "table-scroll";
  scroll.dataset.testid = "preview-table";
  const table = document.createElement("table");
  const paint = () => {
    table.replaceChildren();
    if (header.length) {
      const head = document.createElement("tr");
      header.forEach((value, col) => {
        const th = document.createElement("th");
        if (col === sortCol) th.setAttribute("aria-sort", sortDir === 1 ? "ascending" : "descending");
        const button = document.createElement("button");
        button.type = "button";
        button.dataset.testid = "csv-sort";
        button.dataset.col = String(col);
        button.textContent = value;
        button.addEventListener("click", () => {
          sortDir = sortCol === col ? (sortDir === 1 ? -1 : 1) : 1;
          sortCol = col;
          body = columnSort(rows.slice(1), col, sortDir);
          paint();
        });
        th.append(button);
        head.append(th);
      });
      table.append(head);
    }
    for (const cells of body) {
      const tr = document.createElement("tr");
      for (const value of cells) {
        const td = document.createElement("td");
        td.textContent = value;
        tr.append(td);
      }
      table.append(tr);
    }
  };
  paint();
  scroll.append(table);
  host.append(scroll);
  const dataRows = Math.max(0, rows.length - (header.length ? 1 : 0));
  const columns = Math.max(header.length, ...rows.map((row) => row.length), 0);
  const summary = document.createElement("p");
  summary.className = "preview-note";
  summary.dataset.testid = "table-size";
  summary.textContent = `${dataRows === 1 ? "1 row" : `${dataRows} rows`} · ${columns === 1 ? "1 column" : `${columns} columns`}`;
  host.append(summary);
  if (cut || rows.length >= MAX_ROWS) {
    const note = document.createElement("p");
    note.className = "preview-note";
    note.textContent = `Showing the first ${rows.length} rows. Download for the whole file.`;
    host.append(note);
  }
  return () => host.replaceChildren();
}
