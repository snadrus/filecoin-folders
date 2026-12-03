/**
 * Stripe Embedded Checkout: the payment form mounts in a sheet over the app, so the page never unloads. The passkey
 * key material derived before payment (the private-folder key from PRF, this browser's session key) stays in memory
 * and nothing has to be re-derived or re-signed after payment. The sponsor webhook and credit flow are unchanged:
 * onComplete only tells the page to start polling /credits, exactly as the hosted-page return used to.
 */
import { stripePublishableKey, type ChainChoice } from "@provenstorage/sponsored-client";

type EmbeddedCheckout = { mount(target: HTMLElement): void; destroy(): void };
type EmbeddedOptions = { fetchClientSecret: () => Promise<string>; onComplete?: () => void };
/** Stripe.js dahlia+ names it createEmbeddedCheckoutPage; v3 has both (initEmbeddedCheckout throws on dahlia+). */
type StripeJs = { createEmbeddedCheckoutPage?(options: EmbeddedOptions): Promise<EmbeddedCheckout>; initEmbeddedCheckout?(options: EmbeddedOptions): Promise<EmbeddedCheckout> };
type StripeFactory = (key: string) => StripeJs;

const STRIPE_JS = "https://js.stripe.com/v3/";
const HOSTED_FLAG = "provenstorage:checkout-hosted";
let loading: Promise<StripeFactory> | null = null;

function loadStripeJs(): Promise<StripeFactory> {
  const existing = (globalThis as { Stripe?: StripeFactory }).Stripe;
  if (existing) return Promise.resolve(existing);
  loading ??= new Promise<StripeFactory>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = STRIPE_JS;
    script.async = true;
    const timer = setTimeout(() => reject(new Error("Stripe did not load. Check your connection and try again.")), 20_000);
    script.onload = () => {
      clearTimeout(timer);
      const factory = (globalThis as { Stripe?: StripeFactory }).Stripe;
      if (factory) resolve(factory);
      else reject(new Error("Stripe did not load. Try again."));
    };
    script.onerror = () => {
      clearTimeout(timer);
      reject(new Error("Stripe did not load. Check your connection and try again."));
    };
    document.head.appendChild(script);
  }).catch((error) => {
    loading = null;
    // The next attempt uses the hosted Checkout page instead (one redirect, but it works without Stripe.js).
    try {
      sessionStorage.setItem(HOSTED_FLAG, "1");
    } catch {
      /* private mode */
    }
    throw error;
  });
  return loading;
}

/** The publishable key to embed Checkout with on this network, or null to use the hosted page (redirect). */
export function embeddedCheckoutKey(chain: ChainChoice): string | null {
  if (typeof window === "undefined" || typeof document === "undefined") return null;
  try {
    if (new URLSearchParams(window.location.search).get("checkout") === "hosted") return null;
    if (sessionStorage.getItem(HOSTED_FLAG) === "1") return null;
  } catch {
    /* ignore */
  }
  const key = stripePublishableKey(chain);
  if (chain === "calibration" ? !key.startsWith("pk_test_") : !key.startsWith("pk_live_")) return null;
  return key;
}

/** Start loading Stripe.js early (while the passkey prompts run) so the sheet opens without a wait. */
export function preloadEmbeddedCheckout(chain: ChainChoice): void {
  if (embeddedCheckoutKey(chain)) void loadStripeJs().catch(() => undefined);
}

/** Show the embedded Checkout sheet; resolves "complete" when Stripe confirms payment, "cancelled" if closed. */
export async function runEmbeddedCheckout(publishableKey: string, clientSecret: string): Promise<"complete" | "cancelled"> {
  const factory = await loadStripeJs();
  const stripe = factory(publishableKey);
  const scrim = document.createElement("div");
  scrim.dataset.testid = "embedded-checkout";
  scrim.setAttribute("role", "dialog");
  scrim.setAttribute("aria-modal", "true");
  scrim.setAttribute("aria-label", "Payment");
  scrim.style.cssText = "position:fixed;inset:0;z-index:10000;background:rgba(15,23,42,.55);display:flex;align-items:flex-start;justify-content:center;overflow:auto;padding:24px 8px";
  const sheet = document.createElement("div");
  sheet.style.cssText = "position:relative;width:min(1000px,100%);background:#fff;border-radius:12px;box-shadow:0 20px 60px rgba(0,0,0,.35);padding:44px 0 12px";
  const close = document.createElement("button");
  close.type = "button";
  close.dataset.testid = "embedded-checkout-cancel";
  close.textContent = "Cancel";
  close.style.cssText = "position:absolute;top:8px;right:12px;border:0;background:transparent;font:inherit;font-size:15px;color:#334155;cursor:pointer;padding:6px 10px";
  const mountPoint = document.createElement("div");
  // Stripe's form takes a second or two to appear: say so instead of showing a blank white sheet.
  const loadingNote = document.createElement("p");
  loadingNote.dataset.testid = "embedded-checkout-loading";
  loadingNote.setAttribute("role", "status");
  loadingNote.textContent = "Opening secure payment…";
  loadingNote.style.cssText = "position:absolute;top:84px;left:0;right:0;margin:0;text-align:center;color:#475569;font-size:15px;z-index:0;pointer-events:none";
  mountPoint.style.cssText = "position:relative;z-index:1;min-height:120px";
  sheet.append(loadingNote, close, mountPoint);
  // The form's iframe covers the note once it has loaded (the note stays behind it; removed here to keep the DOM clean).
  mountPoint.addEventListener("load", () => setTimeout(() => loadingNote.remove(), 600), true);
  scrim.append(sheet);
  document.body.append(scrim);
  let checkout: EmbeddedCheckout | null = null;
  try {
    return await new Promise<"complete" | "cancelled">((resolve, reject) => {
      close.addEventListener("click", () => resolve("cancelled"));
      const options: EmbeddedOptions = { fetchClientSecret: async () => clientSecret, onComplete: () => resolve("complete") };
      const create = stripe.createEmbeddedCheckoutPage?.bind(stripe) ?? stripe.initEmbeddedCheckout?.bind(stripe);
      if (!create) {
        reject(new Error("Stripe could not open the payment form. Try again."));
        return;
      }
      create(options)
        .then((made) => {
          checkout = made;
          made.mount(mountPoint);
        }, reject);
    });
  } finally {
    try {
      (checkout as EmbeddedCheckout | null)?.destroy();
    } catch {
      /* already gone */
    }
    scrim.remove();
  }
}
