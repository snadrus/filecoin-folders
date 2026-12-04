/** Resolve Transaction-log rows that are stuck on "Sent" from a chain receipt and/or sponsor /credits. */

export const ACTIVITY_RESOLVE_TIMEOUT_MS = 10 * 60_000;
export const ACTIVITY_ATTEMPT_MS = 8_000;

export type ActivityResolveOp = {
  id: string;
  kind: string;
  created: number;
  status: string;
  txHash?: string;
};

export type CreditSnap = {
  sessionId?: string;
  status?: string;
  finality?: string | null;
  hash?: string | null;
  hashes?: string[] | null;
  inclusion?: unknown;
};

export type ResolveOutcome =
  | { kind: "confirmed" }
  | { kind: "failed"; error: string }
  | { kind: "progress"; detail: string };

const HEX = /^0x[0-9a-fA-F]{64}$/;

export function isTxHash(value: string | null | undefined): value is string {
  return Boolean(value && HEX.test(value));
}


function creditHashes(credit: CreditSnap | undefined): string[] {
  if (!credit) return [];
  const out: string[] = [];
  const extra: unknown[] = Array.isArray(credit.inclusion) ? credit.inclusion : [];
  for (const item of [credit.hash, ...(credit.hashes ?? []), ...extra]) {
    const h = typeof item === "string" ? item : item && typeof item === "object" && "hash" in item ? (item as { hash?: unknown }).hash : undefined;
    if (typeof h === "string" && isTxHash(h)) out.push(h);
  }
  return out;
}

/** Only the handover/session rows for this checkout may resolve from /credits (an old credit is still "included"). */
export function creditBelongsToOp(op: ActivityResolveOp, credit: CreditSnap | undefined): boolean {
  const sid = credit?.sessionId;
  if (!sid) return false;
  return op.id === `handover:${sid}` || op.id === `session-key:${sid}`;
}

/** One bounded attempt. Never hangs: waitReceipt and creditStatus must themselves be time-limited by the caller. */
export async function resolveActivityOp(
  op: ActivityResolveOp,
  deps: {
    now?: () => number;
    timeoutMs?: number;
    waitReceipt: (hash: string) => Promise<"success" | "reverted" | "unknown">;
    creditStatus?: () => Promise<CreditSnap | undefined>;
  },
): Promise<ResolveOutcome> {
  const now = (deps.now ?? Date.now)();
  const timeoutMs = deps.timeoutMs ?? ACTIVITY_RESOLVE_TIMEOUT_MS;
  const detail = elapsedDetailFor(op.created, now);

  let credit: CreditSnap | undefined;
  const mayUseCredit = op.kind === "handover" || op.kind === "session" || !op.txHash;
  if (deps.creditStatus && mayUseCredit) {
    try {
      credit = await deps.creditStatus();
    } catch {
      credit = undefined;
    }
  }
  const usesCredit = creditBelongsToOp(op, credit);
  if (usesCredit && credit) {
    if (credit.status === "failed") return { kind: "failed", error: "Account setup failed." };
    if (credit.status === "refunded") return { kind: "failed", error: "Payment was refunded." };
    if (credit.finality === "included" || credit.finality === "finalized") return { kind: "confirmed" };
  }

  const hashes: string[] = [];
  if (isTxHash(op.txHash)) hashes.push(op.txHash);
  if (usesCredit) {
    for (const h of creditHashes(credit)) if (!hashes.includes(h)) hashes.push(h);
  }

  for (const hash of hashes) {
    const fate = await deps.waitReceipt(hash);
    if (fate === "success") {
      if (!op.txHash || hash.toLowerCase() === op.txHash.toLowerCase() || usesCredit) return { kind: "confirmed" };
    }
    if (fate === "reverted" && op.txHash && hash.toLowerCase() === op.txHash.toLowerCase()) {
      return { kind: "failed", error: "Transaction reverted." };
    }
    if (fate === "reverted" && usesCredit && !op.txHash) {
      return { kind: "failed", error: "Transaction reverted." };
    }
  }

  if (now - op.created >= timeoutMs) {
    // Uploads and registry commits often stay "sent" while the provider's pieces/added
    // confirmation is still in flight — the tree is already visible once the commit lands.
    // Timing that out as "failed" produced false failures (Andy, t273u, 0x4b34…). Keep
    // polling with a slow-confirm note. Genuine reverts and volume rollbacks still fail.
    // Handover / payment / session rows still time out: they should resolve from a receipt or /credits.
    if (waitsOnBackgroundConfirm(op.kind)) {
      return { kind: "progress", detail: SLOW_CONFIRM_DETAIL };
    }
    return { kind: "failed", error: "No confirmation after 10 minutes. Retry to check again." };
  }
  return { kind: "progress", detail };
}

/** Save / upload rows whose on-chain write can land long before pieces/added is reported. */
export function waitsOnBackgroundConfirm(kind: string): boolean {
  return kind === "upload" || kind === "commit" || kind === "fel-save";
}

export const SLOW_CONFIRM_DETAIL =
  "Storage confirmation is taking longer than expected. This does not mean your upload failed.";

export function elapsedDetailFor(created: number, now = Date.now()): string {
  const sec = Math.max(0, Math.round((now - created) / 1000));
  return `${sec}s elapsed (Filecoin is about 30s per block).`;
}

export function startActivityWatch(opts: {
  intervalMs?: number;
  autostart?: boolean;
  load: () => ActivityResolveOp[];
  apply: (id: string, out: ResolveOutcome) => void;
  waitReceipt: (hash: string) => Promise<"success" | "reverted" | "unknown">;
  creditStatus?: () => Promise<CreditSnap | undefined>;
  now?: () => number;
  timeoutMs?: number;
}): { stop: () => void; tick: () => Promise<void> } {
  let stopped = false;
  let inFlight: Promise<void> | null = null;
  const pulseElapsed = () => {
    if (stopped) return;
    const now = (opts.now ?? Date.now)();
    for (const op of opts.load()) {
      if (op.status === "error" || op.status === "done") continue;
      if (op.status !== "sent" && op.status !== "pending" && op.status !== "retrying") continue;
      opts.apply(op.id, { kind: "progress", detail: elapsedDetailFor(op.created, now) });
    }
  };
  const tick = async () => {
    if (stopped) return;
    for (const op of opts.load()) {
      if (stopped) return;
      if (op.status === "error" || op.status === "done") continue;
      if (op.status !== "sent" && op.status !== "pending" && op.status !== "retrying") continue;
      const out = await resolveActivityOp(op, opts);
      if (stopped) return;
      opts.apply(op.id, out);
    }
  };
  const run = () => {
    if (stopped) return;
    pulseElapsed();
    if (inFlight) return;
    inFlight = tick()
      .catch(() => undefined)
      .finally(() => {
        inFlight = null;
      });
  };
  const timer = setInterval(run, opts.intervalMs ?? 2_000);
  if (opts.autostart !== false) run();
  return {
    stop: () => {
      stopped = true;
      clearInterval(timer);
    },
    tick,
  };
}
