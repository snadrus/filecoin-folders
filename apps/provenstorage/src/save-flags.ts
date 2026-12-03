/**
 * Save completes at the provider's AddPieces 201 (default OFF).
 *
 * Contract with Curio (Andy, t252u): once Curio's durable-AddPieces PRs (filecoin-project/curio #1686-#1692: record-before-send,
 * idempotency, retry on revert/lost/reorg, 1.25x gas, 409 create-pending, intent status endpoint) are deployed on our provider,
 * and the client pre-checks pass (Pay funds + lockup with margin, session key with at least 2 h left), a 201 counts as saved.
 * With the flag on the Save indicator no longer waits for the registry commit to land; landing, the provider confirmation,
 * re-upload and the visible rollback keep running in the background and the pending save stays in IndexedDB.
 *
 * Turn on only after the Curio PRs are live on the provider: `VITE_SAVE_AT_201=1` at build time, or
 * `localStorage["fifolders:save-at-201"] = "1"` for a single browser (measurement). See LATENCY_GUARD.md.
 */
export function saveAtProviderAccept(): boolean {
  try {
    if (import.meta.env?.VITE_SAVE_AT_201 === "1") return true;
    return typeof localStorage !== "undefined" && localStorage.getItem("fifolders:save-at-201") === "1";
  } catch {
    return false;
  }
}

/** Wait for the registry commit to land, unless the Save-at-201 flag is on. */
export async function awaitSaveLanding(volume: { settled(options?: { pieces?: boolean }): Promise<void> }): Promise<void> {
  if (saveAtProviderAccept()) return;
  await volume.settled({ pieces: false });
}
