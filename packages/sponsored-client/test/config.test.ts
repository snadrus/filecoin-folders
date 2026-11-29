import { afterEach, describe, expect, it, vi } from "vitest";
import {
  assertActiveNetwork,
  assertNetworkAddress,
  assertSponsorConfig,
  CALIBRATION_RPC,
  configuredNetwork,
  DEFAULT_VOLUME,
  FALLBACK_SPONSOR_CONFIG,
  fetchSponsorConfig,
  isSponsored,
  MAINNET_RPC,
  readNetworkPreference,
  registryConfig,
  rpcOf,
  saveNetworkPreference,
  sponsorUrl,
} from "../src/config.js";
import { SponsorRateLimitError } from "../src/http.js";
import { CALIBRATION_REGISTRY_V1, MAINNET_REGISTRY_V2, MAINNET_REGISTRY_V2_FROM_BLOCK } from "fil-folders";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("sponsor config", () => {
  it("is off without VITE_SPONSOR_URL", () => {
    vi.stubEnv("VITE_SPONSOR_URL", "");
    expect(isSponsored("calibration")).toBe(false);
    vi.stubEnv("VITE_SPONSOR_URL", "http://sponsor/");
    expect(isSponsored("calibration")).toBe(true);
    expect(sponsorUrl("calibration")).toBe("http://sponsor");
    expect(sponsorUrl("mainnet")).toBe("");
  });

  it("serves mainnet under /mainnet when enabled", () => {
    vi.stubEnv("VITE_SPONSOR_URL", "https://fast.example");
    vi.stubEnv("VITE_SPONSOR_NETWORKS", "calibration,mainnet");
    expect(sponsorUrl("calibration")).toBe("https://fast.example");
    expect(sponsorUrl("mainnet")).toBe("https://fast.example/mainnet");
  });
});


describe("configuredNetwork", () => {
  it("locks the preference and sponsor URL to VITE_NETWORK", () => {
    vi.stubEnv("VITE_NETWORK", "mainnet");
    vi.stubEnv("VITE_SPONSOR_URL", "https://fast.scionbase.ai");
    vi.stubEnv("VITE_SPONSOR_NETWORKS", "calibration");
    expect(configuredNetwork()).toBe("mainnet");
    expect(readNetworkPreference()).toBe("mainnet");
    saveNetworkPreference("calibration");
    expect(readNetworkPreference()).toBe("mainnet");
    expect(sponsorUrl()).toBe("https://fast.scionbase.ai/mainnet");
    expect(isSponsored()).toBe(true);
  });

  it("uses the Calibration sponsor host as-is, with no /mainnet prefix", () => {
    vi.stubEnv("VITE_NETWORK", "calibration");
    vi.stubEnv("VITE_SPONSOR_URL", "https://fast-cal.scionbase.ai/");
    expect(sponsorUrl("calibration")).toBe("https://fast-cal.scionbase.ai");
    expect(sponsorUrl("mainnet")).toBe("");
  });
});

describe("registryConfig", () => {
  it("defaults Calibration to v1 (migrates to v2) and mainnet to the published v2 registry", () => {
    vi.stubEnv("VITE_FOLDER_REGISTRY", "");
    vi.stubEnv("VITE_FOLDER_REGISTRY_MAINNET", "");
    expect(registryConfig("calibration").address.toLowerCase()).toBe(CALIBRATION_REGISTRY_V1.toLowerCase());
    expect(registryConfig("mainnet")).toEqual({ address: MAINNET_REGISTRY_V2, fromBlock: MAINNET_REGISTRY_V2_FROM_BLOCK });
  });

  it("uses the same default volume as the drive", () => {
    expect(DEFAULT_VOLUME).toBe("My Drive");
  });

  it("uses the public Filecoin RPCs", () => {
    expect(CALIBRATION_RPC).toContain("calibration");
    expect(MAINNET_RPC).toContain("api.node.glif.io");
  });
});

describe("fetchSponsorConfig", () => {
  it("falls back to the compiled Calibration addresses when the sponsor is offline", async () => {
    vi.stubEnv("VITE_SPONSOR_URL", "");
    const cfg = await fetchSponsorConfig("calibration");
    expect(cfg.factory).toBe(FALLBACK_SPONSOR_CONFIG.calibration.factory);
    expect(cfg.registry).toBe(FALLBACK_SPONSOR_CONFIG.calibration.registry);
    expect(cfg.allowlist.pay).toMatch(/^0x09a0/);
  });
});

describe("SponsorRateLimitError", () => {
  it("carries Retry-After and the limit that tripped", () => {
    const error = new SponsorRateLimitError("hourly cap", 30, "hourly");
    expect(error.status).toBe(429);
    expect(error.retryAfter).toBe(30);
    expect(error.limit).toBe("hourly");
  });
});


describe("network asserts", () => {
  it("refuses the other network when the build is locked", () => {
    vi.stubEnv("VITE_NETWORK", "calibration");
    expect(() => assertActiveNetwork("mainnet")).toThrow(/does not match this build/);
    expect(() => rpcOf("mainnet")).toThrow(/does not match this build/);
    expect(rpcOf("calibration")).toBe(CALIBRATION_RPC);
    expect(() => registryConfig("mainnet")).toThrow(/does not match this build/);
  });

  it("rejects contract addresses that belong to the other network", () => {
    const calFactory = FALLBACK_SPONSOR_CONFIG.calibration.factory;
    const mainFactory = FALLBACK_SPONSOR_CONFIG.mainnet.factory;
    expect(() => assertNetworkAddress("mainnet", calFactory, "factory")).toThrow(/other Filecoin network/);
    expect(() => assertNetworkAddress("calibration", mainFactory, "factory")).toThrow(/other Filecoin network/);
    assertNetworkAddress("calibration", calFactory, "factory");
    assertNetworkAddress("mainnet", mainFactory, "factory");
  });

  it("rejects a sponsor config whose chain or addresses are crossed", () => {
    const ok = { network: "calibration" as const, ...FALLBACK_SPONSOR_CONFIG.calibration };
    assertSponsorConfig(ok, "calibration");
    expect(() => assertSponsorConfig({ ...ok, network: "mainnet" }, "calibration")).toThrow(/does not match/);
    expect(() => assertSponsorConfig({ ...ok, chainId: 314 }, "calibration")).toThrow(/chainId/);
    expect(() =>
      assertSponsorConfig({ ...ok, factory: FALLBACK_SPONSOR_CONFIG.mainnet.factory }, "calibration"),
    ).toThrow(/other Filecoin network/);
  });
});
