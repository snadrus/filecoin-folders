/**
 * ProvenStorage host for ProvenSign: unsigned-base piece CIDs (O2) and passkey signing.
 * The PDF tab asks over BroadcastChannel `fifolders-ops`; private keys stay in this tab.
 */
import type { Volume } from "fil-folders";
import { loadPasskey } from "./passkey.js";
import { passkeyPrivateSigner, unlockPasskeyOwner } from "./private/key-source.js";
import { PASSKEY_RP_ID } from "./provenconnect/protocol.js";
import { OPS_CHANNEL } from "./ops.js";
import { PDF_MIME } from "./pdf-save.js";

const BASE_DIR = "/.provenstorage/pdf-base";

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false;
  for (let i = 0; i < a.byteLength; i += 1) if (a[i] !== b[i]) return false;
  return true;
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes.slice());
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function asBytes(value: unknown): Uint8Array | null {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (Array.isArray(value)) return Uint8Array.from(value as number[]);
  return null;
}

export async function ensurePdfBasePieceCid(
  volume: Volume,
  input: { path?: string; bytes: Uint8Array },
): Promise<string> {
  if (input.path) {
    try {
      const current = await volume.get(input.path);
      const stat = await volume.stat(input.path);
      if (stat.pieceCid && sameBytes(current, input.bytes)) return stat.pieceCid;
    } catch {
      /* the visible file may already be an annotated version */
    }
  }
  const hash = await sha256Hex(input.bytes);
  const hidden = `${BASE_DIR}/${hash}.pdf`;
  try {
    const stat = await volume.stat(hidden);
    if (stat.pieceCid) return stat.pieceCid;
  } catch {
    /* first upload of this unsigned base */
  }
  const stat = await volume.tx(async (draft) => {
    await draft.mkdir("/.provenstorage");
    await draft.mkdir(BASE_DIR);
    return draft.put(hidden, input.bytes, { mime: PDF_MIME });
  });
  if (stat.pieceCid) return stat.pieceCid;
  return (await volume.stat(hidden)).pieceCid || "";
}

export function installPdfHost(app: { volume: Volume | null; viewVolume?: () => Volume | null }): void {
  let channel: BroadcastChannel;
  try {
    channel = new BroadcastChannel(OPS_CHANNEL);
  } catch {
    return;
  }
  channel.onmessage = (event: MessageEvent) => {
    const data = event.data as {
      pdfHost?: string;
      nonce?: string;
      path?: string;
      message?: string;
      bytes?: unknown;
    } | null;
    if (!data || typeof data.pdfHost !== "string" || typeof data.nonce !== "string") return;
    void answer(app, channel, data);
  };
}

async function answer(
  app: { volume: Volume | null; viewVolume?: () => Volume | null },
  channel: BroadcastChannel,
  data: { pdfHost?: string; nonce?: string; path?: string; message?: string; bytes?: unknown },
): Promise<void> {
  const nonce = data.nonce ?? "";
  const volume = app.viewVolume?.() ?? app.volume;
  try {
    if (data.pdfHost === "ensure-base") {
      const bytes = asBytes(data.bytes);
      if (!volume || !bytes?.length) {
        channel.postMessage({ pdfHost: "ensure-base", nonce, error: "No PDF bytes to upload." });
        return;
      }
      const pieceCid = await ensurePdfBasePieceCid(volume, { path: data.path, bytes });
      if (!pieceCid) {
        channel.postMessage({ pdfHost: "ensure-base", nonce, error: "Could not record the unsigned PDF piece CID." });
        return;
      }
      channel.postMessage({ pdfHost: "ensure-base", nonce, pieceCid });
      return;
    }
    if (data.pdfHost === "passkey-address") {
      const stored = loadPasskey();
      if (!stored?.credentialId) {
        channel.postMessage({ pdfHost: "passkey-address", nonce, error: "No passkey signer is available." });
        return;
      }
      const signer = await passkeyPrivateSigner({ credentialId: stored.credentialId, rpId: PASSKEY_RP_ID });
      channel.postMessage({ pdfHost: "passkey-address", nonce, address: signer.address, name: "Passkey" });
      return;
    }
    if (data.pdfHost === "passkey-sign") {
      const stored = loadPasskey();
      if (!stored?.credentialId || !data.message) {
        channel.postMessage({ pdfHost: "passkey-sign", nonce, error: "No passkey signer is available." });
        return;
      }
      const signer = await passkeyPrivateSigner({ credentialId: stored.credentialId, rpId: PASSKEY_RP_ID });
      const account = await unlockPasskeyOwner({ credentialId: stored.credentialId, rpId: PASSKEY_RP_ID });
      const signature = await account.signMessage({ message: data.message });
      channel.postMessage({ pdfHost: "passkey-sign", nonce, address: signer.address, signature, name: "Passkey" });
    }
  } catch (error) {
    channel.postMessage({
      pdfHost: data.pdfHost,
      nonce,
      error: error instanceof Error ? error.message : "ProvenStorage host failed",
    });
  }
}
