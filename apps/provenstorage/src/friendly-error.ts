/**
 * Raw library errors (viem's "HTTP request failed. URL: … Request body: … Version: viem@…") are unreadable.
 * Turn known failures into one plain sentence; leave every other message unchanged.
 */
import { SponsorCallError } from "@provenstorage/sponsored-client";

export const OUT_OF_CREDIT_MESSAGE = "Out of storage credit, add more.";
export const DATASET_OPEN_FAILED_MESSAGE = "Couldn't open your dataset. Try again in a moment.";

function fields(error: unknown): { status?: number; code?: string; message: string } {
  if (error instanceof SponsorCallError) {
    return { status: error.status, code: error.code, message: error.message };
  }
  if (error && typeof error === "object" && "status" in error) {
    const rec = error as { status?: unknown; code?: unknown; message?: unknown };
    const message = typeof rec.message === "string" ? rec.message : error instanceof Error ? error.message : String(error);
    return {
      status: typeof rec.status === "number" ? rec.status : undefined,
      code: typeof rec.code === "string" ? rec.code : undefined,
      message,
    };
  }
  const message = typeof error === "string" ? error : error instanceof Error ? error.message : error ? String(error) : "";
  const code = /\binsufficient_credits\b/.test(message)
    ? "insufficient_credits"
    : /\bdataset_open_failed\b/.test(message)
      ? "dataset_open_failed"
      : undefined;
  const status = /\(402\)/.test(message) ? 402 : undefined;
  return { status, code, message };
}

export function isOutOfCreditError(error: unknown): boolean {
  const { status, code, message } = fields(error);
  return code === "insufficient_credits" || status === 402 || message === OUT_OF_CREDIT_MESSAGE;
}

export function friendlyError(error: unknown): string {
  const { status, code, message } = fields(error);
  if (!message && status == null && !code) return typeof error === "string" ? error : "";
  if (code === "insufficient_credits" || status === 402) return OUT_OF_CREDIT_MESSAGE;
  if (code === "dataset_open_failed" || (status === 502 && /dataset_open_failed|dataset open failed/i.test(message))) {
    return DATASET_OPEN_FAILED_MESSAGE;
  }
  if (!message) return message;
  const network = /HTTP request failed|Failed to fetch|fetch failed|NetworkError|ERR_INTERNET_DISCONNECTED|The request took too long|TimeoutError|Load failed/i.test(message);
  if (!network) return message;
  const host = /URL:\s*https?:\/\/([^/\s]+)/.exec(message)?.[1];
  const offline = typeof navigator !== "undefined" && navigator.onLine === false;
  return offline
    ? "You're offline. Reconnect to the internet, then try again."
    : `Can't reach the Filecoin network${host ? ` (${host})` : ""}. Check your connection, then try again.`;
}
