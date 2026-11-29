// Private-by-default, on devnet: the passkey's PRF output makes the private-folder owner key, the sponsor opens a
// read=restricted dataset, files go up as FEE envelopes, the provider refuses reads without a grant, the owner reads
// with one, and a private share link opens for a guest who has nothing but the link.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import { privateKeyToAccount } from "viem/accounts";
import { parseShareFragment, openFileShare, type FileShare } from "fil-folders/private";
import { devnetAvailable, loadDevnet } from "./lib/devnet.js";
import { createDataset, onboard, type Onboarded } from "./lib/onboard.js";
import { startSponsor, type Sponsor } from "./lib/sponsor.js";
import { openDevnetVolume, type DevnetVolume } from "./lib/volume.js";
import { ownerKeyFromPrf } from "../src/private/key-source.js";
import { privateCreateMetadata, privateCredential, privateVolumeName, privateVolumeParts } from "../src/private/private-volume.js";
import { makeVolumeFileShare } from "../src/private/share-link.js";

const run = devnetAvailable();
/** Does the devnet's Curio have the restricted-read gate? (401 = gate present; 404 = route missing.) */
const gatedCurio = run ? (await fetch(`${loadDevnet().providers[0]!.serviceURL.replace(/\/+$/, "")}/download/bafkqaaa`).then((r) => r.status === 401 || r.status === 403, () => false)) : false;
const text = (s: string) => new TextEncoder().encode(s);
const read = (b: Uint8Array) => new TextDecoder().decode(b);
const prompt = <T>(_intent: object, fn: () => Promise<T>) => fn();

// privateCredential keeps the Delivery next to the session key in localStorage (browser); give Node one.
const store = new Map<string, string>();
Object.assign(globalThis, { localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, String(v)), removeItem: (k: string) => void store.delete(k) } });

describe.skipIf(!run)("private dataset (devnet)", () => {
  let sp: Sponsor;
  let user: Onboarded;
  let dataSetId: string;
  let v: DevnetVolume;
  let parts: Awaited<ReturnType<typeof privateVolumeParts>>;
  let credential: Awaited<ReturnType<typeof privateCredential>>;
  /** Every piece put at the provider layer (below the envelope), with the metadata it was added with. */
  const providerPuts: { metadata?: Record<string, string> }[] = [];
  const secret = `private note ${new Date().toISOString()} ${randomBytes(8).toString("hex")}`;
  const owner = privateKeyToAccount(ownerKeyFromPrf(new Uint8Array(randomBytes(32))));

  beforeAll(async () => {
    sp = await startSponsor();
    user = await onboard(sp);
    const dn = loadDevnet();
    const metadata = await privateCreateMetadata(owner as never, dn.chainId, {}, prompt);
    dataSetId = await createDataset(sp, user, metadata);
    credential = await privateCredential({ chainId: dn.chainId, wallet: owner as never, session: { privateKey: user.session.key, expiry: Number(user.sessionExpiry) }, commitment: metadata["foc/kc"], prompt });
    v = await openDevnetVolume(sp, user, dataSetId, {
      name: privateVolumeName("My Drive"),
      wrapStorage: async (inner) => {
        const recording = { ...inner, put: async (data: Parameters<typeof inner.put>[0], o?: Parameters<typeof inner.put>[1]) => { providerPuts.push({ metadata: o?.metadata }); return inner.put(data, o); } };
        parts = await privateVolumeParts({ adopt: false, inner: recording, providers: dn.providers.map((p) => p.serviceURL), credential, volumeName: "My Drive" });
        return parts.storage;
      },
      encryption: undefined,
    });
  });
  afterAll(async () => sp?.close());

  it("R-DS-01 R-DS-07 R-FILE-01: an upload into the private dataset is stored encrypted and the owner reads it back", async () => {
    // Re-open with the volume key now that parts exist (the app opens with parts.encryption).
    v = await openDevnetVolume(sp, user, dataSetId, { name: privateVolumeName("My Drive"), wrapStorage: () => parts.storage, encryption: parts.encryption });
    await v.volume.put("/secret.txt", text(secret));
    expect(read(await v.volume.get("/secret.txt"))).toBe(secret);
  });

  it("R-DS-07: no ungated provider path returns the plaintext of a private file", async () => {
    const info = await v.volume.fileShareInfo("/secret.txt");
    const base = v.providers[0]!.replace(/\/+$/, "");
    const raw = await fetch(`${base}/piece/${info.piece}`).catch(() => undefined);
    if (raw?.ok) expect(Buffer.from(await raw.arrayBuffer()).includes(Buffer.from(secret))).toBe(false);
  });

  // Curio's read=restricted ACL (/download + FOC-Grant, curio#1617/#1668) is on Curio main, not in v1.29.3 that
  // foc-devnet ships: /download is 404 there and restricted pieces are served openly (still encrypted). These run
  // once foc-devnet's Curio has the gate; until then they report SKIP (covered on Calibration by e2e-stories/live-private).
  it.skipIf(!gatedCurio)("R-DS-07: the provider refuses the private piece without a grant (401/403)", async () => {
    const info = await v.volume.fileShareInfo("/secret.txt");
    const base = v.providers[0]!.replace(/\/+$/, "");
    const gated = await fetch(`${base}/download/${info.piece}`);
    expect([401, 403]).toContain(gated.status);
  });

  it.skipIf(!gatedCurio)("R-FILE-04 R-DS-07: a private share link (key in the fragment) opens for a guest with nothing else", async () => {
    const dn = loadDevnet();
    const link = await makeVolumeFileShare({ volume: v.volume, credential, labels: parts.labels, storage: parts.storage, providers: v.providers, chain: "calibration", chainId: dn.chainId, path: "/secret.txt", base: "https://fifolders.scionbase.ai/" });
    const url = new URL(link);
    expect(url.search).not.toContain(secret);
    const share = parseShareFragment(url.hash);
    expect(share?.kind).toBe("file");
    const bytes = await openFileShare(share as FileShare, { providers: v.providers });
    expect(read(bytes)).toBe(secret);
  });

  it("R-FILE-02 R-FILE-03 R-FILE-06: rename, move and a TrePen document work in the private volume too", async () => {
    await v.volume.mkdir("/Notes");
    await v.volume.mv("/secret.txt", "/Notes/renamed.txt");
    await v.volume.put("/Notes/Plan.trepen", text(JSON.stringify({ v: 1, text: "private pen" })));
    const fresh = await openDevnetVolume(sp, user, dataSetId, { name: privateVolumeName("My Drive"), wrapStorage: () => parts.storage, encryption: parts.encryption });
    expect(read(await fresh.volume.get("/Notes/renamed.txt"))).toBe(secret);
    expect(read(await fresh.volume.get("/Notes/Plan.trepen"))).toContain("private pen");
  });

  it("R-PERF-08 R-PERF-01: a batched private save is ONE envelope piece (folder JSON inside it) carrying the real key metadata, never the placeholder", async () => {
    const dn = loadDevnet();
    const pv = await openDevnetVolume(sp, user, dataSetId, { name: privateVolumeName("My Drive"), wrapStorage: () => parts.storage, encryption: parts.encryption });
    const marker = `batch-marker-${randomBytes(6).toString("hex")}`;
    const before = providerPuts.length;
    await Promise.all([pv.volume.put(`/${marker}.txt`, text(`${marker} body`)), pv.volume.mkdir(`/${marker}-dir`), pv.volume.mv("/Notes/Plan.trepen", `/${marker}-plan.trepen`)]);
    const added = providerPuts.slice(before);
    expect(added).toHaveLength(1);
    const meta = added[0]!.metadata!;
    expect(meta.label).toBe("encrypted.fee");
    // This dataset was created with its real key (devnet FWSS caps piece metadata at 3 keys, so no adoption keys here);
    // the #105 adoption metadata under batching is asserted in test/private-batch.test.ts.
    for (const value of Object.values(meta)) expect(String(value)).not.toContain("706f6f6c2d706c616365686f6c646572");
    // The piece the registry head points at is that one piece: names and content are not readable in it.
    const head = (await pv.volume.history()).at(-1)!.pieceCid;
    const raw = await fetch(`${pv.providers[0]!.replace(/\/+$/, "")}/piece/${head}`).catch(() => undefined);
    if (raw?.ok) {
      const bytes = Buffer.from(await raw.arrayBuffer());
      expect(bytes.includes(Buffer.from(marker))).toBe(false);
    }
    const fresh = await openDevnetVolume(sp, user, dataSetId, { name: privateVolumeName("My Drive"), wrapStorage: () => parts.storage, encryption: parts.encryption });
    expect((await fresh.volume.ls("/")).map((e) => e.name)).toEqual(expect.arrayContaining([`${marker}.txt`, `${marker}-dir`, `${marker}-plan.trepen`]));
    void dn;
  });
});
