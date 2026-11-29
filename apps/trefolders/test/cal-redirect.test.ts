import { describe, expect, it } from "vitest";
import { calibrationRedirectUrl } from "../src/cal-redirect.js";

describe("calibrationRedirectUrl", () => {
  it("sends legacy share and wallet links from fifolders.scionbase.ai to cal.scionbase.ai", () => {
    expect(calibrationRedirectUrl("https://fifolders.scionbase.ai/share/?cid=abc#frag")).toBe(
      "https://cal.scionbase.ai/share/?cid=abc#frag",
    );
    expect(calibrationRedirectUrl("https://fifolders.scionbase.ai/share/?cid=abc&chain=calibration#h")).toBe(
      "https://cal.scionbase.ai/share/?cid=abc&chain=calibration#h",
    );
    expect(calibrationRedirectUrl("https://fifolders.scionbase.ai/wallet/")).toBe("https://cal.scionbase.ai/wallet/");
    expect(calibrationRedirectUrl("https://fifolders.scionbase.ai/wallet/?role=iframe")).toBe(
      "https://cal.scionbase.ai/wallet/?role=iframe",
    );
  });

  it("leaves mainnet links and other hosts alone", () => {
    expect(calibrationRedirectUrl("https://fifolders.scionbase.ai/share/?cid=abc&chain=mainnet#h")).toBeNull();
    expect(calibrationRedirectUrl("https://fifolders.scionbase.ai/wallet/?chain=mainnet")).toBeNull();
    expect(calibrationRedirectUrl("https://fifolders.scionbase.ai/")).toBeNull();
    expect(calibrationRedirectUrl("https://cal.scionbase.ai/share/?cid=abc")).toBeNull();
    expect(calibrationRedirectUrl("http://localhost:4173/share/")).toBeNull();
  });
});
