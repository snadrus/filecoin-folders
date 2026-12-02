import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { calibrationRedirectUrl, shareOrWalletRedirectUrl } from "../src/cal-redirect.js";

describe("shareOrWalletRedirectUrl", () => {
  it("sends legacy Calibration share and untagged wallet links from trefolder to cal", () => {
    expect(shareOrWalletRedirectUrl("https://trefolder.scionbase.ai/share/?cid=abc#frag")).toBe(
      "https://cal.scionbase.ai/share/?cid=abc#frag",
    );
    expect(shareOrWalletRedirectUrl("https://trefolder.scionbase.ai/share/?cid=abc&chain=calibration#h")).toBe(
      "https://cal.scionbase.ai/share/?cid=abc&chain=calibration#h",
    );
    expect(shareOrWalletRedirectUrl("https://trefolder.scionbase.ai/wallet/")).toBe("https://cal.scionbase.ai/wallet/");
    expect(shareOrWalletRedirectUrl("https://trefolder.scionbase.ai/wallet/?role=iframe")).toBe(
      "https://cal.scionbase.ai/wallet/?role=iframe",
    );
    expect(calibrationRedirectUrl("https://trefolder.scionbase.ai/wallet/?chain=calibration")).toBe(
      "https://cal.scionbase.ai/wallet/?chain=calibration",
    );
  });

  it("still treats the old fifolders host as mainnet (it 301s to provenstorage)", () => {
    expect(shareOrWalletRedirectUrl("https://fifolders.scionbase.ai/share/?cid=abc#frag")).toBe("https://cal.scionbase.ai/share/?cid=abc#frag");
    expect(shareOrWalletRedirectUrl("https://fifolders.scionbase.ai/wallet/?chain=mainnet")).toBeNull();
  });

  it("sends mainnet share and wallet links from cal to provenstorage", () => {
    expect(shareOrWalletRedirectUrl("https://cal.scionbase.ai/share/?cid=abc&chain=mainnet#h")).toBe(
      "https://provenstorage.scionbase.ai/share/?cid=abc&chain=mainnet#h",
    );
    expect(shareOrWalletRedirectUrl("https://cal.scionbase.ai/wallet/?chain=mainnet&role=iframe")).toBe(
      "https://provenstorage.scionbase.ai/wallet/?chain=mainnet&role=iframe",
    );
  });

  it("leaves matching hosts, other origins, and unknown chain values alone", () => {
    expect(shareOrWalletRedirectUrl("https://trefolder.scionbase.ai/share/?cid=abc&chain=mainnet#h")).toBeNull();
    expect(shareOrWalletRedirectUrl("https://trefolder.scionbase.ai/wallet/?chain=mainnet")).toBeNull();
    expect(shareOrWalletRedirectUrl("https://provenstorage.scionbase.ai/share/?cid=abc&chain=mainnet#h")).toBeNull();
    expect(shareOrWalletRedirectUrl("https://provenstorage.scionbase.ai/share/?cid=abc")).toBe("https://cal.scionbase.ai/share/?cid=abc");
    expect(shareOrWalletRedirectUrl("https://cal.scionbase.ai/share/?cid=abc")).toBeNull();
    expect(shareOrWalletRedirectUrl("https://cal.scionbase.ai/wallet/?role=iframe")).toBeNull();
    expect(shareOrWalletRedirectUrl("https://trefolder.scionbase.ai/")).toBeNull();
    expect(shareOrWalletRedirectUrl("http://localhost:4173/share/")).toBeNull();
    expect(shareOrWalletRedirectUrl("https://trefolder.scionbase.ai/share/?cid=abc&chain=ethereum")).toBeNull();
  });

  it("keeps public/cal-redirect.js in sync", () => {
    const source = readFileSync("public/cal-redirect.js", "utf8");
    const sandbox: { shareOrWalletRedirectUrl?: (href: string) => string | null } = {};
    const fn = new Function("globalThis", "location", source);
    fn(sandbox, { href: "http://localhost/" });
    expect(sandbox.shareOrWalletRedirectUrl!("https://trefolder.scionbase.ai/share/?cid=abc")).toBe(
      "https://cal.scionbase.ai/share/?cid=abc",
    );
    expect(sandbox.shareOrWalletRedirectUrl!("https://cal.scionbase.ai/share/?cid=abc&chain=mainnet")).toBe(
      "https://provenstorage.scionbase.ai/share/?cid=abc&chain=mainnet",
    );
    expect(sandbox.shareOrWalletRedirectUrl!("https://trefolder.scionbase.ai/wallet/?chain=mainnet")).toBeNull();
  });
});
