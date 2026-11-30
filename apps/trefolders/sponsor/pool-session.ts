/** Encrypt a warm-pool session private key for Durable Object storage. Never log the plaintext. */
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { keccak256, stringToHex, type Hex, type Address } from "viem";

const WRAP_INFO = "fifolders-pool-session-v1";

export type WrappedPoolSession = {
  address: Address;
  expiry: string;
  /** AES-GCM ciphertext (iv || ciphertext+tag), hex. */
  enc?: Hex;
  /** "parked" = prepareSession sent; "skr" = login landed on an upgraded account. */
  installed?: "parked" | "skr";
};

function hexToBytes(hex: string): Uint8Array {
  const h = hex.startsWith("0x") ? hex.slice(2) : hex;
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function bytesToHex(bytes: Uint8Array): Hex {
  return `0x${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}` as Hex;
}

async function wrapKey(sponsorKey: Hex): Promise<CryptoKey> {
  const raw = hexToBytes(keccak256(stringToHex(`${WRAP_INFO}:${sponsorKey}`)));
  const copy = new Uint8Array(raw);
  return crypto.subtle.importKey("raw", copy, "AES-GCM", false, ["encrypt", "decrypt"]);
}

export async function wrapPoolSessionKey(sponsorKey: Hex, privateKey: Hex, expiry: string): Promise<WrappedPoolSession> {
  const address = privateKeyToAccount(privateKey).address;
  const key = await wrapKey(sponsorKey);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new Uint8Array(hexToBytes(privateKey))));
  const enc = new Uint8Array(iv.length + cipher.length);
  enc.set(iv, 0);
  enc.set(cipher, iv.length);
  return { address, expiry, enc: bytesToHex(enc) };
}

export async function unwrapPoolSessionKey(sponsorKey: Hex, enc: Hex): Promise<Hex> {
  const packed = hexToBytes(enc);
  if (packed.length < 13) throw new Error("invalid wrapped session");
  const iv = packed.slice(0, 12);
  const data = packed.slice(12);
  const key = await wrapKey(sponsorKey);
  const plain = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: new Uint8Array(iv) }, key, new Uint8Array(data)));
  return bytesToHex(plain);
}

export async function generateWrappedPoolSession(sponsorKey: Hex, expiry: string): Promise<WrappedPoolSession> {
  return wrapPoolSessionKey(sponsorKey, generatePrivateKey(), expiry);
}

/** True if a serialized state blob appears to contain a raw 32-byte private key field (tests). */
export function looksLikeRawPrivateKeyJson(json: string): boolean {
  return /"privateKey"\s*:\s*"0x[0-9a-fA-F]{64}"/.test(json);
}
