import { sponsorUrl, type ChainChoice, readNetworkPreference } from "./config.js";

export class SponsorRateLimitError extends Error {
  readonly status = 429;
  constructor(
    message: string,
    readonly retryAfter: number,
    readonly limit?: string,
  ) {
    super(message);
    this.name = "SponsorRateLimitError";
  }
}

/** Structured sponsor HTTP error. Preserves status, `code`, and extras (availableUsdfc, stage, …). */
export class SponsorCallError extends Error {
  readonly code?: string;
  readonly extra: Record<string, unknown>;
  constructor(
    message: string,
    readonly status: number,
    readonly path: string,
    extra: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = "SponsorCallError";
    this.extra = extra;
    this.code = typeof extra.code === "string" ? extra.code : undefined;
  }
}

/** Dropped fetches, browser net changes, and brief 5xx — not 4xx (except 429, handled separately). */
const TRANSIENT_FETCH = /Failed to fetch|fetch failed|NetworkError|ERR_NETWORK_CHANGED|ERR_INTERNET_DISCONNECTED|Load failed|The request took too long|TimeoutError|ECONNRESET|ETIMEDOUT|socket hang up|Sponsor .+ failed \(50[234]\)/i;

export function isTransientSponsorError(error: unknown): boolean {
  if (error instanceof SponsorCallError) {
    if (error.status < 500 || error.code === "dataset_open_failed" || error.code === "insufficient_credits") return false;
    return error.status === 502 || error.status === 503 || error.status === 504;
  }
  if (error instanceof TypeError && /fetch|network/i.test(error.message)) return true;
  const text = error instanceof Error ? error.message : String(error ?? "");
  return TRANSIENT_FETCH.test(text);
}

export interface TransientSponsorRetryOptions {
  maxWaitMs?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Retry `fn` with exponential backoff while it fails with a transient network error. */
export async function retryTransientSponsor<T>(fn: () => Promise<T>, options: TransientSponsorRetryOptions = {}): Promise<T> {
  const { maxWaitMs = 20_000, baseDelayMs = 500, maxDelayMs = 8_000, sleep = defaultSleep } = options;
  let waited = 0;
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (error) {
      if (!isTransientSponsorError(error) || waited >= maxWaitMs) throw error;
      const delay = Math.min(maxDelayMs, baseDelayMs * 2 ** attempt, maxWaitMs - waited);
      waited += delay;
      await sleep(delay);
    }
  }
}

async function sponsorCallOnce<T>(path: string, body?: unknown, chain?: ChainChoice): Promise<T> {
  const base = sponsorUrl(chain ?? readNetworkPreference());
  if (!base) throw new Error("Sponsor is not configured for this network.");
  const response = await fetch(`${base}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body, (_, value) => (typeof value === "bigint" ? value.toString() : value)) }),
  });
  const json = (await response.json().catch(() => ({}))) as T & { error?: string; code?: string; limit?: string; retryAfter?: number };
  if (response.status === 429) {
    const retryAfter = Number(response.headers.get("Retry-After") || json.retryAfter || 60);
    throw new SponsorRateLimitError(json.error || "rate limited", Number.isFinite(retryAfter) ? retryAfter : 60, json.limit);
  }
  if (!response.ok) {
    const { error, ...extra } = json as { error?: string } & Record<string, unknown>;
    throw new SponsorCallError(error || `Sponsor ${path} failed (${response.status})`, response.status, path, extra);
  }
  return json;
}

export async function sponsorCall<T>(path: string, body?: unknown, chain?: ChainChoice, retry?: TransientSponsorRetryOptions): Promise<T> {
  // GET is safe to retry. POST (/dataset, /checkout, /execute) may already have landed; callers recover or use sponsorCallRetry (429 only).
  const once = () => sponsorCallOnce<T>(path, body, chain);
  if (body !== undefined) return once();
  return retryTransientSponsor(once, retry);
}

/** Retry a sponsor call that 429s, waiting Retry-After (capped). Used so queued ops stay pending and commits can fold. */
export async function sponsorCallRetry<T>(path: string, body?: unknown, chain?: ChainChoice, opts: { attempts?: number; maxWaitMs?: number } = {}): Promise<T> {
  const attempts = opts.attempts ?? 4;
  const maxWaitMs = opts.maxWaitMs ?? 120_000;
  let last: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await sponsorCall<T>(path, body, chain);
    } catch (error) {
      last = error;
      if (!(error instanceof SponsorRateLimitError) || i === attempts - 1) throw error;
      // A lifetime cap only lifts with a purchase: waiting minutes per attempt just hides it behind a spinner.
      if (error.limit === "lifetime") throw error;
      const wait = Math.min(maxWaitMs, Math.max(500, error.retryAfter * 1000));
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }
  throw last;
}
