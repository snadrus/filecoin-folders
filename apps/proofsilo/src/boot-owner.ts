/**
 * Boot / resume helpers: a passkey sign-in stores a dummy 0x000… wallet address, and a Stripe
 * return can race a connect that clears `payer`. Public peek and snapshot must not treat the
 * dummy as an owner or throw "Connect a wallet first" mid-restore.
 */
const ZERO = /^0x0+$/i;
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

/** A real account address, not the placeholder written for a passkey-only sign-in. */
export function isUsableAccountAddress(address: string | null | undefined): address is string {
  return Boolean(address && ADDRESS.test(address) && !ZERO.test(address));
}

/**
 * Address to use after `resolvePayer`: prefer the value it returned so a racing `connect()`
 * that clears `payer` cannot drop the checkout-bound account mid-snapshot.
 */
export function addressAfterResolve(
  resolved: string | null | undefined,
  payer: string | null | undefined,
  root: string | null | undefined,
): string | undefined {
  if (isUsableAccountAddress(resolved)) return resolved;
  if (isUsableAccountAddress(payer)) return payer;
  if (isUsableAccountAddress(root)) return root;
  return undefined;
}

/** Writable enter should run on reload; a public peek must not start first or block it. */
export function shouldPeekOnResume(input: {
  encrypt: boolean;
  canEnter: boolean;
  selectedVisibility?: "public" | "private" | "encrypted";
}): boolean {
  if (input.encrypt || input.canEnter) return false;
  if (input.selectedVisibility === "private") return false;
  return true;
}
