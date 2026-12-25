import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { blankDeck, felFileName, templateById, templateBytes } from "../src/blank.js";
import { bookFromGridBytes } from "../src/deck-grid.js";
import { felKindOfPath } from "../src/fel-names.js";
import { appLink, felKind, guessMime } from "../src/model.js";
import { isBlankFelContent } from "../src/ops.js";
import { makeVolumeFileShare } from "../src/private/share-link.js";
import { describeShareUrl, pageLooksShared, shareKind } from "../src/shared-with-me.js";
import { MemoryRegistry, contentCid, openVolume } from "fil-folders";
import { createCredential, defaultGroupKeyId, openCredential, createPrivateStorage, volumeGroup, volumeKeyFromGroupKey, Keysmith } from "fil-folders/private";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

describe("ProvenDeck file types", () => {
  it("recognizes .psdeck, MIME, and .pptx as presentations", () => {
    expect(felKind("Pitch.psdeck")).toBe("feladeck");
    expect(felKind("Slides.pptx")).toBe("feladeck");
    expect(felKindOfPath("/ProvenDeck/Pitch.psdeck")).toBe("feladeck");
    expect(felFileName("Pitch", "feladeck")).toBe("Pitch.psdeck");
    expect(guessMime("Pitch.psdeck")).toBe("application/vnd.feladeck+json");
    expect(guessMime("Slides.pptx")).toBe("application/vnd.openxmlformats-officedocument.presentationml.presentation");
  });

  it("keeps ProvenPen and ProvenGrid extensions and MIME types", () => {
    expect(felKind("Notes.pspen")).toBe("felarumi");
    expect(felKind("Budget.psgrid")).toBe("felanumio");
    expect(guessMime("Notes.pspen")).toBe("application/octet-stream");
  });

  it("opens presentations at /provendeck/", () => {
    const link = appLink("feladeck", "bafy", "Pitch.psdeck", {
      felarumi: "./provenpen/",
      felanumio: "./provengrid/",
      feladeck: "./provendeck/",
    }, { href: "https://cal.scionbase.ai/", path: "/ProvenDeck/Pitch.psdeck" });
    const url = new URL(link);
    expect(url.pathname).toBe("/provendeck/");
    expect(url.searchParams.get("fifolders")).toBe("1");
    expect(url.searchParams.get("name")).toBe("Pitch.psdeck");
    expect(url.searchParams.get("path")).toBe("/ProvenDeck/Pitch.psdeck");
  });

  it("writes starter decks ProvenDeck can parse", () => {
    const blank = blankDeck("Untitled presentation");
    expect(blank.type).toBe("deck");
    expect(blank.slides.length).toBeGreaterThan(0);
    const pitch = JSON.parse(new TextDecoder().decode(templateBytes(templateById("deck-pitch")!)));
    expect(pitch.title).toBe("Pitch Deck");
    expect(pitch.slides.length).toBeGreaterThan(1);
    expect(isBlankFelContent(JSON.stringify(blank))).toBe(true);
    expect(isBlankFelContent(JSON.stringify(pitch))).toBe(false);
  });
});

describe("ProvenDeck shares", () => {
  it("classifies /provendeck/ and #fp= links for Shared with me", () => {
    expect(shareKind("Pitch.psdeck")).toBe("Presentation");
    expect(shareKind("Slides.pptx")).toBe("Presentation");
    const href = "https://cal.scionbase.ai/provendeck/?name=Pitch.psdeck#fp=secret";
    expect(pageLooksShared(href)).toBe(true);
    const share = describeShareUrl(href, 9);
    expect(share?.name).toBe("Pitch.psdeck");
    expect(share?.kind).toBe("Presentation");
    expect(share?.url).toContain("#fp=secret");
  });

  it("never treats leftover plaintext shared-with-me keys as the store of record", () => {
    expect(pageLooksShared("https://cal.scionbase.ai/provendeck/?name=Pitch.psdeck#fp=abc")).toBe(true);
  });
});

describe("ProvenDeck private links", () => {
  it("points a private .psdeck share at /provendeck/#fp=", async () => {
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
    await volume.put("/ProvenDeck/Pitch.psdeck", new TextEncoder().encode(JSON.stringify(blankDeck("Pitch"))), { mime: "application/vnd.feladeck+json" });
    const link = new URL(await makeVolumeFileShare({
      volume,
      credential: cred,
      labels: storage.labels,
      storage,
      providers: ["https://sp.example"],
      chain: "calibration",
      chainId: 314159,
      path: "/ProvenDeck/Pitch.psdeck",
      base: "https://app.example/",
    }));
    expect(link.pathname).toBe("/provendeck/");
    expect(link.hash.startsWith("#fp=")).toBe(true);
    expect(link.searchParams.get("name")).toBe("Pitch.psdeck");
  });
});

describe("Pages staging for ProvenDeck", () => {
  it("pins collab-edit and asserts /provendeck/ in the Pages dist check", () => {
    const root = resolve(import.meta.dirname, "../../..");
    const pages = readFileSync(resolve(root, ".github/workflows/pages.yml"), "utf8");
    const stage = readFileSync(resolve(root, "scripts/stage-editors.mjs"), "utf8");
    const verify = readFileSync(resolve(root, "scripts/verify-pages-dist.mjs"), "utf8");
    expect(pages).toContain("7bc9fb7f9f49207ef50885ba9e2d407caecfed35");
    expect(stage).toContain("provendeck");
    expect(stage).toContain("provendeck-host.js");
    expect(verify).toContain("/provendeck/");
    expect(verify).toContain("provendeck-host.js");
    expect(verify).toContain("blankDeck");
  });
});

describe("ProvenGrid reader for ProvenDeck embeds", () => {
  it("reads a native .psgrid snapshot and a p2p book wrapper", () => {
    const native = bookFromGridBytes(new TextEncoder().encode(JSON.stringify({
      v: 1,
      type: "sheet",
      title: "Budget",
      sheets: [{ name: "Sheet1", cells: { A1: "Item", B1: "10" } }],
    })));
    expect(native?.sheets[0]?.cells["0,0"]?.v).toBe("Item");
    expect(native?.sheets[0]?.cells["0,1"]?.v).toBe("10");
    const wrapped = bookFromGridBytes(new TextEncoder().encode(JSON.stringify({
      kind: "felanumio-p2p",
      title: "Budget",
      book: { sheets: [{ id: "s1", name: "Sheet1", cells: { "0,0": { v: "Live" } } }], charts: [] },
    })));
    expect(wrapped?.sheets[0]?.cells["0,0"]?.v).toBe("Live");
  });
});
