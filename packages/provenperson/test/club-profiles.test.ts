import { describe, expect, it } from "vitest";
import { contentCid, type Storage } from "fil-folders";
import { createCredential, defaultGroupKeyId, deriveMemberKey, openCredential } from "fil-folders/private";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { bytesToHex, type Address } from "viem";
import {
  acceptClubMember,
  clubLinkUrl,
  clubProfileLink,
  clubProfilesFolder,
  encodeClubFolder,
  identityStorage,
  openClubProfiles,
  ownerIdentityShareFragment,
  parseClubLink,
  privateIdentityFetcher,
  readClubFolder,
  rememberClubProfileLinks,
} from "../src/private/index.js";
import { parseIdentity } from "../src/view/schema.js";
import { resolveIdentity } from "../src/view/resolve.js";

const memo = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
};

describe("club-gated ProvenPerson profiles", () => {
  it("a club member opens a private profile through ProvenClubVault; outsiders cannot", async () => {
    // Andy: private data set, profile sealed in FiPerson/identity.
    const andyOwner = privateKeyToAccount(generatePrivateKey()); // Keysmith owner (wallet or passkey-derived)
    const andyAccount = privateKeyToAccount(generatePrivateKey()).address; // ProvenPerson account (storage account)
    const pieces = new Map<string, Uint8Array>();
    const inner: Storage = {
      async put(data) {
        const bytes = data as Uint8Array;
        const pieceCid = await contentCid(bytes);
        pieces.set(pieceCid, bytes);
        return { pieceCid, size: bytes.byteLength };
      },
      async get(cid) {
        return pieces.get(cid)!;
      },
    };
    const session = generatePrivateKey();
    const { credential } = await createCredential({ wallet: andyOwner, sessionPrivateKey: session, chainId: 314159, groupKeyId: defaultGroupKeyId(andyOwner.address), expires: Math.floor(Date.now() / 1000) + 600 });
    const cred = await openCredential(session, credential);
    const profile = { v: 1, schema: "fil-identity/profile", address: andyAccount.toLowerCase(), displayName: "Andy Jackson", bio: "ProvenStorage", updatedAt: "2026-12-01T13:00:00Z" };
    const { pieceCid } = await identityStorage(inner, cred).put(new TextEncoder().encode(JSON.stringify(profile)));
    expect(parseIdentity(pieces.get(pieceCid)!)).toBeNull(); // the piece itself is ciphertext

    // Andy's club link: owner-signed identity share (outlives the session credential) + public member key.
    const andyMember = await deriveMemberKey(andyOwner, 314159);
    const fragment = await ownerIdentityShareFragment({ credential: cred, owner: andyOwner, chainId: 314159, network: "calibration", providers: ["https://sp.test"] });
    const link = parseClubLink(clubLinkUrl("https://cal.scionbase.ai/", { account: andyAccount, memberKey: { address: andyMember.address, wrapKey: andyMember.wrapKey }, identityFragment: fragment }))!;
    expect(link.account).toBe(andyAccount);
    expect(link.identityFragment).toBe(fragment);

    // Admin turns on profile sharing (setFolder) and accepts Andy and Bea (grant x2).
    const admin = privateKeyToAccount(generatePrivateKey());
    const adminMember = await deriveMemberKey(admin, 314159);
    const folder = readClubFolder(encodeClubFolder(clubProfilesFolder({ adminMemberKey: adminMember, chainId: 314159, clubId: 7n })), 7n)!;
    expect(folder).toBeTruthy();
    const bea = privateKeyToAccount(generatePrivateKey());
    const beaMember = await deriveMemberKey(bea, 314159);
    const vault: { member: Address; delivery: `0x${string}`; entry: `0x${string}` }[] = [];
    for (const [who, mk] of [[andyAccount, andyMember], [bea.address, beaMember]] as const) {
      const member = who === andyAccount ? link : { account: who, memberKey: { address: mk.address, wrapKey: mk.wrapKey }, identityFragment: "" };
      const { delivery, entry } = await acceptClubMember({ adminMemberKey: adminMember, folder, clubId: 7n, member });
      expect(delivery.byteLength).toBeLessThan(4096);
      expect(entry.byteLength).toBeLessThan(4096);
      vault.push({ member: who, delivery: bytesToHex(delivery), entry: bytesToHex(entry) });
    }
    // Ciphertext on chain: the fragment is not visible in the entry.
    expect(new TextDecoder().decode(Buffer.from(vault[0]!.entry.slice(2), "hex"))).not.toContain("v=pg1");

    // Bea re-derives her member key, opens the directory, and reads Andy's profile through Curio's gate.
    const opened = await openClubProfiles({ memberPrivateKey: (await deriveMemberKey(bea, 314159)).privateKey, me: bea.address, folder, directory: vault });
    expect(opened.get(andyAccount)?.identityLink).toBe(fragment);
    const kv = memo();
    rememberClubProfileLinks("Club 7", opened, kv);
    const got = clubProfileLink(andyAccount, kv)!;
    const curio = (async (url: RequestInfo | URL, init?: RequestInit) => {
      if (!new Headers(init?.headers).get("authorization")?.startsWith("FOC-Grant ")) return new Response("", { status: 401 });
      const body = pieces.get(String(url).split("/download/")[1]!);
      return body ? new Response(body as BodyInit) : new Response("", { status: 404 });
    }) as typeof fetch;
    const r = await resolveIdentity(andyAccount, { head: async () => ({ pieceCid: new TextEncoder().encode(pieceCid), version: 1n }), fetchPiece: privateIdentityFetcher(got, { fetchImpl: curio }), cache: null });
    expect(r.source).toBe("chain");
    expect(r.displayName).toBe("Andy Jackson");
    expect(r.bio).toBe("ProvenStorage");

    // An outsider with their own member key cannot open anyone's delivery, even with the whole vault.
    const eve = privateKeyToAccount(generatePrivateKey());
    const eveKey = await deriveMemberKey(eve, 314159);
    await expect(openClubProfiles({ memberPrivateKey: eveKey.privateKey, me: eve.address, folder, directory: vault })).rejects.toThrow(/No club key/);
    await expect(openClubProfiles({ memberPrivateKey: eveKey.privateKey, me: bea.address, folder, directory: vault })).rejects.toThrow();
    // Another admin's key cannot accept into a club whose sharing was set up by the first admin.
    const admin2 = await deriveMemberKey(privateKeyToAccount(generatePrivateKey()), 314159);
    await expect(acceptClubMember({ adminMemberKey: admin2, folder, clubId: 7n, member: link })).rejects.toThrow(/Another admin/);
  });
});
