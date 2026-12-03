import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { networkEnv, sponsorNetworkForRequest, sponsorPathForRequest } from "../sponsor/network-route.js";

describe("sponsorNetworkForRequest", () => {
  it("keeps /mainnet as a mainnet alias on fast.scionbase.ai and maps cal hosts to Calibration", () => {
    const main = new URL("https://fast.scionbase.ai/mainnet/stripe/webhook");
    expect(sponsorNetworkForRequest(main)).toBe("mainnet");
    expect(sponsorPathForRequest(main)).toBe("/stripe/webhook");
    expect(sponsorNetworkForRequest(new URL("https://fast.scionbase.ai/health"))).toBe("calibration");
    expect(sponsorNetworkForRequest(new URL("https://fast-cal.scionbase.ai/health"))).toBe("calibration");
    expect(sponsorNetworkForRequest(new URL("https://fast-cal.scionbase.ai/mainnet/health"))).toBe("calibration");
    expect(sponsorPathForRequest(new URL("https://fast-cal.scionbase.ai/mainnet/health"))).toBe("/mainnet/health");
  });
});

describe("networkEnv pool care", () => {
  const env = {
    SPONSOR_POOL_MIN_RUNWAY_DAYS: "45",
    SPONSOR_POOL_TOPUP_MONTHS: "3",
    SPONSOR_POOL_MAX_AGE_DAYS: "90",
    CAL_SPONSOR_POOL_MIN_RUNWAY_DAYS: "20",
    CAL_SPONSOR_POOL_TOPUP_MONTHS: "1",
    CAL_SPONSOR_POOL_MAX_AGE_DAYS: "14",
    CAL_SPONSOR_ALERT_MIN_RUNWAY_DAYS: "10",
  };
  it("applies the CAL_ overrides on Calibration only", () => {
    const cal = networkEnv(env, "calibration");
    expect(cal.SPONSOR_POOL_TOPUP_MONTHS).toBe("1");
    expect(cal.SPONSOR_POOL_MIN_RUNWAY_DAYS).toBe("20");
    expect(cal.SPONSOR_POOL_MAX_AGE_DAYS).toBe("14");
    expect(cal.SPONSOR_ALERT_MIN_RUNWAY_DAYS).toBe("10");
  });
  it("leaves mainnet on the base pool-care values", () => {
    const main = networkEnv(env, "mainnet");
    expect(main.SPONSOR_POOL_TOPUP_MONTHS).toBe("3");
    expect(main.SPONSOR_POOL_MIN_RUNWAY_DAYS).toBe("45");
    expect(main.SPONSOR_POOL_MAX_AGE_DAYS).toBe("90");
    expect(main.SPONSOR_ALERT_MIN_RUNWAY_DAYS).toBeUndefined();
  });
});

describe("test-account sweep list is Calibration-only", () => {
  it("is not carried into the mainnet env view", () => {
    const env = { SPONSOR_SWEEP_TEST_ACCOUNTS: "0x0000000000000000000000000000000000000001" } as Record<string, string>;
    expect(networkEnv(env, "mainnet").SPONSOR_SWEEP_TEST_ACCOUNTS).toBeUndefined();
    expect(networkEnv(env, "calibration").SPONSOR_SWEEP_TEST_ACCOUNTS).toBeDefined();
  });
});

describe("warm pool size per network", () => {
  const toml = readFileSync(resolve(__dirname, "../sponsor/wrangler.toml"), "utf8");
  const value = (key: string) => new RegExp(`^${key} = "(\\d+)"`, "m").exec(toml)?.[1];
  it("Calibration warms 2 spares for now; mainnet keeps its own, unchanged size of 2", () => {
    expect(value("SPONSOR_POOL_SIZE")).toBe("2");
    expect(value("SPONSOR_POOL_SIZE_MAINNET")).toBe("2");
    const env = { SPONSOR_POOL_SIZE: "2", SPONSOR_POOL_SIZE_MAINNET: "2" };
    expect(networkEnv(env, "calibration").SPONSOR_POOL_SIZE).toBe("2");
    expect(networkEnv(env, "mainnet").SPONSOR_POOL_SIZE).toBe("2");
  });
  it("the pre-registered pool gate is off by default on Calibration and never reaches mainnet", () => {
    expect(value("SPONSOR_POOL_SIZE_PREREG")).toBe("5");
    expect(value("SPONSOR_POOL_PREREG_LIVE")).toBe("0");
    const env = { SPONSOR_POOL_SIZE: "2", SPONSOR_POOL_SIZE_MAINNET: "2", SPONSOR_POOL_SIZE_PREREG: "5", SPONSOR_POOL_PREREG_LIVE: "1" };
    const main = networkEnv(env, "mainnet");
    expect(main.SPONSOR_POOL_SIZE_PREREG).toBeUndefined();
    expect(main.SPONSOR_POOL_PREREG_LIVE).toBeUndefined();
  });
});
