/**
 * Flag set just before "Create a new storage folder" redirects to Stripe Checkout so the return
 * shows the settling card (a top-up return does not). The storage key name is unchanged.
 */
import { readNamespacedStorage, removeNamespacedStorage, writeNamespacedStorage, type ChainChoice } from "@provenstorage/sponsored-client";

const KEY = "fifolders:naming-pending";

export function markCheckoutPending(chain?: ChainChoice): void {
  writeNamespacedStorage(KEY, "1", chain);
}
export function checkoutPending(chain?: ChainChoice): boolean {
  return readNamespacedStorage(KEY, chain) === "1";
}
export function clearCheckoutPending(chain?: ChainChoice): void {
  removeNamespacedStorage(KEY, chain);
}
