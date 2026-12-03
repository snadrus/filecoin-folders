// Timing breadcrumbs for the save path (session gate, add-pieces commit). Only labels and short error text; never keys,
// signatures or file names. Read with `window.__psTraceLog` or the `[ps-trace]` console lines.
type Entry = { t: number; label: string; detail?: string };

declare global {
  // eslint-disable-next-line no-var
  var __psTrace: ((label: string, detail?: string) => void) | undefined;
  // eslint-disable-next-line no-var
  var __psTraceLog: Entry[] | undefined;
}

export function installSaveTrace(): void {
  if (globalThis.__psTrace) return;
  const log: Entry[] = [];
  globalThis.__psTraceLog = log;
  globalThis.__psTrace = (label, detail) => {
    const entry: Entry = { t: Date.now(), label, ...(detail ? { detail } : {}) };
    log.push(entry);
    if (log.length > 500) log.shift();
    console.info(`[ps-trace] ${label}${detail ? ` ${detail}` : ""}`);
  };
}

export function saveTrace(label: string, detail?: string): void {
  globalThis.__psTrace?.(label, detail);
}
