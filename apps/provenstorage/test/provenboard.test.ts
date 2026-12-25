import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BOARD_EXT, BOARD_MIME, PROVENBOARD_DIR, blankBoard } from "../src/blank.js";
import { felKindOfPath } from "../src/fel-names.js";
import { appLink, felKind, guessMime } from "../src/model.js";
import { isBlankFelContent } from "../src/ops.js";
import { makeVolumeFileShare } from "../src/private/share-link.js";
import { describeShareUrl, pageLooksShared, shareKind } from "../src/shared-with-me.js";
import { ensureBoardPieceCid, installBoardHost } from "../src/board-host.js";
import { MemoryRegistry, contentCid, openVolume } from "fil-folders";
import { createCredential, defaultGroupKeyId, openCredential, createPrivateStorage, volumeGroup, volumeKeyFromGroupKey, Keysmith } from "fil-folders/private";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

vi.mock("../src/passkey.js", () => ({
  loadPasskey: () => ({ credentialId: "cred-1" }),
}));

vi.mock("../src/private/key-source.js", () => ({
  passkeyPrivateSigner: async () => ({ address: "0x1111111111111111111111111111111111111111" }),
  unlockPasskeyOwner: async () => ({
    signMessage: async ({ message }: { message: string }) => `0xsigned:${message.slice(0, 18)}`,
  }),
}));

describe("ProvenBoard file types", () => {
  it("recognizes .psboard, MIME, folder, and /provenboard/", () => {
    expect(BOARD_EXT).toBe(".psboard");
    expect(BOARD_MIME).toBe("application/vnd.felaboard+json");
    expect(PROVENBOARD_DIR).toBe("/ProvenBoard");
    expect(felKind("Sprint.psboard")).toBe("felaboard");
    expect(felKindOfPath("/ProvenBoard/Sprint.psboard")).toBe("felaboard");
    expect(guessMime("Sprint.psboard")).toBe("application/vnd.felaboard+json");
    expect(felKind("Notes.pspen")).toBe("felarumi");
    expect(felKind("Budget.psgrid")).toBe("felanumio");
    expect(felKind("Pitch.psdeck")).toBe("feladeck");
    expect(guessMime("Pitch.psdeck")).toBe("application/vnd.feladeck+json");
  });

  it("opens whiteboards at /provenboard/", () => {
    const link = appLink("felaboard", "bafy", "Sprint.psboard", {
      felarumi: "./provenpen/",
      felanumio: "./provengrid/",
      feladeck: "./provendeck/",
      felaboard: "./provenboard/",
    }, { href: "https://cal.scionbase.ai/", path: "/ProvenBoard/Sprint.psboard" });
    const url = new URL(link);
    expect(url.pathname).toBe("/provenboard/");
    expect(url.searchParams.get("fifolders")).toBe("1");
    expect(url.searchParams.get("name")).toBe("Sprint.psboard");
    expect(url.searchParams.get("path")).toBe("/ProvenBoard/Sprint.psboard");
  });

  it("writes a starter board ProvenBoard can parse", () => {
    const blank = blankBoard("Untitled board");
    expect(blank.type).toBe("board");
    expect(blank.objects).toEqual([]);
    expect(isBlankFelContent(JSON.stringify(blank))).toBe(false);
  });
});

describe("ProvenBoard shares", () => {
  it("classifies .psboard as Whiteboard for Shared with me", () => {
    expect(shareKind("Sprint.psboard")).toBe("Whiteboard");
    const href = "https://cal.scionbase.ai/provenboard/?name=Sprint.psboard#fp=secret";
    expect(pageLooksShared(href)).toBe(true);
    const share = describeShareUrl(href, 9);
    expect(share?.name).toBe("Sprint.psboard");
    expect(share?.kind).toBe("Whiteboard");
    expect(share?.url).toContain("#fp=secret");
  });
});

describe("ProvenBoard private links", () => {
  it("points a private .psboard share at /provenboard/#fp=", async () => {
    const owner = privateKeyToAccount(generatePrivateKey());
    const pieces = new Map<string, Uint8Array>();
    const inner = {
      async put(data: Uint8Array) {
        const pieceCid = await contentCid(data);
        pieces.set(pieceCid, data);
        return { pieceCid, size: data.byteLength };
      },
      async get(cid: string) {
        return pieces.get(cid)!;
      },
    };
    const sessionKey = generatePrivateKey();
    const { credential } = await createCredential({
      wallet: owner,
      sessionPrivateKey: sessionKey,
      chainId: 314159,
      groupKeyId: defaultGroupKeyId(owner.address),
      expires: Math.floor(Date.now() / 1000) + 3600,
    });
    const cred = await openCredential(sessionKey, credential);
    const storage = createPrivateStorage(inner as never, {
      target: Keysmith.writeTarget(Keysmith.grantDescriptor(cred.ref, "groupKey"), cred.groupKey, volumeGroup("v")),
      readKey: cred.groupKey,
    });
    const volume = await openVolume({
      storage,
      registry: new MemoryRegistry(owner.address),
      owner: owner.address,
      name: "v",
      encryption: { key: await volumeKeyFromGroupKey(cred.groupKey), perFileKeys: true },
    });
    await volume.put("/ProvenBoard/Sprint.psboard", new TextEncoder().encode(JSON.stringify(blankBoard("Sprint"))), { mime: BOARD_MIME });
    const link = new URL(await makeVolumeFileShare({
      volume,
      credential: cred,
      labels: storage.labels,
      storage,
      providers: ["https://sp.example"],
      chain: "calibration",
      chainId: 314159,
      path: "/ProvenBoard/Sprint.psboard",
      base: "https://app.example/",
    }));
    expect(link.pathname).toBe("/provenboard/");
    expect(link.hash.startsWith("#fp=")).toBe(true);
    expect(link.searchParams.get("name")).toBe("Sprint.psboard");
  });
});

describe("ProvenBoard host bridge", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("uploads board bytes and returns a pieceCid before freeze signing", async () => {
    const owner = privateKeyToAccount(generatePrivateKey());
    const volume = await openVolume({
      storage: {
        async put(data: Uint8Array) {
          const pieceCid = await contentCid(data);
          return { pieceCid, size: data.byteLength };
        },
        async get() {
          throw new Error("unused");
        },
      } as never,
      registry: new MemoryRegistry(owner.address),
      owner: owner.address,
      name: "v",
    });
    const bytes = new TextEncoder().encode(JSON.stringify(blankBoard("Sprint")));
    const pieceCid = await ensureBoardPieceCid(volume, { path: "/ProvenBoard/Sprint.psboard", bytes });
    expect(pieceCid.length).toBeGreaterThan(8);
    expect(await volume.stat("/ProvenBoard/Sprint.psboard")).toMatchObject({ pieceCid });
    const again = await ensureBoardPieceCid(volume, { path: "/ProvenBoard/Sprint.psboard", bytes });
    expect(again).toBe(pieceCid);
  });

  it("answers ensure-board, passkey-address, and passkey-sign on fifolders-ops", async () => {
    const owner = privateKeyToAccount(generatePrivateKey());
    const pieces = new Map<string, Uint8Array>();
    const volume = await openVolume({
      storage: {
        async put(data: Uint8Array) {
          const pieceCid = await contentCid(data);
          pieces.set(pieceCid, data);
          return { pieceCid, size: data.byteLength };
        },
        async get(cid: string) {
          return pieces.get(cid)!;
        },
      } as never,
      registry: new MemoryRegistry(owner.address),
      owner: owner.address,
      name: "v",
    });
    installBoardHost({ volume, viewVolume: () => volume });
    const channel = new BroadcastChannel("fifolders-ops");
    const ask = (payload: Record<string, unknown>) =>
      new Promise<Record<string, unknown>>((resolve, reject) => {
        const nonce = String(payload.nonce);
        const timer = window.setTimeout(() => reject(new Error("host timeout")), 4000);
        const onMsg = (event: MessageEvent) => {
          const data = event.data as Record<string, unknown> | null;
          if (!data || data.nonce !== nonce || data.boardHost !== payload.boardHost) return;
          window.clearTimeout(timer);
          channel.removeEventListener("message", onMsg);
          resolve(data);
        };
        channel.addEventListener("message", onMsg);
        channel.postMessage(payload);
      });

    const bytes = new TextEncoder().encode(JSON.stringify(blankBoard("Sprint")));
    const uploaded = await ask({ boardHost: "ensure-board", nonce: "n1", path: "/ProvenBoard/Sprint.psboard", bytes });
    expect(typeof uploaded.pieceCid).toBe("string");
    expect(String(uploaded.pieceCid).length).toBeGreaterThan(8);
    expect(uploaded.error).toBeUndefined();

    const address = await ask({ boardHost: "passkey-address", nonce: "n2" });
    expect(address.address).toBe("0x1111111111111111111111111111111111111111");
    expect(address.name).toBe("Passkey");

    const signed = await ask({
      boardHost: "passkey-sign",
      nonce: "n3",
      message: "ProvenBoard freeze\nsha256:abc\npieceCid:bafy\npurpose:Freeze this board design\nsigner:0x1111111111111111111111111111111111111111\ntimestamp:1",
    });
    expect(signed.signature).toBe("0xsigned:ProvenBoard freeze");
    expect(signed.address).toBe("0x1111111111111111111111111111111111111111");
    expect(signed.name).toBe("Passkey");
    channel.close();
  });

  it("matches ProvenBoard BroadcastChannel op names in the host scripts", () => {
    const host = readFileSync(resolve(import.meta.dirname, "../src/board-host.ts"), "utf8");
    const page = readFileSync(resolve(import.meta.dirname, "../public/provenboard-host.js"), "utf8");
    expect(host).toContain('boardHost === "ensure-board"');
    expect(host).toContain('boardHost === "passkey-address"');
    expect(host).toContain('boardHost === "passkey-sign"');
    expect(host).toContain("PASSKEY_RP_ID");
    expect(page).toContain('boardHost: "ensure-board"');
    expect(page).toContain('boardHost: "passkey-address"');
    expect(page).toContain('boardHost: "passkey-sign"');
    expect(page).toContain("__boardHost");
    expect(page).toContain("ensureBoardPieceCid");
    expect(page).toContain("signPasskeyMessage");
  });
});

describe("Pages staging for ProvenBoard", () => {
  it("pins collab-edit and asserts /provenboard/ in the Pages dist check", () => {
    const root = resolve(import.meta.dirname, "../../..");
    const pages = readFileSync(resolve(root, ".github/workflows/pages.yml"), "utf8");
    const stage = readFileSync(resolve(root, "scripts/stage-editors.mjs"), "utf8");
    const verify = readFileSync(resolve(root, "scripts/verify-pages-dist.mjs"), "utf8");
    expect(pages).toContain("7bc9fb7f9f49207ef50885ba9e2d407caecfed35");
    expect(stage).toContain("provenboard");
    expect(stage).toContain("provenboard-host.js");
    expect(verify).toContain("/provenboard/");
    expect(verify).toContain("provenboard-host.js");
    expect(verify).toContain("blankBoard");
  });
});
