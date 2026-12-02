/** Live backend for the libProven connector: reuses the drive's sign-in, volume, passkey and ProvenPerson/ProvenClub code. */
import { calibration, mainnet } from "@filoz/synapse-core/chains";
import { getAddress, type Hex } from "viem";
import { loadPasskey, passkeyAssert, registryConfig, type ChainChoice } from "@provenstorage/sponsored-client";
import { cachedIdentity } from "provenperson/view";
import { personIconUrl } from "provenperson/people";
import { CALIBRATION_TRECLUB, type MyClubs } from "provenperson/clubs";
import { CALIBRATION_TRECLUB_VAULT } from "provenperson/groups";
import { isUsableAccountAddress } from "../boot-owner.js";
import { createLiveIdentityIO } from "../identity/live-io.js";
import { createLiveOnboarding } from "../live-onboarding.js";
import { readNetworkPreference } from "../network.js";
import { canEnter } from "../onboarding-logic.js";
import { storedVolumeName, type Session } from "../session.js";
import type { ConnectorBackend, SignedIn } from "./connector.js";

export function createLiveBackend(): ConnectorBackend {
  const choice: ChainChoice = readNetworkPreference();
  const chain = choice === "mainnet" ? mainnet : calibration;
  const io = createLiveOnboarding();
  const identity = createLiveIdentityIO(choice);
  let opening: Promise<Session> | null = null;
  let clubs: Promise<MyClubs> | null = null;
  let me: SignedIn | null = null;

  function session(): Promise<Session> {
    opening ??= io.enter({ chain: choice, volumeName: storedVolumeName(), encrypt: false }).catch((error) => {
      opening = null;
      throw error;
    });
    return opening;
  }

  function myClubs(account: Hex): Promise<MyClubs> {
    clubs ??= identity.findClubs(account).catch((error) => {
      clubs = null;
      throw error;
    });
    return clubs;
  }

  return {
    async signedIn() {
      if (!(await io.silent(choice))) return null;
      const panel = await io.snapshot({ chain: choice, volumeName: storedVolumeName() });
      if (!isUsableAccountAddress(panel.address) || !canEnter(panel)) return null;
      me = { account: getAddress(panel.address) as Hex, chainId: chain.id, chain: choice };
      return me;
    },
    warm() {
      // After consent: open the folders now so the first tree call is quick (private folders ask the passkey once per window).
      void session().catch(() => undefined);
    },
    async list(absolute) {
      const { volume } = await session();
      const entries = await volume.ls(absolute);
      return entries.map((entry) => ({ name: entry.name, type: entry.type, ...(entry.type === "file" ? { size: entry.size } : {}), ...(entry.mime ? { mime: entry.mime } : {}), ...(entry.mtime ? { modified: entry.mtime } : {}) }));
    },
    async open(absolute) {
      const { volume } = await session();
      const stat = await volume.stat(absolute);
      if (stat.type !== "file") throw new Error("Not a file.");
      return { bytes: await volume.get(absolute), ...(stat.mime ? { mime: stat.mime } : {}) };
    },
    async save(absolute, bytes, mime) {
      const { volume } = await session();
      // Same path as a ProvenPen save: one tx (parents + file), then wait for the commit to settle.
      const stat = await volume.tx((draft) => draft.put(absolute, bytes, { mime: mime || "application/octet-stream" }));
      await volume.settled();
      return { size: stat.size, ...(stat.pieceCid ? { pieceCid: stat.pieceCid } : {}) };
    },
    async passkeySign(challenge) {
      const passkey = loadPasskey();
      if (!passkey) throw new Error("Signing needs a passkey sign-in. Wallet sign-ins are not supported by the connector yet.");
      const assertion = await passkeyAssert(passkey.credentialId, challenge);
      return { passkey: { credentialId: passkey.credentialId, x: passkey.x, y: passkey.y }, ...assertion };
    },
    async profile(account) {
      const resolved = await identity.load(account);
      return {
        address: account,
        name: resolved.displayName,
        ...(resolved.bio ? { bio: resolved.bio } : {}),
        avatarUrl: personIconUrl(account),
        hasIdentity: resolved.source !== "guest",
      };
    },
    async orgs(account) {
      const found = await myClubs(account);
      return found.clubs.map((club) => ({ id: club.id, name: club.name, role: club.role, memberCount: new Set([...club.members, ...club.admins].map((a) => a.toLowerCase())).size }));
    },
    async members(account, orgId) {
      const found = await myClubs(account);
      const club = found.clubs.find((item) => item.id === orgId);
      if (!club) throw Object.assign(new Error("not found: organization"), { name: "NotFoundError" });
      const admins = new Set(club.admins.map((a) => a.toLowerCase()));
      const everyone = [...new Set([...club.members, ...club.admins].map((a) => a.toLowerCase()))].sort();
      return everyone.map((address) => ({ address: getAddress(address) as Hex, name: cachedIdentity(address).displayName, role: admins.has(address) ? "admin" as const : "member" as const }));
    },
    protectedContracts() {
      // USDFC, Filecoin Pay, FWSS, SessionKeyRegistry, … (every contract the chain config knows) plus our own.
      const list: string[] = Object.values(chain.contracts as Record<string, { address?: string }>).map((contract) => contract?.address).filter((address): address is string => typeof address === "string");
      list.push(registryConfig(choice).address);
      if (me) list.push(me.account);
      if (choice === "calibration") list.push(CALIBRATION_TRECLUB, CALIBRATION_TRECLUB_VAULT);
      const env = import.meta.env as Record<string, string | undefined>;
      for (const key of ["VITE_PROVENCLUB_ADDRESS_MAINNET", "VITE_PROVENCLUB_VAULT_ADDRESS_MAINNET"]) if (env[key]) list.push(env[key]!);
      return list;
    },
  };
}
