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

export function mountTable(host: HTMLElement, bytes: Uint8Array, delimiter: string): () => void {
  const cut = bytes.byteLength > MAX_BYTES;
  const rows = parseDelimited(new TextDecoder().decode(cut ? bytes.subarray(0, MAX_BYTES) : bytes), delimiter);
  host.replaceChildren();
  const scroll = document.createElement("div");
  scroll.className = "table-scroll";
  scroll.dataset.testid = "preview-table";
  const table = document.createElement("table");
  rows.forEach((cells, index) => {
    const tr = document.createElement("tr");
    for (const value of cells) {
      const td = document.createElement(index === 0 ? "th" : "td");
      td.textContent = value;
      tr.append(td);
    }
    table.append(tr);
  });
  scroll.append(table);
  host.append(scroll);
  if (cut || rows.length >= MAX_ROWS) {
    const note = document.createElement("p");
    note.className = "preview-note";
    note.textContent = `Showing the first ${rows.length} rows. Download for the whole file.`;
    host.append(note);
  }
  return () => host.replaceChildren();
}
