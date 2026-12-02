import { describe, expect, it } from "vitest";
import { sponsorNetworkForRequest, sponsorPathForRequest } from "../sponsor/network-route.js";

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
