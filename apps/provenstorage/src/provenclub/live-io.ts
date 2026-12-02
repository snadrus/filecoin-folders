import { walletWithPublicReads } from "../split-transport.js";
/** ProvenClub on chain via viem. Address from VITE_PROVENCLUB_ADDRESS_CALIBRATION (or a local anvil via VITE_PROVENCLUB_RPC + VITE_PROVENCLUB_CHAIN_ID). */
import { withTransientRetry } from "fil-folders";
import { createPublicClient, createWalletClient, custom, defineChain, getAddress, http, parseEventLogs, type Address, type Chain, type Hex } from "viem";
import { filecoin, filecoinCalibration } from "viem/chains";
import { withWalletIntent } from "../wallet-prompts.js";
import { TRECLUB_ABI } from "./abi.js";
import type { ClubView, RemovalBlob } from "./core.js";
import { REMOVE_ADMIN_PURPOSE, REMOVE_ADMIN_TYPES, domainOf } from "./core.js";
import { CLUB_INTENTS, type ClubIO } from "./io.js";
import { connectAccount, getProvider, peekAccount } from "./wallet.js";
import { CALIBRATION_TRECLUB_VAULT, TRECLUB_VAULT_ABI, readFolder, readGrants } from "provenperson/groups";
import { rpcEthCall } from "provenperson/clubs";
import { acceptClubMember, clubProfilesFolder, encodeClubFolder, parseClubLink, readClubFolder } from "provenperson/private";
import { deriveMemberKey, type MemberKey } from "fil-folders/private";
import { hexToBytes, toHex } from "viem";

const PAGE = 200n;

export function createLiveClubIO(address: Address, rpc?: string, chainId?: number, vaultAddress?: Address): ClubIO {
  const chain: Chain = rpc
    ? defineChain({ id: chainId ?? 31337, name: "Local", nativeCurrency: { name: "FIL", symbol: "FIL", decimals: 18 }, rpcUrls: { default: { http: [rpc] } } })
    : chainId === 314
      ? (filecoin as Chain)
      : (filecoinCalibration as Chain);
  const rpcUrl = rpc ?? (chainId === 314 ? "https://api.node.glif.io/rpc/v1" : "https://api.calibration.node.glif.io/rpc/v1");
  const client = createPublicClient({ chain, transport: withTransientRetry(http(rpcUrl)) });
  let me: Address | null = null;

  async function wallet() {
    const p = await getProvider();
    return createWalletClient({ account: me!, chain, transport: walletWithPublicReads(p, rpcUrl) });
  }
  async function write(intent: (typeof CLUB_INTENTS)[keyof typeof CLUB_INTENTS], functionName: string, args: unknown[]): Promise<Hex> {
    const { request } = await client.simulateContract({ address, abi: TRECLUB_ABI, functionName: functionName as never, args: args as never, account: me! });
    const w = await wallet();
    const hash = await withWalletIntent(intent, () => w.writeContract(request as never));
    const receipt = await client.waitForTransactionReceipt({ hash });
    if (receipt.status !== "success") throw new Error(`${intent.title} failed on chain`);
    return hash;
  }
  const vault = vaultAddress ?? (chain.id === 314159 ? (CALIBRATION_TRECLUB_VAULT as Address) : null);
  const call = rpcEthCall(rpcUrl);
  let memberKey: MemberKey | null = null;
  async function adminKey(): Promise<MemberKey> {
    if (memberKey) return memberKey;
    const w = await wallet();
    memberKey = await withWalletIntent(CLUB_INTENTS.memberKey, () => deriveMemberKey({ address: me!, signTypedData: (args: object) => w.signTypedData({ ...args, account: me! } as never) }, chain.id));
    return memberKey;
  }
  async function writeVault(intent: (typeof CLUB_INTENTS)[keyof typeof CLUB_INTENTS], functionName: "setFolder" | "grant", args: unknown[]): Promise<void> {
    if (!vault) throw new Error("Profile sharing is not on this network yet.");
    const { request } = await client.simulateContract({ address: vault, abi: TRECLUB_VAULT_ABI, functionName: functionName as never, args: args as never, account: me! });
    const w = await wallet();
    const hash = await withWalletIntent(intent, () => w.writeContract(request as never));
    const receipt = await client.waitForTransactionReceipt({ hash });
    if (receipt.status !== "success") throw new Error(`${intent.title} failed on chain`);
  }
  async function folderOf(c: ClubView) {
    if (!vault) return null;
    const f = await readFolder(c.id, { call, vault });
    return f ? readClubFolder(hexToBytes(f.descriptor), c.id) : null;
  }

  async function page(fn: "listMembers" | "listAdmins", id: bigint): Promise<Address[]> {
    const out: Address[] = [];
    for (let off = 0n; ; off += PAGE) {
      const got = (await client.readContract({ address, abi: TRECLUB_ABI, functionName: fn, args: [id, off, PAGE] })) as Address[];
      out.push(...got);
      if (BigInt(got.length) < PAGE) return out;
    }
  }
  async function getClub(id: bigint): Promise<ClubView> {
    const [name, , creator, , nonce] = (await client.readContract({ address, abi: TRECLUB_ABI, functionName: "getClub", args: [id] })) as [string, Hex, Address, bigint, bigint];
    const [members, admins] = await Promise.all([page("listMembers", id), page("listAdmins", id)]);
    return { id, name, creator, nonce, members, admins };
  }

  return {
    mode: "live",
    chainId: chain.id,
    contract: address,
    peek: async () => (me = await peekAccount()),
    connect: async () => (me = await connectAccount()),
    async listClubs(addr) {
      const ids = (await client.readContract({ address, abi: TRECLUB_ABI, functionName: "clubsOf", args: [addr, 0n, 1000n] })) as bigint[];
      return Promise.all([...ids].sort((a, b) => Number(a - b)).map(getClub));
    },
    getClub,
    async createClub(name) {
      const hash = await write(CLUB_INTENTS.create, "createClub", [name, "0x"]);
      const receipt = await client.getTransactionReceipt({ hash });
      const ev = parseEventLogs({ abi: TRECLUB_ABI, logs: receipt.logs, eventName: "ClubCreated" })[0] as unknown as { args: { clubId: bigint } };
      return ev.args.clubId;
    },
    addMember: async (id, who) => void (await write(CLUB_INTENTS.addMember, "addMember", [id, getAddress(who)])),
    removeMember: async (id, who) => void (await write(CLUB_INTENTS.removeMember, "removeMember", [id, getAddress(who)])),
    addAdmin: async (id, who) => void (await write(CLUB_INTENTS.addAdmin, "addAdmin", [id, getAddress(who)])),
    removeAdmin: async (id, who) => void (await write(CLUB_INTENTS.removeAdmin, "removeAdmin", [id, getAddress(who)])),
    async signRemoval(signer, c, target, deadline, step) {
      const w = await wallet();
      return withWalletIntent(step === 2 ? CLUB_INTENTS.sign2 : CLUB_INTENTS.sign1, () =>
        w.signTypedData({ account: signer, domain: domainOf(chain.id, address), types: REMOVE_ADMIN_TYPES, primaryType: "RemoveAdmin", message: { purpose: REMOVE_ADMIN_PURPOSE, clubId: c.id, target, nonce: c.nonce, deadline } }),
      );
    },
    async profileSharing(c) {
      if (!vault) return { on: false, accepted: [] };
      const folder = await folderOf(c);
      if (!folder) return { on: false, accepted: [] };
      const everyone = [...new Set([...c.members, ...c.admins].map((a) => getAddress(a)))];
      const grants = await readGrants(c.id, everyone, { call, vault });
      return { on: true, accepted: grants.filter((g) => g.entry !== "0x").map((g) => g.member) };
    },
    async turnOnProfiles(c) {
      const key = await adminKey();
      const descriptor = encodeClubFolder(clubProfilesFolder({ adminMemberKey: key, chainId: chain.id, clubId: c.id }));
      await writeVault(CLUB_INTENTS.profilesOn, "setFolder", [c.id, toHex(descriptor)]);
    },
    async acceptProfileLink(c, text) {
      const link = parseClubLink(text);
      if (!link) throw new Error("That is not a club link. Ask the member to copy it from their ProvenPerson page (Make my club link).");
      if (![...c.members, ...c.admins].some((a) => a.toLowerCase() === link.account.toLowerCase())) {
        throw new Error(`${link.account} is not in this club yet. Add them as a member first.`);
      }
      const folder = await folderOf(c);
      if (!folder) throw new Error("Turn on profile sharing first.");
      const { delivery, entry } = await acceptClubMember({ adminMemberKey: await adminKey(), folder, clubId: c.id, member: link });
      await writeVault(CLUB_INTENTS.acceptProfile, "grant", [c.id, link.account, link.memberKey!.address, toHex(delivery), toHex(entry)]);
      return link.account;
    },
    submitRemoval: async (blob: RemovalBlob, sig2: Hex) =>
      void (await write(CLUB_INTENTS.submit, "removeAdminWithSignatures", [BigInt(blob.clubId), blob.target, BigInt(blob.deadline), blob.sig1, sig2])),
  };
}
