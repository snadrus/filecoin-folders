/** A dropped file, with the folder path it had on the desktop. */

export interface DroppedFile {
  file: File;
  rel: string;
}

interface DropEntry {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  file?: (ok: (file: File) => void, err?: (error: DOMException) => void) => void;
  createReader?: () => { readEntries: (ok: (entries: DropEntry[]) => void, err?: (error: DOMException) => void) => void };
}

/** Files from a desktop drop, including the contents of a dropped folder. */
export async function filesFromDrop(transfer: DataTransfer | null): Promise<DroppedFile[]> {
  if (!transfer) return [];
  const entries: DropEntry[] = [];
  for (const item of [...transfer.items]) {
    const read = (item as DataTransferItem & { webkitGetAsEntry?: () => DropEntry | null }).webkitGetAsEntry;
    const entry = read?.call(item) ?? null;
    if (entry) entries.push(entry);
  }
  if (!entries.length) {
    return [...transfer.files].map((file) => ({ file, rel: file.webkitRelativePath || file.name }));
  }
  const out: DroppedFile[] = [];
  for (const entry of entries) await collectEntry(entry, "", out);
  return out;
}

async function collectEntry(entry: DropEntry, parent: string, out: DroppedFile[]): Promise<void> {
  const rel = parent ? `${parent}/${entry.name}` : entry.name;
  if (entry.isFile) {
    if (!entry.file) return;
    const file = await new Promise<File>((resolve, reject) => entry.file!(resolve, reject));
    out.push({ file, rel });
    return;
  }
  if (!entry.isDirectory || !entry.createReader) return;
  const reader = entry.createReader();
  const children: DropEntry[] = [];
  for (;;) {
    const batch = await new Promise<DropEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
    if (!batch.length) break;
    children.push(...batch);
  }
  for (const child of children) await collectEntry(child, rel, out);
}
