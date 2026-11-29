import { afterEach, describe, expect, it, vi } from "vitest";
import { filecoinCalibration } from "viem/chains";
import type { Hex, PublicClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import {
  ExecuteSubmittedError,
  addSessionKeyData,
  hashFromSponsorError,
  relayExecute,
  sponsoredTransport,
} from "../src/relay.js";

const KEY = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d" as Hex;
const ACCOUNT = "0x00000000000000000000000000000000000000aa" as const;
const TARGET = "0x9C06335D7DE588Caa104ee4FC3bb7cd8Aba62443" as const;
const HASH = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" as Hex;

describe("sponsoredTransport", () => {
  const transport = sponsoredTransport({ rpc: "http://rpc", chainId: 314159, account: ACCOUNT, sessionKey: KEY })({ chain: filecoinCalibration });

  it("rejects contract deploys and value transfers", async () => {
    await expect(transport.request({ method: "eth_sendTransaction", params: [{ data: "0x" }] } as never)).rejects.toThrow(/cannot deploy/);
    await expect(transport.request({ method: "eth_sendTransaction", params: [{ to: TARGET, value: "0x1" }] } as never)).rejects.toThrow(/value/);
  });
});

describe("relayExecute nonce recovery", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  const account = ACCOUNT;
  const data = addSessionKeyData(privateKeyToAccount(KEY).address, 1_800_000_000n);

  function client(nonceSeq: bigint[]): PublicClient {
    let i = 0;
    return {
      readContract: async ({ functionName }: { functionName: string }) => {
        if (functionName === "nonce") {
          const value = nonceSeq[Math.min(i, nonceSeq.length - 1)]!;
          i += 1;
          return value;
        }
        return 0n;
      },
    } as unknown as PublicClient;
  }

  function sign() {
    let calls = 0;
    const fn = async () => {
      calls += 1;
      return "0x11" as Hex;
    };
    return { fn, count: () => calls };
  }

  it("returns the hash from a 504 after broadcast instead of re-signing", async () => {
    vi.stubEnv("VITE_SPONSOR_URL", "https://sponsor.test");
    let posts = 0;
    vi.stubGlobal(
      "fetch",
      async () => {
        posts += 1;
        return new Response(JSON.stringify({ error: "execute sent but not confirmed yet: " + HASH }), {
          status: 504,
          headers: { "content-type": "application/json" },
        });
      },
    );
    const signed = sign();
    const hash = await relayExecute({
      client: client([5n]),
      chainId: 314159,
      account,
      target: account,
      data,
      sign: signed.fn,
      chain: "calibration",
    });
    expect(hash).toBe(HASH);
    expect(signed.count()).toBe(1);
    expect(posts).toBe(1);
  });

  it("retries the same signed Execute when nonce has not advanced after a 500", async () => {
    vi.stubEnv("VITE_SPONSOR_URL", "https://sponsor.test");
    const bodies: unknown[] = [];
    let posts = 0;
    vi.stubGlobal("fetch", async (_url: RequestInfo | URL, init?: RequestInit) => {
      posts += 1;
      bodies.push(init?.body ? JSON.parse(String(init.body)) : null);
      if (posts === 1) {
        return new Response(JSON.stringify({ error: "internal error" }), { status: 500, headers: { "content-type": "application/json" } });
      }
      return new Response(JSON.stringify({ hash: HASH }), { status: 200, headers: { "content-type": "application/json" } });
    });
    const signed = sign();
    const hash = await relayExecute({
      client: client([5n, 5n]),
      chainId: 314159,
      account,
      target: account,
      data,
      sign: signed.fn,
      chain: "calibration",
    });
    expect(hash).toBe(HASH);
    expect(signed.count()).toBe(1);
    expect(posts).toBe(2);
    expect((bodies[0] as { nonce: string }).nonce).toBe((bodies[1] as { nonce: string }).nonce);
  });

  it("does not resubmit when the nonce advanced after a 500", async () => {
    vi.stubEnv("VITE_SPONSOR_URL", "https://sponsor.test");
    let posts = 0;
    vi.stubGlobal("fetch", async () => {
      posts += 1;
      return new Response(JSON.stringify({ error: "internal error" }), { status: 500, headers: { "content-type": "application/json" } });
    });
    const signed = sign();
    const err = await relayExecute({
      client: client([5n, 6n]),
      chainId: 314159,
      account,
      target: account,
      data,
      sign: signed.fn,
      chain: "calibration",
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ExecuteSubmittedError);
    expect((err as ExecuteSubmittedError).nonceAdvanced).toBe(true);
    expect(signed.count()).toBe(1);
    expect(posts).toBe(1);
  });

  it("extracts a broadcast hash from a sponsor error message", () => {
    expect(hashFromSponsorError(new Error("execute sent but not confirmed yet: " + HASH))).toBe(HASH);
    expect(hashFromSponsorError(new Error("no hash here"))).toBeUndefined();
  });
});
