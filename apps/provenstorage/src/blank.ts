import type { FelKind } from "./model.js";

/**
 * Empty snapshots the ProvenPen and ProvenGrid editors open.
 * `v` is the file schema. A document is one empty paragraph. A spreadsheet is one sheet with no cells.
 */

export const NEW_EXT: Record<FelKind, string> = { felarumi: ".pspen", felanumio: ".psgrid", feladeck: ".psdeck", felaboard: ".psboard" };
export const KNOWN_EXT = [".pspen", ".psgrid", ".psdeck", ".psboard", ".fipen", ".trepen", ".felarumi", ".figrid", ".tregrid", ".felanumio"];
export const DECK_MIME = "application/vnd.feladeck+json";
export const BOARD_EXT = ".psboard";
export const BOARD_MIME = "application/vnd.felaboard+json";
export const PROVENDECK_DIR = "/ProvenDeck";
export const PROVENBOARD_DIR = "/ProvenBoard";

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
  const doc = kind === "felarumi" ? blankFelarumi(title) : kind === "felanumio" ? blankFelanumio(title) : kind === "felaboard" ? blankBoard(title) : blankDeck(title);
  return new TextEncoder().encode(JSON.stringify(doc));
}

/** Native `.psboard` snapshot ProvenBoard opens. */
export function blankBoard(title: string) {
  return {
    v: 1 as const,
    type: "board" as const,
    title,
    objects: [] as unknown[],
    camera: { x: 0, y: 0, zoom: 1 },
  };
}

function emptyText(plain = ""): { text: string; runs: { n: number; s: { h: "normal"; align: "left" } }[] } {
  const text = plain.endsWith("\n") ? plain : `${plain}\n`;
  return { text, runs: [{ n: text.length, s: { h: "normal", align: "left" } }] };
}

function textObj(id: string, placeholder: string, box: { x: number; y: number; w: number; h: number }, z: number, size: number, plain = "") {
  return { type: "text", id, placeholder, ...box, z, text: emptyText(plain), size, font: "Roboto", color: "#202124" };
}

function slide(id: string, layout: string, objects: unknown[]) {
  return { id, layout, objects, notes: emptyText() };
}

/** Native `.psdeck` snapshot ProvenDeck opens. */
export function blankDeck(title: string) {
  return {
    v: 1 as const,
    type: "deck" as const,
    title,
    size: { w: 1280, h: 720 },
    theme: { name: "plain", bg: "#ffffff", color: "#202124", accent: "#c5221f", font: "Roboto" },
    slides: [
      slide("slide-title", "title-body", [
        textObj("title", "title", { x: 64, y: 40, w: 1152, h: 88 }, 1, 36),
        textObj("body", "body", { x: 64, y: 148, w: 1152, h: 500 }, 2, 22),
      ]),
    ],
  };
}

export function pitchDeck() {
  const deck = blankDeck("Pitch Deck");
  deck.slides = [
    slide("slide-title", "title", [
      textObj("title", "title", { x: 80, y: 220, w: 1120, h: 120 }, 1, 48, "Company name"),
      textObj("subtitle", "subtitle", { x: 80, y: 360, w: 1120, h: 72 }, 2, 24, "One-line pitch"),
    ]),
    slide("slide-problem", "title-body", [
      textObj("problem-title", "title", { x: 64, y: 40, w: 1152, h: 88 }, 1, 36, "Problem"),
      textObj("problem-body", "body", { x: 64, y: 148, w: 1152, h: 500 }, 2, 22, "What is broken today"),
    ]),
    slide("slide-solution", "title-body", [
      textObj("solution-title", "title", { x: 64, y: 40, w: 1152, h: 88 }, 1, 36, "Solution"),
      textObj("solution-body", "body", { x: 64, y: 148, w: 1152, h: 500 }, 2, 22, "How this product fixes it"),
    ]),
  ];
  return deck;
}

export function projectUpdateDeck() {
  const deck = blankDeck("Project Update");
  deck.slides = [
    slide("slide-title", "title", [
      textObj("title", "title", { x: 80, y: 220, w: 1120, h: 120 }, 1, 48, "Project Update"),
      textObj("subtitle", "subtitle", { x: 80, y: 360, w: 1120, h: 72 }, 2, 24, "Status, risks, next steps"),
    ]),
    slide("slide-status", "title-body", [
      textObj("status-title", "title", { x: 64, y: 40, w: 1152, h: 88 }, 1, 36, "Status"),
      textObj("status-body", "body", { x: 64, y: 148, w: 1152, h: 500 }, 2, 22, "What shipped"),
    ]),
  ];
  return deck;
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
  { id: "deck-blank", kind: "feladeck", title: "Blank", paragraphs: [] },
  { id: "deck-pitch", kind: "feladeck", title: "Pitch Deck", paragraphs: [] },
  { id: "deck-update", kind: "feladeck", title: "Project Update", paragraphs: [] },
];

export function templateById(id: string): TemplateSpec | undefined {
  return TEMPLATES.find((spec) => spec.id === id);
}

export function templateBytes(spec: TemplateSpec): Uint8Array {
  if (spec.kind === "feladeck") {
    const deck = spec.id === "deck-pitch" ? pitchDeck() : spec.id === "deck-update" ? projectUpdateDeck() : blankDeck(spec.title === "Blank" ? "Untitled presentation" : spec.title);
    return new TextEncoder().encode(JSON.stringify(deck));
  }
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
