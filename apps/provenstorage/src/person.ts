/** ProvenStorage' read-only identity wiring (provenperson/view only): public RPC head + provider piece fetch. */
import { withTransientRetry } from "fil-folders";
import { CALIBRATION_REGISTRY, CALIBRATION_RPC, clubProfileLink, fetchPieceFromProviders, parseIdentity, registryHeadReader, resolveIdentity, type ResolvedIdentity } from "provenperson/view";
import { createPublicClient, http } from "viem";
import { activeProviderUrls } from "./filecoin-api.js";
// synapse-core rejects viem's own chain objects ("Unsupported chain: 314159"); use its chain definition.
import { calibration } from "@filoz/synapse-core/chains";

let providers: Promise<string[]> | null = null;

/** PDP provider URLs: api.filecoin.io, else the on-chain SP registry (cached per page). */
function providerUrls(): Promise<string[]> {
  providers ??= activeProviderUrls({
    network: "calibration",
    chainFallback: () =>
      import("@filoz/synapse-core/sp-registry")
        .then(({ getPDPProviders }) => getPDPProviders(createPublicClient({ chain: calibration as never, transport: withTransientRetry(http(CALIBRATION_RPC)) }) as never, { onlyActive: true, limit: 200n } as never))
        .then((out) => out.providers.map((p) => p.pdp?.serviceURL ?? (p as unknown as { serviceURL?: string }).serviceURL ?? "").filter(Boolean)),
  }).catch(() => [] as string[]);
  return providers;
}

export async function fetchIdentityPiece(pieceCid: string): Promise<Uint8Array> {
  return fetchPieceFromProviders(pieceCid, await providerUrls(), (bytes) => parseIdentity(bytes) !== null);
}

/**
 * A private (FEE-sealed) profile this browser may open: the identity link a ProvenClub gave it ("Open club profiles" on
 * /identity/). Reads through Curio's gated /download/ with that link's claim and decrypts; else the public read.
 */
function fetchFor(address: string): (pieceCid: string) => Promise<Uint8Array> {
  const link = clubProfileLink(address);
  if (!link) return fetchIdentityPiece;
  let fetchPrivate: Promise<(pieceCid: string) => Promise<Uint8Array>> | null = null;
  return async (pieceCid) => {
    fetchPrivate ??= import("provenperson/private").then(({ privateIdentityFetcher }) => privateIdentityFetcher(link));
    try {
      const bytes = await (await fetchPrivate)(pieceCid);
      if (parseIdentity(bytes)) return bytes;
    } catch {
      /* link expired or provider down: try the public read */
    }
    return fetchIdentityPiece(pieceCid);
  };
}

/** Resolve on Calibration (mainnet has no FolderRegistry yet: cached/guest only). */
export function resolvePerson(address: string, chain: "calibration" | "mainnet", force = false): Promise<ResolvedIdentity> {
  const head = chain === "mainnet" ? async () => ({ pieceCid: new Uint8Array(), version: 0n }) : registryHeadReader(CALIBRATION_RPC, CALIBRATION_REGISTRY);
  return resolveIdentity(address, { head, fetchPiece: fetchFor(address), force, ...(chain === "mainnet" ? { maxAgeMs: Infinity } : {}) });
}
