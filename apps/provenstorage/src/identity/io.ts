import type { IdentitySaved, IdentityV1, ResolvedIdentity } from "provenperson/edit";
import type { MyClubs } from "provenperson/clubs";
export { IDENTITY_INTENTS, IDENTITY_INTENTS_SPONSORED, IdentityBlocked } from "provenperson/edit";
export type { IdentitySaved };

/** Everything the /identity/ page needs from wallet, chain and storage. */
export interface IdentityIO {
  peek(): Promise<string | null>;
  /** Default sign-in: passkey / sponsored session when gasless is on, otherwise the injected wallet. */
  connect(): Promise<string>;
  /** Advanced: injected wallet. In gasless mode this still opens a sponsored session; the id is the payer address. */
  connectWallet?(): Promise<string>;
  /** Use a passkey already on this device or another authenticator. */
  connectPasskey?(kind: "saved" | "new" | "existing"): Promise<string>;
  load(address: string): Promise<ResolvedIdentity>;
  /** "Find all my Clubs": scan ProvenClub, cache coworkers (provenperson/clubs). */
  findClubs(address: string): Promise<MyClubs>;
  save(address: string, identity: IdentityV1, onStep: (step: string) => void): Promise<IdentitySaved>;
  /** UI hints for the connect card and save copy. */
  authMode?(): { sponsored: boolean; passkeyAvailable: boolean; hasSavedPasskey: boolean };
  /**
   * Club link: `…/person/?id=<account>&mk=<member key>#<identity link>` for a club admin to accept. Signs the member key
   * and (private profile) a year-long `FiPerson/identity` share; the link itself opens the profile, so give it only to admins.
   */
  clubLink?(address: string): Promise<string>;
  /** Open club-mates' profiles: my ProvenClubVault keys → their identity links (cached for every app on this site). */
  openClubProfiles?(address: string): Promise<{ opened: string[]; waiting: string[]; off: string[] }>;
  /** False when this network has no ProvenClub deployment yet. */
  clubsAvailable?(): boolean;
}
