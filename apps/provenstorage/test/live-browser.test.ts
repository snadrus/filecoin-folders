import { afterEach, describe, expect, it } from "vitest";
import {
  assertCalibrationShareUrl,
  liveChromeArgs,
  liveContextOptions,
  liveEgressServer,
} from "./support/live-browser.js";

const prev = { proxy: process.env.LIVE_E2E_PROXY, sand: process.env.SAND_EGRESS_TUNNEL_PROXY_ADDR };

afterEach(() => {
  if (prev.proxy === undefined) delete process.env.LIVE_E2E_PROXY;
  else process.env.LIVE_E2E_PROXY = prev.proxy;
  if (prev.sand === undefined) delete process.env.SAND_EGRESS_TUNNEL_PROXY_ADDR;
  else process.env.SAND_EGRESS_TUNNEL_PROXY_ADDR = prev.sand;
});

describe("live browser network settings (r5s harness)", () => {
  it("applies proxy, QUIC off, host-resolver rules, and blocked service workers", () => {
    delete process.env.SAND_EGRESS_TUNNEL_PROXY_ADDR;
    process.env.LIVE_E2E_PROXY = "127.0.0.1:8791";
    expect(liveEgressServer()).toBe("http://127.0.0.1:8791");
    expect(liveChromeArgs()).toEqual([
      "--no-sandbox",
      "--disable-dev-shm-usage",
      "--disable-quic",
      "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1, EXCLUDE ::1",
    ]);
    const opts = liveContextOptions({ recordHar: { path: "/tmp/x.har", mode: "full", content: "omit" } });
    expect(opts.serviceWorkers).toBe("block");
    expect(opts.proxy).toEqual({ server: "http://127.0.0.1:8791", bypass: "localhost,127.0.0.1,[::1]" });
    expect(opts.viewport).toEqual({ width: 1280, height: 900 });
    expect(opts.recordHar).toMatchObject({ path: "/tmp/x.har" });
  });

  it("accepts only Calibration /share/ links and never mentions the hash in errors", () => {
    const ok = assertCalibrationShareUrl("/share/#secret-key", "https://cal.scionbase.ai");
    expect(ok.origin).toBe("https://cal.scionbase.ai");
    expect(ok.pathname).toBe("/share/");
    expect(ok.hash).toBe("#secret-key");
    expect(() => assertCalibrationShareUrl("https://provenstorage.scionbase.ai/share/#secret-key")).toThrow(/mainnet host/);
    try {
      assertCalibrationShareUrl("https://provenstorage.scionbase.ai/share/#secret-key");
    } catch (error) {
      expect((error as Error).message).not.toContain("secret-key");
    }
    expect(() => assertCalibrationShareUrl("https://cal.scionbase.ai/identity/#x")).toThrow(/expected \/share/);
  });
});
