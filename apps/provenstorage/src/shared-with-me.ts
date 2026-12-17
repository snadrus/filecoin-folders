/** Share links this browser has opened or the person pasted in. The link itself is the record. */

export interface SharedLink {
  url: string;
  name: string;
  kind: string;
  openedAt: number;
}

const CAP = 100;

export function shareKind(name: string): string {
  const lower = name.toLowerCase();
  if (/\.(pspen|fipen|trepen|felarumi|md|txt|docx?)$/.test(lower)) return "Document";
  if (/\.(psgrid|figrid|tregrid|felanumio|csv|xlsx?)$/.test(lower)) return "Spreadsheet";
  if (/\.(png|jpe?g|gif|webp|svg)$/.test(lower)) return "Image";
  if (lower.endsWith(".pdf")) return "PDF";
  if (/\.(mp4|webm|mov|mkv)$/.test(lower)) return "Video";
  if (/\.(mp3|wav|m4a|ogg)$/.test(lower)) return "Audio";
  if (!lower.includes(".")) return "Folder";
  return "File";
}

/** A private share page, or any http(s) link that names the item. */
export function describeShareUrl(raw: string, openedAt = Date.now()): SharedLink | null {
  const text = raw.trim();
  if (!text) return null;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const fromQuery = url.searchParams.get("name") || url.searchParams.get("filename") || "";
  const fromPath = (url.searchParams.get("path") || "").split("/").filter(Boolean).pop() || "";
  const tail = decodeURIComponent(url.pathname.split("/").filter(Boolean).pop() || "");
  const namedTail = tail && tail !== "share" && tail !== "piece" ? tail : "";
  const name = decodeURIComponent(fromQuery || fromPath || namedTail || "Shared item");
  return { url: url.href, name, kind: shareKind(name), openedAt };
}

export function pageLooksShared(href: string): boolean {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return false;
  }
  if (url.pathname.includes("/share")) return true;
  if (url.searchParams.has("name") || url.searchParams.has("filename")) return true;
  return url.hash.length > 8 && !url.hash.startsWith("#/");
}

export function rememberShare(links: readonly SharedLink[], raw: string, openedAt = Date.now()): SharedLink[] {
  const next = describeShareUrl(raw, openedAt);
  if (!next) return [...links];
  const rest = links.filter((link) => link.url !== next.url);
  return [next, ...rest].slice(0, CAP);
}

export function dropShare(links: readonly SharedLink[], url: string): SharedLink[] {
  return links.filter((link) => link.url !== url);
}
