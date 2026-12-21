import { describe, expect, it } from "vitest";
import { convertOfficeFile } from "../src/office-convert.js";
import { zipStore } from "../src/zip-store.js";

describe("office conversion", () => {
  it("turns a csv into a ProvenGrid sheet", async () => {
    const csv = new TextEncoder().encode('Item,Amount\n"Pens, blue",2');
    const file = await convertOfficeFile("Budget.csv", csv);
    const parsed = JSON.parse(new TextDecoder().decode(file!.bytes)) as { sheets: { cells: Record<string, string> }[] };
    expect(file!.name).toBe("Budget.psgrid");
    expect(parsed.sheets[0]?.cells.A1).toBe("Item");
    expect(parsed.sheets[0]?.cells.A2).toBe("Pens, blue");
    expect(parsed.sheets[0]?.cells.B2).toBe("2");
  });

  it("turns a docx into ProvenPen paragraphs", async () => {
    const xml = `<?xml version="1.0"?><w:document><w:p><w:r><w:t>Agenda</w:t></w:r></w:p><w:p><w:r><w:t>Notes &amp; actions</w:t></w:r></w:p></w:document>`;
    const zip = zipStore([{ name: "word/document.xml", bytes: new TextEncoder().encode(xml) }]);
    const file = await convertOfficeFile("Meeting.docx", zip);
    const parsed = JSON.parse(new TextDecoder().decode(file!.bytes)) as { content: { text: string }[] };
    expect(file!.name).toBe("Meeting.pspen");
    expect(parsed.content.map((part) => part.text)).toEqual(["Agenda", "Notes & actions"]);
  });

  it("turns an xlsx shared string into a cell", async () => {
    const strings = `<?xml version="1.0"?><sst><si><t>Task</t></si></sst>`;
    const sheet = `<?xml version="1.0"?><worksheet><sheetData><c r="A1" t="s"><v>0</v></c><c r="B1"><v>3</v></c></sheetData></worksheet>`;
    const zip = zipStore([
      { name: "xl/sharedStrings.xml", bytes: new TextEncoder().encode(strings) },
      { name: "xl/worksheets/sheet1.xml", bytes: new TextEncoder().encode(sheet) },
    ]);
    const file = await convertOfficeFile("Tasks.xlsx", zip);
    const parsed = JSON.parse(new TextDecoder().decode(file!.bytes)) as { sheets: { cells: Record<string, string> }[] };
    expect(parsed.sheets[0]?.cells.A1).toBe("Task");
    expect(parsed.sheets[0]?.cells.B1).toBe("3");
  });

  it("leaves a plain text file alone", async () => {
    expect(await convertOfficeFile("notes.txt", new TextEncoder().encode("hello"))).toBeNull();
  });
});
