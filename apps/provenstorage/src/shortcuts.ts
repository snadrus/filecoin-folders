import { joinPath } from "./model.js";

/** A name in one folder that opens an existing file or folder. Stored in this browser, not on the chain. */
export interface FolderShortcut {
  folder: string;
  name: string;
  target: string;
}

export function shortcutPath(shortcut: FolderShortcut): string {
  return joinPath(shortcut.folder || "/", shortcut.name);
}

export function folderPath(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (!trimmed || trimmed === "/") return "/";
  return trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
}

export function addShortcut(list: readonly FolderShortcut[], item: FolderShortcut): FolderShortcut[] {
  const path = shortcutPath(item);
  return [...list.filter((shortcut) => shortcutPath(shortcut) !== path), item];
}

export function dropShortcuts(list: readonly FolderShortcut[], paths: readonly string[]): FolderShortcut[] {
  const gone = new Set(paths);
  return list.filter((shortcut) => !gone.has(shortcutPath(shortcut)));
}

export function shortcutsIn(list: readonly FolderShortcut[], folder: string): FolderShortcut[] {
  const dir = folder || "/";
  return list.filter((shortcut) => (shortcut.folder || "/") === dir);
}
