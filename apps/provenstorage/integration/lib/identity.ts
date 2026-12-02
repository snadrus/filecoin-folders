// Test identities that talk to the sponsor and sign account Executes: an EOA owner, a software passkey (P-256,
// WebAuthn-shaped assertions verified on chain by LockedWebAuthn), and a browser session key.
import { createHash, randomBytes } from "node:crypto";
import { p256 } from "@noble/curves/p256";
import { bytesToHex, hashTypedData, type Address, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { EXECUTE_TYPES, encodeContractAssertion, executeDomain, sponsorRequestTyped, type PasskeyAssertion } from "./client.js";

export type Typed = { domain: Record<string, unknown>; types: Record<string, readonly { name: string; type: string }[]>; primaryType: string; message: Record<string, unknown> };

export interface TestIdentity {
  kind: "eoa" | "passkey" | "session";
  /** Sponsor request auth (`auth` field of POST bodies). */
  auth(chainId: number, action: string, body: Record<string, unknown>): Promise<Record<string, unknown>>;
  /** Signature bytes for LockedSignerAccount.execute. */
  signExecute(typed: Typed): Promise<Hex>;
}

const requestTyped = (chainId: number, action: string, body: Record<string, unknown>) => sponsorRequestTyped(chainId, action, body);

export function eoaIdentity(key: Hex = generatePrivateKey()): TestIdentity & { address: Address; key: Hex } {
  const account = privateKeyToAccount(key);
  return {
    kind: "eoa",
    key,
    address: account.address,
    async auth(chainId, action, body) {
      const typed = requestTyped(chainId, action, body);
      return { kind: "eoa", address: account.address, issuedAt: typed.message.issuedAt.toString(), signature: await account.signTypedData(typed as never) };
    },
    signExecute: (typed) => account.signTypedData(typed as never),
  };
}

export function sessionIdentity(accountAddress: Address, key: Hex = generatePrivateKey()): TestIdentity & { address: Address; key: Hex } {
  const local = privateKeyToAccount(key);
  return {
    kind: "session",
    key,
    address: local.address,
    async auth(chainId, action, body) {
      const typed = requestTyped(chainId, action, body);
      return { kind: "session", account: accountAddress, key: local.address, issuedAt: typed.message.issuedAt.toString(), signature: await local.signTypedData(typed as never) };
    },
    signExecute: (typed) => local.signTypedData(typed as never),
  };
}

const b64url = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64url");

/** Software passkey: same assertion shape a browser returns (low-s r||s, clientDataJSON with the challenge). */
export function passkeyIdentity(): TestIdentity & { x: Hex; y: Hex; credentialId: string; assertions: number } {
  const secret = p256.utils.randomPrivateKey();
  const point = p256.getPublicKey(secret, false);
  const x = bytesToHex(point.slice(1, 33));
  const y = bytesToHex(point.slice(33, 65));
  const credentialId = b64url(randomBytes(16));
  const state = { assertions: 0 };
  const assert = (challenge: Hex): PasskeyAssertion => {
    state.assertions += 1;
    const authenticatorData = new Uint8Array(37);
    authenticatorData.set(createHash("sha256").update("scionbase.ai").digest(), 0);
    authenticatorData[32] = 0x05; // UP | UV
    const clientDataJSON = JSON.stringify({ type: "webauthn.get", challenge: b64url(Buffer.from(challenge.slice(2), "hex")), origin: "https://provenstorage.scionbase.ai", crossOrigin: false });
    const message = Buffer.concat([authenticatorData, createHash("sha256").update(clientDataJSON).digest()]);
    const digest = createHash("sha256").update(message).digest();
    const sig = p256.sign(digest, secret, { lowS: true, prehash: false });
    return { authenticatorData: bytesToHex(authenticatorData), clientDataJSON, signature: `0x${sig.r.toString(16).padStart(64, "0")}${sig.s.toString(16).padStart(64, "0")}` as Hex };
  };
  return {
    kind: "passkey",
    x,
    y,
    credentialId,
    get assertions() {
      return state.assertions;
    },
    async auth(chainId, action, body) {
      const typed = requestTyped(chainId, action, body);
      return { kind: "passkey", x, y, credentialId, issuedAt: typed.message.issuedAt.toString(), ...assert(hashTypedData(typed as never)) };
    },
    async signExecute(typed) {
      return encodeContractAssertion(assert(hashTypedData(typed as never)));
    },
  };
}

export function executeTyped(chainId: number, account: Address, message: { target: Address; value: bigint; data: Hex; nonce: bigint; deadline: bigint }): Typed {
  return { domain: executeDomain(chainId, account), types: EXECUTE_TYPES as never, primaryType: "Execute", message };
}
