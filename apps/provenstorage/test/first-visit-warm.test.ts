// First-visit prewarm: the landing prefetches sponsor pricing once; Create reuses it; a failed prefetch is never kept.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const pricing = vi.fn();
vi.mock("@provenstorage/sponsored-client", async (original) => ({ ...(await original<object>()), sponsorPricing: (...args: unknown[]) => pricing(...args) }));
vi.mock("../src/embedded-checkout.js", () => ({ preloadEmbeddedCheckout: vi.fn() }));

beforeEach(() => {
  vi.resetModules();
  pricing.mockReset();
});
afterEach(() => vi.useRealTimers());

describe("first-visit warm-up", () => {
  it("fetches pricing once and hands the same answer to Create", async () => {
    pricing.mockResolvedValue({ marker: 1 });
    const { warmFirstVisit, warmPricing } = await import("../src/first-visit-warm.js");
    warmFirstVisit("calibration");
    const used = await warmPricing("calibration");
    expect(used).toEqual({ marker: 1 });
    expect(pricing).toHaveBeenCalledTimes(1);
  });

  it("does not reuse pricing across networks or after five minutes", async () => {
    vi.useFakeTimers();
    pricing.mockResolvedValue({ marker: 2 });
    const { warmPricing } = await import("../src/first-visit-warm.js");
    await warmPricing("calibration");
    await warmPricing("mainnet");
    expect(pricing).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(5 * 60_000 + 1);
    await warmPricing("mainnet");
    expect(pricing).toHaveBeenCalledTimes(3);
  });

  it("a failed prefetch is retried by Create instead of replaying the failure", async () => {
    pricing.mockRejectedValueOnce(new Error("offline")).mockResolvedValue({ marker: 3 });
    const { warmFirstVisit, warmPricing } = await import("../src/first-visit-warm.js");
    warmFirstVisit("calibration");
    await Promise.resolve();
    await Promise.resolve();
    await expect(warmPricing("calibration")).resolves.toEqual({ marker: 3 });
    expect(pricing).toHaveBeenCalledTimes(2);
  });

  it("never throws into the landing page", async () => {
    pricing.mockImplementation(() => {
      throw new Error("sync boom");
    });
    const { warmFirstVisit } = await import("../src/first-visit-warm.js");
    expect(() => warmFirstVisit("calibration")).not.toThrow();
  });
});
