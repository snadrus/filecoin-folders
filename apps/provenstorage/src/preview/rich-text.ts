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

/** Indent JSON when it parses. Invalid JSON stays as it was written. */
export function prettyJson(source: string): string {
  try {
    return JSON.stringify(JSON.parse(source), null, 2);
  } catch {
    return source;
  }
}

function inline(text: string): string {
  return esc(text)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
}

/**
 * A small Markdown preview: headings, lists, fenced code, bold, and inline code.
 * The source is escaped first, so raw HTML in the file is shown as text.
 */
export function renderMarkdown(source: string): string {
  const lines = source.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  let list: string[] | null = null;
  let code = false;
  const codeBuf: string[] = [];
  const flushList = () => {
    if (!list) return;
    out.push(`<ul>${list.map((item) => `<li>${inline(item)}</li>`).join("")}</ul>`);
    list = null;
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
      const level = heading[1]!.length;
      out.push(`<h${level}>${inline(heading[2] ?? "")}</h${level}>`);
      continue;
    }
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
  if (code) flushCode();
  return out.join("");
}
