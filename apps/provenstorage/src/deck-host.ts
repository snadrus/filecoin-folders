/**
 * ProvenStorage host for ProvenDeck (D6 live ProvenGrid embeds, D7 passkey signing).
 * The deck tab asks over BroadcastChannel `fifolders-ops`; this page answers with workbook
 * bytes and passkey signatures. Private keys stay in this tab.
 */
import type { Volume } from "fil-folders";
import { loadPasskey } from "./passkey.js";
import { bookFromGridBytes, isGridFile } from "./deck-grid.js";
import { passkeyPrivateSigner, unlockPasskeyOwner } from "./private/key-source.js";
import { PASSKEY_RP_ID } from "./provenconnect/protocol.js";
import { OPS_CHANNEL } from "./ops.js";

export interface DeckHostApp {
  viewVolume(): Volume | null;
}

const GRID_EXT = /\.(psgrid|figrid|tregrid|felanumio)$/i;

async function listGridFiles(volume: Volume, dir = "/"): Promise<{ path: string; name: string }[]> {
  const out: { path: string; name: string }[] = [];
  let entries;
  try {
    entries = await volume.ls(dir);
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (entry.type === "dir") {
      if (entry.path === "/.trash" || entry.path.startsWith("/.provenstorage")) continue;
      out.push(...(await listGridFiles(volume, entry.path)));
    } else if (isGridFile(entry.name) || GRID_EXT.test(entry.name)) {
      out.push({ path: entry.path, name: entry.name });
    }
  }
  return out;
}

export function installDeckHost(app: { volume: Volume | null; viewVolume?: () => Volume | null }): void {
  let channel: BroadcastChannel;
  try {
    channel = new BroadcastChannel(OPS_CHANNEL);
  } catch {
    return;
  }
  channel.onmessage = (event: MessageEvent) => {
    const data = event.data as { deckHost?: string; nonce?: string; path?: string; message?: string } | null;
    if (!data || typeof data.deckHost !== "string" || typeof data.nonce !== "string") return;
    void answer(app, channel, data);
  };
}

async function answer(
  app: { volume: Volume | null; viewVolume?: () => Volume | null },
  channel: BroadcastChannel,
  data: { deckHost?: string; nonce?: string; path?: string; message?: string },
): Promise<void> {
  const nonce = data.nonce ?? "";
  const volume = app.viewVolume?.() ?? app.volume;
  try {
    if (data.deckHost === "list-grids") {
      if (!volume) {
        channel.postMessage({ deckHost: "list-grids", nonce, books: [] });
        return;
      }
      const files = await listGridFiles(volume);
      const books = [];
      for (const file of files) {
        let sheets = ["Sheet1"];
        try {
          const book = bookFromGridBytes(await volume.get(file.path));
          if (book) sheets = book.sheets.map((sheet) => sheet.name);
        } catch {
          /* listing still names the file */
        }
        books.push({ bookId: file.path, path: file.path, title: file.name.replace(GRID_EXT, ""), sheets });
      }
      channel.postMessage({ deckHost: "list-grids", nonce, books });
      return;
    }
    if (data.deckHost === "read-grid") {
      if (!volume || !data.path) {
        channel.postMessage({ deckHost: "read-grid", nonce, book: null });
        return;
      }
      const book = bookFromGridBytes(await volume.get(data.path));
      channel.postMessage({ deckHost: "read-grid", nonce, book });
      return;
    }
    if (data.deckHost === "passkey-sign") {
      const stored = loadPasskey();
      if (!stored?.credentialId || !data.message) {
        channel.postMessage({ deckHost: "passkey-sign", nonce, error: "No passkey signer is available." });
        return;
      }
      const signer = await passkeyPrivateSigner({ credentialId: stored.credentialId, rpId: PASSKEY_RP_ID });
      const account = await unlockPasskeyOwner({ credentialId: stored.credentialId, rpId: PASSKEY_RP_ID });
      const signature = await account.signMessage({ message: data.message });
      channel.postMessage({ deckHost: "passkey-sign", nonce, address: signer.address, signature, name: "Passkey" });
    }
  } catch (error) {
    channel.postMessage({
      deckHost: data.deckHost,
      nonce,
      error: error instanceof Error ? error.message : "ProvenStorage host failed",
      books: [],
      book: null,
    });
  }
}
