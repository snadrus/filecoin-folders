import type { Address, Hex } from "viem";
import type { ClubView, RemovalBlob } from "./core.js";

/** Everything /provenclub/ needs from wallet + chain. Mock (in-memory) and live (viem + ProvenClub contract) implement it. */
export interface ClubIO {
  /** "mock" when no ProvenClub contract address is configured. */
  mode: "mock" | "live";
  chainId: number;
  contract: Address;
  connect(): Promise<Address>;
  peek(): Promise<Address | null>;
  listClubs(me: Address): Promise<ClubView[]>;
  getClub(id: bigint): Promise<ClubView>;
  createClub(name: string): Promise<bigint>;
  addMember(id: bigint, who: Address): Promise<void>;
  removeMember(id: bigint, who: Address): Promise<void>;
  addAdmin(id: bigint, who: Address): Promise<void>;
  removeAdmin(id: bigint, who: Address): Promise<void>;
  /** Step 1/2: EIP-712 RemoveAdmin signature by the connected admin. Free. */
  signRemoval(me: Address, club: ClubView, target: Address, deadline: bigint, step: 1 | 2): Promise<Hex>;
  /** Submit removeAdminWithSignatures with both signatures (gas). */
  submitRemoval(blob: RemovalBlob, sig2: Hex): Promise<void>;
  /** Club-shared profiles (ProvenClubVault): is sharing on, did I set it up, and who has been accepted. */
  profileSharing?(club: ClubView): Promise<ProfileSharing>;
  /** Admin: turn on profile sharing (one free signature for your member key, then TreClubVault.setFolder, gas). */
  turnOnProfiles?(club: ClubView): Promise<void>;
  /** Admin: accept a member's club link (free signature, then ProvenClubVault.grant, gas). Returns the member account. */
  acceptProfileLink?(club: ClubView, link: string): Promise<Address>;
}

export interface ProfileSharing {
  on: boolean;
  /** Accepted accounts (a key and directory entry stored in ProvenClubVault). */
  accepted: Address[];
}

/** Labeled costs shown in every wallet toast (estimates on Calibration). */
export const CLUB_INTENTS = {
  create: { title: "Create club", purpose: "you become its first admin and member", cost: "gas ~0.02 FIL" },
  addMember: { title: "Add member", cost: "gas ~0.01 FIL" },
  removeMember: { title: "Remove member", cost: "gas ~0.01 FIL" },
  addAdmin: { title: "Add admin", cost: "gas ~0.01 FIL" },
  removeAdmin: { title: "Remove admin", cost: "gas ~0.01 FIL" },
  sign1: { title: "Sign admin removal (step 1 of 2)", purpose: "a second admin must co-sign", cost: "free signature" },
  sign2: { title: "Co-sign admin removal (step 2 of 2)", cost: "free signature" },
  submit: { title: "Submit admin removal", purpose: "send both signatures on chain", cost: "gas ~0.01 FIL" },
  memberKey: { title: "Make your club key", purpose: "the club's profile key is derived from it; the same signature re-makes it", cost: "free signature" },
  profilesOn: { title: "Turn on profile sharing", purpose: "members you accept can see each other's ProvenPerson profiles", cost: "gas ~0.01 FIL" },
  acceptProfile: { title: "Accept club link", purpose: "stores the club key for this member, encrypted to them, and their profile link, encrypted to the club", cost: "gas ~0.02 FIL" },
} as const;
