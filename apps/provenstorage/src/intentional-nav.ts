/**
 * Intentional page exits (the Stripe Checkout redirect) must not trigger the "Leave page?" (beforeunload) guard that
 * protects unsaved changes and in-flight chain steps. The flag is cleared again if the page comes back from the
 * back/forward cache, so later accidental exits are still guarded.
 */
let leaving = false;

if (typeof window !== "undefined") {
  window.addEventListener("pageshow", () => {
    leaving = false;
  });
}

/** True while the page is deliberately navigating away (beforeunload handlers should not prompt). */
export function intentionallyLeaving(): boolean {
  return leaving;
}

/** Navigate away on purpose (no "Leave page?" prompt). */
export function leaveTo(url: string): void {
  leaving = true;
  window.location.assign(url);
}
