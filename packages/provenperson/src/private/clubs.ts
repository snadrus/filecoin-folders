/**
 * Club-gated ProvenPerson profiles: members of a ProvenClub can open each other's private (FEE-sealed) profiles.
 *
 * How the key reaches a club member (no profile is made world-readable):
 *  1. The person makes a **club link** on /identity/: `…/person/?id=<account>&mk=<memberKeyAddress>.<wrapKey>#<identity fragment>`.
 *     The fragment is a `FiPerson/identity` group share (key wrapped to a throwaway key that lives only in the
 *     fragment); `mk` is their public member key (`deriveMemberKey`: one deterministic wallet/passkey signature).
 *  2. A club admin turns on profile sharing once (TreClubVault.setFolder: a key-only "folder" whose Keysmith owner is
 *     the admin's member key and whose group key is derived from it) and, per member, pastes their club link:
 *     the club key is wrapped to the member's `mk` (Delivery) and the member's identity fragment is sealed under the
 *     club key (directory entry). Both go on chain with ProvenClubVault.grant — ciphertext only.
 *  3. Any accepted member re-derives their member key, opens their Delivery (club key), opens every directory entry
 *     and so gets each club-mate's identity fragment; the profile piece is then read through Curio's gated
 *     `/download/` with that fragment's claim and decrypted ({@link privateIdentityFetcher}).
 * Outsiders see only ciphertext in ProvenClubVault. The FEE header still carries gkid/key check; piece metadata is unchanged.
 */
import { getAddress, hexToBytes, keccak256, concat, toHex, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import {
  decodeFolderDescriptor,
  encodeFolderDescriptor,
  makeMemberDelivery,
  openDirectoryEntry,
  openMemberDelivery,
  sealDirectoryEntry,
  type ClubFolderDescriptor,
  type MemberKey,
} from "fil-folders/private";
import { isIdentityFragment } from "./index.js";

/** Query parameter of a club link carrying the person's public member key: `<address>.<wrapKey>`. */
export const MEMBER_KEY_PARAM = "mk";

export interface PublicMemberKey {
  address: Address;
  wrapKey: Hex;
}

export interface ClubLink {
  /** The person's ProvenPerson account (the club member address). */
  account: Address;
  memberKey: PublicMemberKey | null;
  /** `FiPerson/identity` group-share fragment (no `#`), or "" for a public profile. */
  identityFragment: string;
}

const WRAP_KEY = /^0x04[0-9a-fA-F]{128}$/;

/** `…/person/?id=…&mk=…#fragment` for `base` (the site root, e.g. `https://cal.scionbase.ai/`). */
export function clubLinkUrl(base: string, link: ClubLink): string {
  const url = new URL("person/", base);
  url.searchParams.set("id", link.account.toLowerCase());
  if (link.memberKey) url.searchParams.set(MEMBER_KEY_PARAM, `${getAddress(link.memberKey.address)}.${link.memberKey.wrapKey}`);
  url.hash = link.identityFragment;
  return url.toString();
}

export function parseClubLink(text: string): ClubLink | null {
  let url: URL;
  try {
    url = new URL(text.trim());
  } catch {
    return null;
  }
  const id = url.searchParams.get("id") ?? "";
  if (!/^0x[0-9a-fA-F]{40}$/.test(id)) return null;
  const [mkAddress, wrapKey] = (url.searchParams.get(MEMBER_KEY_PARAM) ?? "").split(".");
  const memberKey = mkAddress && /^0x[0-9a-fA-F]{40}$/.test(mkAddress) && wrapKey && WRAP_KEY.test(wrapKey) ? { address: getAddress(mkAddress), wrapKey: wrapKey as Hex } : null;
  const fragment = url.hash.replace(/^#/, "");
  return { account: getAddress(id), memberKey, identityFragment: fragment && isIdentityFragment(fragment) ? fragment : "" };
}

/** Keysmith group of a club's profile directory. */
export const clubProfilesGroup = (clubId: bigint | string): string => `TreClub/${String(clubId)}/profiles`;

/** The club key's root (Keysmith group key): derived from the setting-up admin's member key, so they can re-derive it. */
export function clubGroupKey(adminMemberKey: Hex, chainId: number, clubId: bigint | string): Uint8Array {
  return hexToBytes(keccak256(concat([toHex("treclub/profiles/group-key/v1"), adminMemberKey, toHex(BigInt(chainId), { size: 32 }), toHex(BigInt(clubId), { size: 32 })])));
}

/** Keysmith group key ids are 16 bytes. */
export function clubGroupKeyId(chainId: number, clubId: bigint | string): Hex {
  return slice16(keccak256(concat([toHex("treclub/profiles/gkid/v1"), toHex(BigInt(chainId), { size: 32 }), toHex(BigInt(clubId), { size: 32 })])));
}

const slice16 = (h: Hex): Hex => h.slice(0, 34) as Hex;

/** TreClubVault.setFolder descriptor for profile sharing (no data set: the directory itself lives in ProvenClubVault). */
export function clubProfilesFolder(input: { adminMemberKey: MemberKey; chainId: number; clubId: bigint | string }): ClubFolderDescriptor {
  return { v: 1, owner: input.adminMemberKey.address, groupKeyId: clubGroupKeyId(input.chainId, input.clubId), group: clubProfilesGroup(input.clubId), volume: "", chainId: input.chainId };
}

export const encodeClubFolder = encodeFolderDescriptor;

/** The descriptor ProvenClubVault holds, when it is a profile-sharing one for this club. */
export function readClubFolder(descriptor: Uint8Array, clubId: bigint | string): ClubFolderDescriptor | null {
  const d = decodeFolderDescriptor(descriptor);
  return d && d.group === clubProfilesGroup(clubId) ? d : null;
}

/** Admin's Accept: the Delivery (club key wrapped to the member's key) and the sealed directory entry. */
export async function acceptClubMember(input: {
  adminMemberKey: MemberKey;
  folder: ClubFolderDescriptor;
  clubId: bigint | string;
  member: ClubLink;
  name?: string;
}): Promise<{ delivery: Uint8Array; entry: Uint8Array }> {
  if (!input.member.memberKey) throw new Error("That club link has no member key. Ask them to make a new club link on their ProvenPerson page.");
  if (input.folder.owner.toLowerCase() !== input.adminMemberKey.address.toLowerCase()) {
    throw new Error("Another admin turned on profile sharing for this club. Ask them to accept this member.");
  }
  const groupKey = clubGroupKey(input.adminMemberKey.privateKey, input.folder.chainId, input.clubId);
  const { delivery, folderKey } = await makeMemberDelivery({
    wallet: privateKeyToAccount(input.adminMemberKey.privateKey),
    groupKey,
    folder: input.folder,
    member: input.member.memberKey,
  });
  const entry = await sealDirectoryEntry(folderKey, {
    member: input.member.account,
    ...(input.name ? { name: input.name } : {}),
    ...(input.member.identityFragment ? { identityLink: input.member.identityFragment } : {}),
  });
  return { delivery, entry };
}

export interface ClubDirectoryGrant {
  member: Address;
  delivery: Hex;
  entry: Hex;
}

/** Member side: open my Delivery, then every club-mate's directory entry. Returns account → identity fragment. */
export async function openClubProfiles(input: {
  memberPrivateKey: Hex;
  me: Address;
  folder: ClubFolderDescriptor;
  directory: ClubDirectoryGrant[];
}): Promise<Map<Address, { identityLink?: string; name?: string }>> {
  const mine = input.directory.find((g) => g.member.toLowerCase() === input.me.toLowerCase());
  if (!mine) throw new Error("No club key for you yet. Give your club link to a club admin.");
  const { folderKey } = await openMemberDelivery(input.memberPrivateKey, hexToBytes(mine.delivery), input.folder);
  const out = new Map<Address, { identityLink?: string; name?: string }>();
  for (const g of input.directory) {
    if (!g.entry || g.entry === "0x") continue;
    const entry = await openDirectoryEntry(folderKey, g.member, hexToBytes(g.entry));
    if (!entry) continue;
    const link = entry.identityLink && isIdentityFragment(entry.identityLink) ? entry.identityLink : undefined;
    out.set(getAddress(g.member), { ...(link ? { identityLink: link } : {}), ...(entry.name ? { name: entry.name } : {}) });
  }
  return out;
}

export { CLUB_PROFILE_LINKS_KEY, clubProfileLink, clubProfileLinks, rememberClubProfileLinks } from "../view/club-links.js";
