/** A content search reads at most this much of a text file. */
export const CONTENT_READ_LIMIT = 256 * 1024;

/** How many text files one search will open. */
export const CONTENT_READ_MAX = 40;

const TEXT_NAME = /\.(txt|md|markdown|csv|tsv|json|html?|css|js|mjs|cjs|ts|tsx|jsx|py|rs|go|yml|yaml|xml|svg|log)$/i;

/** Text files small enough to open for a content search. Pictures, video, and large files stay out. */
export function searchableFile(name: string, size: number): boolean {
  return size >= 0 && size <= CONTENT_READ_LIMIT && TEXT_NAME.test(name);
}

/** The words around the first match, or null when the text does not contain the query. */
export function contentSnippet(text: string, needle: string): string | null {
  const query = needle.trim().toLowerCase();
  if (!query) return null;
  const at = text.toLowerCase().indexOf(query);
  if (at < 0) return null;
  const start = Math.max(0, at - 28);
  const end = Math.min(text.length, at + query.length + 48);
  let slice = text.slice(start, end).replace(/\s+/g, " ").trim();
  if (start > 0) slice = `…${slice}`;
  if (end < text.length) slice = `${slice}…`;
  return slice;
}
