function esc(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

function extOf(name: string): string {
  const base = name.split("/").pop() ?? name;
  const dot = base.lastIndexOf(".");
  return dot < 0 ? "" : base.slice(dot + 1).toLowerCase();
}

export function isMarkdownName(name: string): boolean {
  const ext = extOf(name);
  return ext === "md" || ext === "markdown";
}

export function isJsonName(name: string): boolean {
  return extOf(name) === "json";
}

const CODE_EXT = new Set(
  "js mjs cjs ts tsx jsx css scss py rb go rs java kt swift cs php sh bash sql c h cc cpp hpp lua yml yaml toml".split(" "),
);
const HASH_COMMENT = new Set(["py", "rb", "sh", "bash", "yml", "yaml", "toml"]);

export function isCodeName(name: string): boolean {
  return CODE_EXT.has(extOf(name));
}

const KEYWORDS = new Set("function const let return if else for while class import from export def async await true false null undefined".split(" "));

/** Keywords, strings, and comments. Each piece of source is escaped before it is wrapped. */
export function highlightCode(source: string, name: string): string {
  const hash = HASH_COMMENT.has(extOf(name));
  const re = hash
    ? /\/\/.*$|#.*$|\/\*[\s\S]*?\*\/|`(?:\\.|[^`])*`|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\b[A-Za-z_][A-Za-z0-9_]*\b/gm
    : /\/\/.*$|\/\*[\s\S]*?\*\/|`(?:\\.|[^`])*`|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\b[A-Za-z_][A-Za-z0-9_]*\b/gm;
  let out = "";
  let index = 0;
  for (const match of source.matchAll(re)) {
    const at = match.index ?? 0;
    out += esc(source.slice(index, at));
    const token = match[0];
    const kind = token.startsWith("//") || token.startsWith("/*") || (hash && token.startsWith("#"))
      ? "tok-lit"
      : token.startsWith('"') || token.startsWith("'") || token.startsWith("`")
        ? "tok-lit"
        : KEYWORDS.has(token)
          ? "tok-kw"
          : "";
    out += kind ? `<span class="${kind}">${esc(token)}</span>` : esc(token);
    index = at + token.length;
  }
  return out + esc(source.slice(index));
}

/** One highlighted line per source line, with a line number that is not part of the code. */
export function numberedCode(source: string, name: string): string {
  const lines = source.replace(/\r\n/g, "\n").split("\n");
  return lines
    .map((line, index) => `<span class="code-line"><span class="code-no" data-testid="code-no">${index + 1}</span>${highlightCode(line, name) || " "}</span>`)
    .join("");
}

/** Indent JSON when it parses. Invalid JSON stays as it was written. */
export function prettyJson(source: string): string {
  try {
    return JSON.stringify(JSON.parse(source), null, 2);
  } catch {
    return source;
  }
}

function safeUrl(url: string): string | null {
  const trimmed = url.trim();
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return null;
}

function inline(text: string): string {
  const re = /`([^`]+)`|\*\*([^*]+)\*\*|\[([^\]]+)\]\(([^)\s]+)\)/g;
  let out = "";
  let index = 0;
  for (const match of text.matchAll(re)) {
    const at = match.index ?? 0;
    out += esc(text.slice(index, at));
    if (match[1] !== undefined) out += `<code>${esc(match[1])}</code>`;
    else if (match[2] !== undefined) out += `<strong>${esc(match[2])}</strong>`;
    else {
      const href = safeUrl(match[4] ?? "");
      out += href
        ? `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${esc(match[3] ?? "")}</a>`
        : esc(match[0]);
    }
    index = at + match[0].length;
  }
  return out + esc(text.slice(index));
}

function splitCells(line: string): string[] {
  return line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((cell) => cell.trim());
}

function isSeparator(line: string): boolean {
  const cells = splitCells(line);
  return cells.length > 1 && cells.every((cell) => /^:?-{3,}:?$/.test(cell));
}

function isTableLine(line: string): boolean {
  const trimmed = line.trim();
  return trimmed.startsWith("|") && trimmed.endsWith("|") && splitCells(line).length > 1;
}

/**
 * A small Markdown preview: headings, lists, tables, links, fenced code, bold, and inline code.
 * The source is escaped first, so raw HTML in the file is shown as text. Links stay http or https.
 */
export function renderMarkdown(source: string): string {
  const lines = source.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  let list: string[] | null = null;
  let table: string[] | null = null;
  let code = false;
  const codeBuf: string[] = [];
  const flushList = () => {
    if (!list) return;
    out.push(`<ul>${list.map((item) => `<li>${inline(item)}</li>`).join("")}</ul>`);
    list = null;
  };
  const flushTable = () => {
    if (!table?.length) return;
    const rows = table.map(splitCells);
    const bodyAt = table.length > 1 && isSeparator(table[1]!) ? 2 : 1;
    const cell = (value: string, tag: "th" | "td") => `<${tag}>${inline(value)}</${tag}>`;
    const head = (rows[0] ?? []).map((value) => cell(value, "th")).join("");
    const body = rows.slice(bodyAt).map((row) => `<tr>${row.map((value) => cell(value, "td")).join("")}</tr>`).join("");
    out.push(`<table data-testid="md-table"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`);
    table = null;
  };
  const flushCode = () => {
    out.push(`<pre data-testid="md-code">${esc(codeBuf.join("\n"))}</pre>`);
    codeBuf.length = 0;
    code = false;
  };
  for (const line of lines) {
    if (line.startsWith("```")) {
      if (code) flushCode();
      else {
        flushList();
        flushTable();
        code = true;
      }
      continue;
    }
    if (code) {
      codeBuf.push(line);
      continue;
    }
    const heading = /^(#{1,3})\s+(.*)$/.exec(line);
    if (heading) {
      flushList();
      flushTable();
      const level = heading[1]!.length;
      out.push(`<h${level}>${inline(heading[2] ?? "")}</h${level}>`);
      continue;
    }
    if (!code && isTableLine(line)) {
      flushList();
      table = table ?? [];
      table.push(line);
      continue;
    }
    flushTable();
    const item = /^[-*]\s+(.*)$/.exec(line);
    if (item) {
      list = list ?? [];
      list.push(item[1] ?? "");
      continue;
    }
    flushList();
    if (line.trim()) out.push(`<p>${inline(line)}</p>`);
  }
  flushList();
  flushTable();
  if (code) flushCode();
  return out.join("");
}
