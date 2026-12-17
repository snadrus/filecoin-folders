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
