/**
 * ProvenStorage host for ProvenBoard: upload-first freeze piece CIDs (O3) and passkey signing (D6).
 * The board tab asks over BroadcastChannel `fifolders-ops`; private keys stay in this tab.
 */
import type { Volume } from "fil-folders";
import { BOARD_MIME, PROVENBOARD_DIR } from "./blank.js";
import { loadPasskey } from "./passkey.js";
import { passkeyPrivateSigner, unlockPasskeyOwner } from "./private/key-source.js";
import { PASSKEY_RP_ID } from "./provenconnect/protocol.js";
import { OPS_CHANNEL } from "./ops.js";

const FREEZE_DIR = "/.provenstorage/board-freeze";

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
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  if (Array.isArray(value)) return Uint8Array.from(value as number[]);
  return null;
}

function boardPath(path: string | undefined): string {
  const clean = (path || "").trim();
  if (clean.toLowerCase().endsWith(".psboard")) return clean.startsWith("/") ? clean : `/${clean}`;
  return "";
}

/** Save `.psboard` bytes and return the Filecoin piece CID ProvenBoard records before freeze signing. */
export async function ensureBoardPieceCid(
  volume: Volume,
  input: { path?: string; bytes: Uint8Array },
): Promise<string> {
  const visible = boardPath(input.path);
  if (visible) {
    try {
      const current = await volume.get(visible);
      const stat = await volume.stat(visible);
      if (stat.pieceCid && sameBytes(current, input.bytes)) return stat.pieceCid;
    } catch {
      /* first save of this board, or the live bytes differ from the freeze snapshot */
    }
    const parent = visible.slice(0, visible.lastIndexOf("/")) || "/";
    const stat = await volume.tx(async (draft) => {
      if (parent !== "/") await draft.mkdir(parent);
      else await draft.mkdir(PROVENBOARD_DIR);
      return draft.put(visible, input.bytes, { mime: BOARD_MIME });
    });
    if (stat.pieceCid) return stat.pieceCid;
    return (await volume.stat(visible)).pieceCid || "";
  }
  const hash = await sha256Hex(input.bytes);
  const hidden = `${FREEZE_DIR}/${hash}.psboard`;
  try {
    const stat = await volume.stat(hidden);
    if (stat.pieceCid) return stat.pieceCid;
  } catch {
    /* first upload of this freeze snapshot */
  }
  const stat = await volume.tx(async (draft) => {
    await draft.mkdir("/.provenstorage");
    await draft.mkdir(FREEZE_DIR);
    return draft.put(hidden, input.bytes, { mime: BOARD_MIME });
  });
  if (stat.pieceCid) return stat.pieceCid;
  return (await volume.stat(hidden)).pieceCid || "";
}

export function installBoardHost(app: { volume: Volume | null; viewVolume?: () => Volume | null }): void {
  let channel: BroadcastChannel;
  try {
    channel = new BroadcastChannel(OPS_CHANNEL);
  } catch {
    return;
  }
  channel.onmessage = (event: MessageEvent) => {
    const data = event.data as {
      boardHost?: string;
      nonce?: string;
      path?: string;
      message?: string;
      bytes?: unknown;
    } | null;
    if (!data || typeof data.boardHost !== "string" || typeof data.nonce !== "string") return;
    void answer(app, channel, data);
  };
}

async function answer(
  app: { volume: Volume | null; viewVolume?: () => Volume | null },
  channel: BroadcastChannel,
  data: { boardHost?: string; nonce?: string; path?: string; message?: string; bytes?: unknown },
): Promise<void> {
  const nonce = data.nonce ?? "";
  const volume = app.viewVolume?.() ?? app.volume;
  try {
    if (data.boardHost === "ensure-board") {
      const bytes = asBytes(data.bytes);
      if (!volume || !bytes?.length) {
        channel.postMessage({ boardHost: "ensure-board", nonce, error: "No board bytes to upload." });
        return;
      }
      const pieceCid = await ensureBoardPieceCid(volume, { path: data.path, bytes });
      if (!pieceCid) {
        channel.postMessage({ boardHost: "ensure-board", nonce, error: "Could not record the board piece CID." });
        return;
      }
      channel.postMessage({ boardHost: "ensure-board", nonce, pieceCid });
      return;
    }
    if (data.boardHost === "passkey-address") {
      const stored = loadPasskey();
      if (!stored?.credentialId) {
        channel.postMessage({ boardHost: "passkey-address", nonce, error: "No passkey signer is available." });
        return;
      }
      const signer = await passkeyPrivateSigner({ credentialId: stored.credentialId, rpId: PASSKEY_RP_ID });
      channel.postMessage({ boardHost: "passkey-address", nonce, address: signer.address, name: "Passkey" });
      return;
    }
    if (data.boardHost === "passkey-sign") {
      const stored = loadPasskey();
      if (!stored?.credentialId || !data.message) {
        channel.postMessage({ boardHost: "passkey-sign", nonce, error: "No passkey signer is available." });
        return;
      }
      const signer = await passkeyPrivateSigner({ credentialId: stored.credentialId, rpId: PASSKEY_RP_ID });
      const account = await unlockPasskeyOwner({ credentialId: stored.credentialId, rpId: PASSKEY_RP_ID });
      const signature = await account.signMessage({ message: data.message });
      channel.postMessage({ boardHost: "passkey-sign", nonce, address: signer.address, signature, name: "Passkey" });
    }
  } catch (error) {
    channel.postMessage({
      boardHost: data.boardHost,
      nonce,
      error: error instanceof Error ? error.message : "ProvenStorage host failed",
    });
  }
}
