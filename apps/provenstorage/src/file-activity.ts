/** Per-file history the browser already saw: an upload, a rename, a move, or a new version. */

export type FileEventKind = "uploaded" | "renamed" | "moved" | "version";

export interface FileEvent {
  path: string;
  kind: FileEventKind;
  when: number;
  detail?: string;
}

const CAP = 200;

export function fileEventLabel(event: FileEvent): string {
  if (event.kind === "uploaded") return "You uploaded this";
  if (event.kind === "renamed") return event.detail ? `You renamed this from “${event.detail}”` : "You renamed this";
  if (event.kind === "moved") return event.detail ? `You moved this from ${event.detail}` : "You moved this";
  return "You saved a new version";
}

export function eventsForPath(events: readonly FileEvent[], path: string): FileEvent[] {
  return events.filter((event) => event.path === path).sort((a, b) => b.when - a.when);
}

export function appendFileEvent(events: readonly FileEvent[], event: FileEvent): FileEvent[] {
  return [...events, event].slice(-CAP);
}

export function remapFileEvents(events: readonly FileEvent[], from: string, to: string): FileEvent[] {
  return events.map((event) => ({ ...event, path: remapPath(event.path, from, to) }));
}

function remapPath(path: string, from: string, to: string): string {
  if (path === from) return to;
  if (path.startsWith(`${from}/`)) return to + path.slice(from.length);
  return path;
}
