/**
 * The ProvenPerson identity links this browser opened from its ProvenClubs (account -> `FiPerson/identity` group-share
 * fragment). No crypto here, so every app bundle can look one up; reading with it is `provenperson/private`
 * `privateIdentityFetcher`. Written by "Open club profiles" on /identity/ (`openClubProfiles`).
 */
type Address = `0x${string}`;
/** localStorage: account (lowercase) → { link, clubs } — the identity fragments this browser opened from its clubs. */
export const CLUB_PROFILE_LINKS_KEY = "treperson:club-profiles:v1";

type KV = Pick<Storage, "getItem" | "setItem">;
function store(kv?: KV | null): KV | null {
  if (kv !== undefined) return kv;
  try {
    return (globalThis as { localStorage?: KV }).localStorage ?? null;
  } catch {
    return null;
  }
}

export function clubProfileLinks(kv?: KV | null): Record<string, { link: string; clubs: string[] }> {
  try {
    const raw = store(kv)?.getItem(CLUB_PROFILE_LINKS_KEY);
    const parsed = raw ? (JSON.parse(raw) as Record<string, { link: string; clubs: string[] }>) : {};
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

/** The identity fragment a club gave this browser for `account`, if any. */
export function clubProfileLink(account: string, kv?: KV | null): string | null {
  const hit = clubProfileLinks(kv)[account.toLowerCase()];
  return hit?.link && looksLikeIdentityFragment(hit.link) ? hit.link : null;
}

export function rememberClubProfileLinks(club: string, links: Map<Address, { identityLink?: string }>, kv?: KV | null): void {
  const all = clubProfileLinks(kv);
  for (const [account, v] of links) {
    if (!v.identityLink) continue;
    const key = account.toLowerCase();
    const clubs = new Set([...(all[key]?.link === v.identityLink ? all[key]!.clubs : []), club]);
    all[key] = { link: v.identityLink, clubs: [...clubs] };
  }
  try {
    store(kv)?.setItem(CLUB_PROFILE_LINKS_KEY, JSON.stringify(all));
  } catch {
    /* storage blocked */
  }
}

/** Cheap shape check (full parse is in `provenperson/private` `isIdentityFragment`). */
export function looksLikeIdentityFragment(fragment: string): boolean {
  const q = new URLSearchParams(fragment.replace(/^#/, ""));
  return q.get("v") === "pg1" && /^FiPerson\/identity$/.test(q.get("group") ?? "") && !!q.get("d") && !!q.get("k");
}
