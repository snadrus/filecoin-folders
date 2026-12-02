import { afterEach, describe, expect, it, vi } from "vitest";
import { contentCid, type Storage } from "fil-folders";
import { createCredential, defaultGroupKeyId, openCredential } from "fil-folders/private";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { identityStorage, ownerIdentityShareFragment } from "provenperson/private";
import { rememberClubProfileLinks } from "provenperson/view";
import { resolvePerson } from "../src/person.js";

const word = (hex: string) => hex.padStart(64, "0");

describe("ProvenStorage reads a club-shared private profile", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it("resolvePerson uses the club's identity link (gated /download/ + decrypt); without it, a guest name", async () => {
    const owner = privateKeyToAccount(generatePrivateKey());
    const account = privateKeyToAccount(generatePrivateKey()).address.toLowerCase();
    const pieces = new Map<string, Uint8Array>();
    const inner: Storage = { async put(d) { const b = d as Uint8Array; const pieceCid = await contentCid(b); pieces.set(pieceCid, b); return { pieceCid, size: b.byteLength }; }, async get(c) { return pieces.get(c)!; } };
    const session = generatePrivateKey();
    const { credential } = await createCredential({ wallet: owner, sessionPrivateKey: session, chainId: 314159, groupKeyId: defaultGroupKeyId(owner.address), expires: Math.floor(Date.now() / 1000) + 600 });
    const cred = await openCredential(session, credential);
    const { pieceCid } = await identityStorage(inner, cred as never).put(new TextEncoder().encode(JSON.stringify({ v: 1, schema: "fil-identity/profile", address: account, displayName: "Andy Jackson", updatedAt: "2026-12-01T13:00:00Z" })));
    const fragment = await ownerIdentityShareFragment({ credential: cred as never, owner, chainId: 314159, network: "calibration", providers: ["https://sp.test"] });
    const cidHex = Buffer.from(pieceCid).toString("hex");
    const headResult = "0x" + word("40") + word("1") + word((cidHex.length / 2).toString(16)) + cidHex.padEnd(Math.ceil(cidHex.length / 64) * 64, "0");
    const calls: string[] = [];
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push(url);
      if (url.includes("glif.io")) return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: headResult }));
      if (url.startsWith("https://sp.test/download/")) {
        if (!new Headers(init?.headers).get("authorization")?.startsWith("FOC-Grant ")) return new Response("", { status: 401 });
        return new Response(pieces.get(url.split("/download/")[1]!) as BodyInit);
      }
      return new Response("", { status: 404 }); // public /piece/ and provider lists: nothing readable
    });

    expect((await resolvePerson(account, "calibration", true)).source).toBe("guest");
    rememberClubProfileLinks("Club One", new Map([[account as `0x${string}`, { identityLink: fragment }]]));
    const r = await resolvePerson(account, "calibration", true);
    expect(r.displayName).toBe("Andy Jackson");
    expect(r.source).toBe("chain");
    expect(calls.some((u) => u.startsWith("https://sp.test/download/"))).toBe(true);
  });
});
