/** Per-network localStorage / BroadcastChannel keys, with a safe one-way adopt of legacy un-namespaced values. */
import { chainIdOf, readNetworkPreference, type ChainChoice } from "./config.js";

/** Base keys that may be adopted onto both networks (identity, not dataset state). */
const IDENTITY_BASES = new Set(["fifolders:passkey"]);

export function networkStorageTag(chain: ChainChoice = readNetworkPreference()): string {
  return String(chainIdOf(chain));
}

export function namespacedStorageKey(base: string, chain: ChainChoice = readNetworkPreference()): string {
  return `${base}:${networkStorageTag(chain)}`;
}

export function namespacedChannel(base: string, chain: ChainChoice = readNetworkPreference()): string {
  return `${base}:${networkStorageTag(chain)}`;
}

/**
 * Whether a stored JSON value is tagged for this network.
 * `"unknown"` means there is no chain/network/chainId field (legacy untagged data).
 */
export function legacyValueBelongs(raw: string, chain: ChainChoice): boolean | "unknown" {
  try {
    const value = JSON.parse(raw) as { chain?: unknown; network?: unknown; chainId?: unknown };
    if (value && typeof value === "object" && !Array.isArray(value)) {
      if (value.chain === "calibration" || value.chain === "mainnet") return value.chain === chain;
      if (value.network === "calibration" || value.network === "mainnet") return value.network === chain;
      if (value.chainId != null && Number.isFinite(Number(value.chainId))) return Number(value.chainId) === chainIdOf(chain);
    }
  } catch {
    /* not JSON */
  }
  if (raw.startsWith("cs_live_")) return chain === "mainnet";
  if (raw.startsWith("cs_test_")) return chain === "calibration";
  return "unknown";
}

/**
 * Read the namespaced key. If it is empty, adopt the legacy un-namespaced value only when it
 * belongs to this network. Untagged values are never adopted onto mainnet (they may be
 * pre-split Calibration data on fifolders.scionbase.ai), except for identity keys (passkey).
 */
export function readNamespacedStorage(base: string, chain: ChainChoice = readNetworkPreference()): string | null {
  if (typeof localStorage === "undefined") return null;
  try {
    const key = namespacedStorageKey(base, chain);
    const fresh = localStorage.getItem(key);
    if (fresh != null) return fresh;
    const legacy = localStorage.getItem(base);
    if (legacy == null) return null;
    const belongs = legacyValueBelongs(legacy, chain);
    if (belongs === false) return null;
    if (belongs === "unknown" && chain === "mainnet" && !IDENTITY_BASES.has(base)) return null;
    localStorage.setItem(key, legacy);
    return legacy;
  } catch {
    return null;
  }
}

export function writeNamespacedStorage(base: string, value: string, chain: ChainChoice = readNetworkPreference()): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(namespacedStorageKey(base, chain), value);
  } catch {
    /* private mode */
  }
}

export function removeNamespacedStorage(base: string, chain: ChainChoice = readNetworkPreference()): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.removeItem(namespacedStorageKey(base, chain));
  } catch {
    /* private mode */
  }
}

/**
 * Scope used under prefixes like `fifolders:copies:${scope}`.
 * New keys are `{chainId}:{owner}:{volume}`; Calibration may still read the legacy `{owner}:{volume}` key.
 */
export function namespacedScope(scope: string, chain: ChainChoice = readNetworkPreference()): string {
  const tag = networkStorageTag(chain);
  return scope.startsWith(`${tag}:`) ? scope : `${tag}:${scope}`;
}

export function legacyScope(scope: string, chain: ChainChoice = readNetworkPreference()): string | null {
  const prefix = `${networkStorageTag(chain)}:`;
  if (!scope.startsWith(prefix)) return null;
  if (chain === "mainnet") return null;
  return scope.slice(prefix.length);
}

/** Parse a `{chainId}:{rest}` scope (drive owner + volume). */
export function splitScopedKey(scope: string): { chainId: number; rest: string } | null {
  const match = scope.match(/^(314|314159):(.+)$/);
  if (!match) return null;
  return { chainId: Number(match[1]!), rest: match[2]! };
}

/**
 * Read `prefix + scope`, adopting `prefix + rest` only for Calibration scopes (legacy pre-split keys).
 */
export function readScopedStorage(prefix: string, scope: string): string | null {
  if (typeof localStorage === "undefined") return null;
  try {
    const fresh = localStorage.getItem(prefix + scope);
    if (fresh != null) return fresh;
    const parts = splitScopedKey(scope);
    if (!parts || parts.chainId === 314) return null;
    const raw = localStorage.getItem(prefix + parts.rest);
    if (raw == null) return null;
    localStorage.setItem(prefix + scope, raw);
    return raw;
  } catch {
    return null;
  }
}
