import type { FelKind } from "./model.js";

/**
 * Empty snapshots the ProvenPen and ProvenGrid editors open.
 * `v` is the file schema. A document is one empty paragraph. A spreadsheet is one sheet with no cells.
 */

export const NEW_EXT: Record<FelKind, string> = { felarumi: ".pspen", felanumio: ".psgrid" };
export const KNOWN_EXT = [".pspen", ".psgrid", ".fipen", ".trepen", ".felarumi", ".figrid", ".tregrid", ".felanumio"];

export interface FelarumiDoc {
  v: 1;
  type: "doc";
  title: string;
  content: [{ type: "paragraph"; text: "" }];
}

export interface FelanumioSheet {
  v: 1;
  type: "sheet";
  title: string;
  sheets: [{ name: "Sheet1"; cells: Record<string, never> }];
}

export function blankFelarumi(title: string): FelarumiDoc {
  return { v: 1, type: "doc", title, content: [{ type: "paragraph", text: "" }] };
}

export function blankFelanumio(title: string): FelanumioSheet {
  return { v: 1, type: "sheet", title, sheets: [{ name: "Sheet1", cells: {} }] };
}

export function blankBytes(kind: FelKind, title: string): Uint8Array {
  const doc = kind === "felarumi" ? blankFelarumi(title) : blankFelanumio(title);
  return new TextEncoder().encode(JSON.stringify(doc));
}

export interface TemplateSpec {
  id: string;
  kind: FelKind;
  title: string;
  paragraphs?: string[];
  headers?: string[];
}

/** Starter files for the New menu. Blank ones match the empty editor snapshots. */
export const TEMPLATES: TemplateSpec[] = [
  { id: "meeting", kind: "felarumi", title: "Meeting notes", paragraphs: ["Agenda", "Notes", "Actions"] },
  { id: "proposal", kind: "felarumi", title: "Project proposal", paragraphs: ["Goal", "Plan", "Risks"] },
  { id: "pen-blank", kind: "felarumi", title: "Blank document", paragraphs: [""] },
  { id: "budget", kind: "felanumio", title: "Budget", headers: ["Item", "Amount", "Notes"] },
  { id: "tasks", kind: "felanumio", title: "Task tracker", headers: ["Task", "Owner", "Status"] },
  { id: "grid-blank", kind: "felanumio", title: "Blank spreadsheet", headers: [] },
];

export function templateById(id: string): TemplateSpec | undefined {
  return TEMPLATES.find((spec) => spec.id === id);
}

export function templateBytes(spec: TemplateSpec): Uint8Array {
  if (spec.kind === "felarumi") {
    const lines = spec.paragraphs?.length ? spec.paragraphs : [""];
    const doc = { v: 1, type: "doc", title: spec.title, content: lines.map((text) => ({ type: "paragraph", text })) };
    return new TextEncoder().encode(JSON.stringify(doc));
  }
  const cells: Record<string, string> = {};
  (spec.headers ?? []).forEach((header, index) => {
    cells[`${String.fromCharCode(65 + index)}1`] = header;
  });
  const sheet = { v: 1, type: "sheet", title: spec.title, sheets: [{ name: "Sheet1", cells }] };
  return new TextEncoder().encode(JSON.stringify(sheet));
}

/** The known editor extension on `name`, or "" if it has none. */
export function knownExt(name: string): string {
  const lower = name.toLowerCase();
  for (const ext of KNOWN_EXT) {
    if (lower.endsWith(ext)) return ext;
  }
  return "";
}

export function felFileName(raw: string, kind: FelKind, keepExt?: string): string {
  let trimmed = raw.trim();
  if (!trimmed || /[\\/]/.test(trimmed)) return "";
  const ext = knownExt(trimmed);
  if (ext) trimmed = trimmed.slice(0, -ext.length).trim();
  if (!trimmed) return "";
  return `${trimmed}${keepExt || NEW_EXT[kind]}`;
}

export function felTitle(fileName: string, _kind?: FelKind): string {
  const ext = knownExt(fileName);
  return ext ? fileName.slice(0, -ext.length) : fileName;
}
