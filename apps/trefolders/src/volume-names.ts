/** Display vs storage names for the default volume, and registry-key aliases. Leaf module: do not import session.ts. */
import { namespaceId, volumeKey, type Registry } from "fil-folders";
import type { Address } from "viem";

export const DEFAULT_VOLUME = "My Drive";
/** Display label for {@link DEFAULT_VOLUME}. Must never be used as a registry volume key. */
export const DEFAULT_VOLUME_LABEL = "My Folders";
export const PRIVATE_VOLUME_SUFFIX = " (private)";

/** Strip a single trailing " (private)" so display and storage names share one mapping. */
export function unsuffixedVolumeName(name: string): string {
  const trimmed = name.trim();
  return trimmed.endsWith(PRIVATE_VOLUME_SUFFIX) ? trimmed.slice(0, -PRIVATE_VOLUME_SUFFIX.length) : trimmed;
}

/** The default volume is stored as "My Drive" (storage key, unchanged); users see "My Folders". */
export function volumeLabel(name: string): string {
  const raw = name.trim();
  const base = unsuffixedVolumeName(raw);
  const labeled = base === DEFAULT_VOLUME ? DEFAULT_VOLUME_LABEL : base;
  return raw.endsWith(PRIVATE_VOLUME_SUFFIX) ? `${labeled}${PRIVATE_VOLUME_SUFFIX}` : labeled;
}

/**
 * Map a displayed or previously stored name back to the unsuffixed storage key.
 * "My Folders" and the mistaken "My Folders (private)" registry key both map to "My Drive".
 */
export function volumeStorageName(label: string): string {
  const base = unsuffixedVolumeName(label);
  return !base || base === DEFAULT_VOLUME_LABEL ? DEFAULT_VOLUME : base;
}

/** Registry names to try, starting with the canonical private or public key. */
export function volumeRegistryNameCandidates(volumeName: string, privateVolume: boolean): string[] {
  const base = volumeStorageName(volumeName);
  const primary = privateVolume ? `${base}${PRIVATE_VOLUME_SUFFIX}` : base;
  const names = [primary];
  // t163u: a display-name leak wrote heads under "My Folders (private)" instead of "My Drive (private)".
  if (privateVolume && base === DEFAULT_VOLUME) names.push(`${DEFAULT_VOLUME_LABEL}${PRIVATE_VOLUME_SUFFIX}`);
  if (!privateVolume && base === DEFAULT_VOLUME) names.push(DEFAULT_VOLUME_LABEL);
  return names;
}

/** Prefer a name that already has a registry head, so a misnamed first save is still found after reload. */
export async function pickOpenVolumeName(input: {
  registry: Pick<Registry, "head">;
  owner: Address;
  volumeName: string;
  privateName?: string | null;
}): Promise<string> {
  const privateVolume = Boolean(input.privateName) || unsuffixedVolumeName(input.volumeName) !== input.volumeName.trim();
  const preferred =
    input.privateName ||
    (privateVolume ? `${volumeStorageName(input.volumeName)}${PRIVATE_VOLUME_SUFFIX}` : volumeStorageName(input.volumeName));
  const seen = new Set<string>();
  for (const name of [preferred, ...volumeRegistryNameCandidates(input.volumeName, privateVolume)]) {
    if (!name || seen.has(name)) continue;
    seen.add(name);
    const head = await input.registry.head(input.owner, namespaceId(), volumeKey(name));
    if (head.version > 0n && head.pieceCid.length > 0) return name;
  }
  return preferred;
}
