import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { MemoryRegistry, MemoryStorage, contentCid, openVolume } from "fil-folders";
import { createCredential, defaultGroupKeyId, openCredential, createPrivateStorage, volumeGroup, volumeKeyFromGroupKey, Keysmith } from "fil-folders/private";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { decodeFelSave, encodePdfSave, isPdfPath, pdfAppLink } from "../src/pdf-save.js";
import { ensurePdfBasePieceCid } from "../src/pdf-host.js";
import { felTarget } from "../src/fel-names.js";
import { makeVolumeFileShare } from "../src/private/share-link.js";
import { describeShareUrl, pageLooksShared, shareKind } from "../src/shared-with-me.js";
import { guessMime } from "../src/model.js";

const PDF = new TextEncoder().encode("%PDF-1.1\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");

describe("ProvenSign file types", () => {
  it("keeps PDF MIME and does not treat PDFs as ProvenPen files", () => {
    expect(isPdfPath("Lease.pdf")).toBe(true);
    expect(guessMime("Lease.pdf")).toBe("application/pdf");
    expect(felTarget("/Lease.pdf", "Lease")).toEqual({ from: "/Lease.pdf", to: "/Lease.pdf" });
  });

  it("opens PDFs at /provensign/ with the ProvenStorage query", () => {
    const link = pdfAppLink("bafy", "Lease.pdf", {
      href: "https://cal.scionbase.ai/",
      path: "/Lease.pdf",
      volume: "default",
      owner: "0xabc",
    });
    const url = new URL(link);
    expect(url.pathname).toBe("/provensign/");
    expect(url.searchParams.get("fifolders")).toBe("1");
    expect(url.searchParams.get("name")).toBe("Lease.pdf");
    expect(url.searchParams.get("path")).toBe("/Lease.pdf");
    expect(url.searchParams.get("pieceCid")).toBe("bafy");
  });
});

describe("ProvenSign save encoding", () => {
  it("round-trips PDF bytes through the fel-save JSON wrapper", () => {
    const encoded = encodePdfSave(PDF, "Lease");
    const decoded = decodeFelSave("/Lease.pdf", encoded);
    expect(decoded.mime).toBe("application/pdf");
    expect(new TextDecoder().decode(decoded.bytes).startsWith("%PDF-")).toBe(true);
    expect(decoded.bytes).toEqual(PDF);
  });

  it("decodes a guest /Copies PDF wrapper", () => {
    const copy = JSON.stringify({
      kind: "provensign-copy",
      title: "Lease (my copy)",
      file: JSON.parse(encodePdfSave(PDF, "Lease")).file,
      copyOf: { doc: "pdf:room1" },
    });
    const decoded = decodeFelSave("/Copies/Lease (my copy).pdf", copy);
    expect(decoded.bytes).toEqual(PDF);
    expect(decoded.mime).toBe("application/pdf");
  });
});

describe("ProvenSign host O2", () => {
  it("records the unsigned PDF piece CID, reusing the live file when bytes match", async () => {
    const owner = privateKeyToAccount(generatePrivateKey());
    const volume = await openVolume({
      storage: new MemoryStorage(),
      registry: new MemoryRegistry(owner.address),
      owner: owner.address,
      name: "v",
    });
    const put = await volume.put("/Lease.pdf", PDF, { mime: "application/pdf" });
    const cid = await ensurePdfBasePieceCid(volume, { path: "/Lease.pdf", bytes: PDF });
    expect(cid).toBe(put.pieceCid);
    const other = new TextEncoder().encode("%PDF-1.1\n%annotated\n%%EOF\n");
    const hidden = await ensurePdfBasePieceCid(volume, { path: "/Lease.pdf", bytes: other });
    expect(hidden).toBeTruthy();
    expect(hidden).not.toBe(cid);
    expect((await volume.get("/Lease.pdf")).byteLength).toBe(PDF.byteLength);
  });
});

describe("ProvenSign shares", () => {
  it("classifies /provensign/ and #fp= links for Shared with me", () => {
    expect(shareKind("Lease.pdf")).toBe("PDF");
    const href = "https://cal.scionbase.ai/provensign/?name=Lease.pdf#fp=secret";
    expect(pageLooksShared(href)).toBe(true);
    const share = describeShareUrl(href, 9);
    expect(share?.name).toBe("Lease.pdf");
    expect(share?.kind).toBe("PDF");
    expect(share?.url).toContain("#fp=secret");
  });
});

describe("ProvenSign private links", () => {
  it("points a private PDF share at /provensign/#fp=", async () => {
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
    await volume.put("/Lease.pdf", PDF, { mime: "application/pdf" });
    const link = new URL(await makeVolumeFileShare({
      volume,
      credential: cred,
      labels: storage.labels,
      storage,
      providers: ["https://sp.example"],
      chain: "calibration",
      chainId: 314159,
      path: "/Lease.pdf",
      base: "https://app.example/",
    }));
    expect(link.pathname).toBe("/provensign/");
    expect(link.hash.startsWith("#fp=")).toBe(true);
    expect(link.searchParams.get("name")).toBe("Lease.pdf");
  });
});

describe("Pages staging for ProvenSign", () => {
  it("pins collab-edit and asserts /provensign/ in the Pages dist check", () => {
    const root = resolve(import.meta.dirname, "../../..");
    const pages = readFileSync(resolve(root, ".github/workflows/pages.yml"), "utf8");
    const stage = readFileSync(resolve(root, "scripts/stage-editors.mjs"), "utf8");
    const verify = readFileSync(resolve(root, "scripts/verify-pages-dist.mjs"), "utf8");
    expect(pages).toContain("0632bf4a1f01aa945b7369fba17d9b05e90380d5");
    expect(stage).toContain("provensign");
    expect(stage).toContain("provenpdf-host.js");
    expect(stage).toContain("pdf.worker");
    expect(verify).toContain("/provensign/");
    expect(verify).toContain("provenpdf-host.js");
    expect(verify).toContain("pdf.worker");
  });
});
