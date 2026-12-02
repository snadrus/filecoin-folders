/**
 * The name a new owner gives their storage folder right after Checkout.
 *
 * It is a display label, kept per account in this browser. The registry key of the volume (`volumeName`, "My Drive")
 * is never changed, so every device still finds the files by signing in. The label is applied once the drive is ready;
 * until then it waits in `pending` (naming never blocks the payment-to-usable path).
 */
import { readNamespacedStorage, removeNamespacedStorage, writeNamespacedStorage, type ChainChoice } from "@provenstorage/sponsored-client";

export const DEFAULT_FOLDER_LABEL = "My Folders";
export const FOLDER_LABEL_MAX = 60;

const NAMING_KEY = "fifolders:naming-pending";
const PENDING_KEY = "fifolders:folder-label:pending";
const labelKey = (owner: string) => `fifolders:folder-label:${owner.toLowerCase()}`;

/** Trim, collapse whitespace, drop control characters, cap the length. Empty falls back to the default. */
export function cleanFolderLabel(raw: string): string {
  const text = raw.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, FOLDER_LABEL_MAX).trim();
  return text || DEFAULT_FOLDER_LABEL;
}

/** Set just before the redirect to Checkout so the return shows the naming step (a top-up return does not). */
export function markNamingPending(chain?: ChainChoice): void {
  writeNamespacedStorage(NAMING_KEY, "1", chain);
}
export function namingPending(chain?: ChainChoice): boolean {
  return readNamespacedStorage(NAMING_KEY, chain) === "1";
}
export function clearNamingPending(chain?: ChainChoice): void {
  removeNamespacedStorage(NAMING_KEY, chain);
}

export function setPendingFolderLabel(label: string, chain?: ChainChoice): void {
  writeNamespacedStorage(PENDING_KEY, cleanFolderLabel(label), chain);
}
export function pendingFolderLabel(chain?: ChainChoice): string | null {
  return readNamespacedStorage(PENDING_KEY, chain) || null;
}
export function clearPendingFolderLabel(chain?: ChainChoice): void {
  removeNamespacedStorage(PENDING_KEY, chain);
}

export function loadFolderLabel(owner: string, chain?: ChainChoice): string {
  return owner ? readNamespacedStorage(labelKey(owner), chain) || "" : "";
}

/** Bind the queued label to the account once the drive is ready. Returns it (or null when nothing was queued). */
export function applyPendingFolderLabel(owner: string, chain?: ChainChoice): string | null {
  const label = pendingFolderLabel(chain);
  if (!label) return null;
  writeNamespacedStorage(labelKey(owner), label, chain);
  clearPendingFolderLabel(chain);
  return label;
}
