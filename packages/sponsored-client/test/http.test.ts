import { afterEach, describe, expect, it, vi } from "vitest";
import { isTransientSponsorError, retryTransientSponsor, sponsorCall, sponsorCallRetry, SponsorCallError, SponsorRateLimitError } from "../src/http.js";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("isTransientSponsorError", () => {
  it("matches dropped fetches and brief 5xx, not client errors", () => {
    expect(isTransientSponsorError(new TypeError("Failed to fetch"))).toBe(true);
    expect(isTransientSponsorError(new TypeError("network error"))).toBe(true);
    expect(isTransientSponsorError(new Error("Sponsor /dataset failed (503)"))).toBe(true);
    expect(isTransientSponsorError(new Error("ERR_NETWORK_CHANGED"))).toBe(true);
    expect(isTransientSponsorError(new Error("Sponsor /dataset failed (401)"))).toBe(false);
    expect(isTransientSponsorError(new Error("insufficient credits"))).toBe(false);
  });
});

describe("retryTransientSponsor", () => {
  it("retries Failed to fetch with backoff, then returns", async () => {
    let calls = 0;
    const delays: number[] = [];
    const value = await retryTransientSponsor(
      async () => {
        calls += 1;
        if (calls < 3) throw new TypeError("Failed to fetch");
        return "ok";
      },
      { baseDelayMs: 10, maxDelayMs: 40, maxWaitMs: 1_000, sleep: async (ms) => { delays.push(ms); } },
    );
    expect(value).toBe("ok");
    expect(calls).toBe(3);
    expect(delays).toEqual([10, 20]);
  });

  it("does not retry a non-transient error", async () => {
    let calls = 0;
    await expect(
      retryTransientSponsor(async () => {
        calls += 1;
        throw new Error("insufficient credits");
      }, { sleep: async () => {}, maxWaitMs: 1_000 }),
    ).rejects.toThrow(/insufficient credits/);
    expect(calls).toBe(1);
  });
});

describe("sponsorCall", () => {
  it("retries a GET after Failed to fetch", async () => {
    vi.stubEnv("VITE_SPONSOR_URL", "https://sponsor.test");
    let calls = 0;
    vi.stubGlobal(
      "fetch",
      async (input: RequestInfo | URL) => {
        expect(String(input)).toBe("https://sponsor.test/pricing");
        calls += 1;
        if (calls === 1) throw new TypeError("Failed to fetch");
        return new Response(JSON.stringify({ minFirstUsd: 3.91 }), { status: 200, headers: { "content-type": "application/json" } });
      },
    );
    const out = await sponsorCall<{ minFirstUsd: number }>("/pricing", undefined, "calibration", { baseDelayMs: 1, sleep: async () => {} });
    expect(out.minFirstUsd).toBe(3.91);
    expect(calls).toBe(2);
  });

  it("does not retry a POST after Failed to fetch", async () => {
    vi.stubEnv("VITE_SPONSOR_URL", "https://sponsor.test");
    let calls = 0;
    vi.stubGlobal("fetch", async () => {
      calls += 1;
      throw new TypeError("Failed to fetch");
    });
    await expect(sponsorCall("/dataset", { metadata: {} }, "calibration")).rejects.toThrow(/Failed to fetch/);
    expect(calls).toBe(1);
  });

  it("throws SponsorCallError with status and code for 402 and 502", async () => {
    vi.stubEnv("VITE_SPONSOR_URL", "https://sponsor.test");
    vi.stubGlobal(
      "fetch",
      async () =>
        new Response(JSON.stringify({ error: "not enough credit", code: "insufficient_credits", availableUsdfc: "0", lockedUsdfc: "1" }), {
          status: 402,
          headers: { "content-type": "application/json" },
        }),
    );
    const err = await sponsorCall("/dataset", { metadata: {} }, "calibration").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SponsorCallError);
    if (!(err instanceof SponsorCallError)) throw err;
    expect(err).toMatchObject({ status: 402, code: "insufficient_credits", path: "/dataset" });
    expect(err.extra).toMatchObject({ availableUsdfc: "0", lockedUsdfc: "1" });
    expect(isTransientSponsorError(err)).toBe(false);
  });

  it("does not treat dataset_open_failed as a transient retry", async () => {
    const err = new SponsorCallError("open failed", 502, "/dataset", { code: "dataset_open_failed", stage: "allow" });
    expect(isTransientSponsorError(err)).toBe(false);
    expect(isTransientSponsorError(new SponsorCallError("upstream", 503, "/pricing"))).toBe(true);
  });
});

describe("sponsorCallRetry", () => {
  it("fails at once on a lifetime gas cap instead of waiting out Retry-After", async () => {
    vi.stubEnv("VITE_SPONSOR_URL", "https://sponsor.example");
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ error: "lifetime gas cap reached; a purchase raises it", limit: "lifetime", retryAfter: 86400 }), { status: 429, headers: { "content-type": "application/json", "retry-after": "86400" } }));
    vi.stubGlobal("fetch", fetchMock);
    const started = Date.now();
    await expect(sponsorCallRetry("/execute", { a: 1 }, "calibration")).rejects.toBeInstanceOf(SponsorRateLimitError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(Date.now() - started).toBeLessThan(2_000);
  });
});
