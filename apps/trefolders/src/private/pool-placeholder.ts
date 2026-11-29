/**
 * Well-known placeholder written on a spare's private data set before any buyer exists.
 * ASCII "pool-placeholder" (16 bytes). This is not a user key; the sponsor never holds one.
 * The client recognizes these values, adopts the data set, and writes its own key-check on first use.
 */
export const POOL_PLACEHOLDER_GKID = "0x706f6f6c2d706c616365686f6c646572";
export const POOL_PLACEHOLDER_KC = "v2.706f6f6c2d706c616365686f6c646572";

export function isPoolPlaceholderMetadata(metadata: Record<string, string> | null | undefined): boolean {
  return Boolean(
    metadata &&
      metadata.read === "restricted" &&
      metadata["foc/enc"] === "1" &&
      metadata["foc/gkid"] === POOL_PLACEHOLDER_GKID &&
      metadata["foc/kc"] === POOL_PLACEHOLDER_KC,
  );
}
