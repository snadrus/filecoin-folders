/** Calibration-only Stripe Link primer. The slug is a hard-to-guess path token, not a credential. */

export const DEMO_PRIMER_SLUG = "j4n8w6k2p9xq7m3r5vt";
export const DEMO_PRIMER_PATH = `/demo_primer/${DEMO_PRIMER_SLUG}`;
export const DEMO_PRIMER_CHECKOUT_PATH = `${DEMO_PRIMER_PATH}/checkout`;
/** $1 test-mode charge; enough for a real Checkout Session so Link behaves like the product flow. */
export const DEMO_PRIMER_CENTS = 100;
export const DEMO_PRIMER_LINE_NAME = "Stripe Link primer (no storage credit)";

export function isDemoPrimerMetadata(metadata: Record<string, unknown> | undefined | null): boolean {
  return String(metadata?.primer ?? "") === "1";
}

export function isDemoPrimerPath(pathname: string): boolean {
  return pathname === DEMO_PRIMER_PATH || pathname.startsWith(`${DEMO_PRIMER_PATH}/`);
}
