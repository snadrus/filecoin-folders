import { afterEach, describe, expect, it, vi } from "vitest";
import {
  legacyValueBelongs,
  namespacedScope,
  namespacedStorageKey,
  readNamespacedStorage,
  readScopedStorage,
  writeNamespacedStorage,
} from "../src/storage-keys.js";

afterEach(() => {
  vi.unstubAllEnvs();
  localStorage.clear();
});

describe("storage key namespacing", () => {
  it("suffixes keys with the network chainId", () => {
    expect(namespacedStorageKey("fifolders:ops", "calibration")).toBe("fifolders:ops:314159");
    expect(namespacedStorageKey("fifolders:ops", "mainnet")).toBe("fifolders:ops:314");
    expect(namespacedScope("0xabc:My Drive", "calibration")).toBe("314159:0xabc:My Drive");
    expect(namespacedScope("0xabc:My Drive", "mainnet")).toBe("314:0xabc:My Drive");
  });

  it("adopts untagged legacy values onto Calibration, never onto mainnet (except passkeys)", () => {
    localStorage.setItem("fifolders:ops", JSON.stringify({ v: 1, ops: [] }));
    expect(readNamespacedStorage("fifolders:ops", "calibration")).toContain('"ops"');
    expect(localStorage.getItem("fifolders:ops:314159")).toContain('"ops"');
    localStorage.clear();
    localStorage.setItem("fifolders:ops", JSON.stringify({ v: 1, ops: [] }));
    expect(readNamespacedStorage("fifolders:ops", "mainnet")).toBeNull();
    expect(localStorage.getItem("fifolders:ops:314")).toBeNull();
    localStorage.setItem("fifolders:passkey", JSON.stringify({ id: "cred" }));
    expect(readNamespacedStorage("fifolders:passkey", "mainnet")).toContain("cred");
  });

  it("adopts tagged or Stripe session values only for the matching network", () => {
    expect(legacyValueBelongs(JSON.stringify({ chain: "mainnet" }), "mainnet")).toBe(true);
    expect(legacyValueBelongs(JSON.stringify({ chain: "mainnet" }), "calibration")).toBe(false);
    expect(legacyValueBelongs("cs_live_abc", "mainnet")).toBe(true);
    expect(legacyValueBelongs("cs_live_abc", "calibration")).toBe(false);
    expect(legacyValueBelongs("cs_test_abc", "calibration")).toBe(true);
    localStorage.setItem("fifolders:checkout", "cs_live_abc");
    expect(readNamespacedStorage("fifolders:checkout", "mainnet")).toBe("cs_live_abc");
    expect(readNamespacedStorage("fifolders:checkout", "calibration")).toBeNull();
  });

  it("adopts unscoped catalog keys only for Calibration", () => {
    localStorage.setItem("fifolders:copies:0xabc:My Drive", JSON.stringify({ baga: [] }));
    expect(readScopedStorage("fifolders:copies:", "314159:0xabc:My Drive")).toContain("baga");
    localStorage.clear();
    localStorage.setItem("fifolders:copies:0xabc:My Drive", JSON.stringify({ baga: [] }));
    expect(readScopedStorage("fifolders:copies:", "314:0xabc:My Drive")).toBeNull();
  });

  it("writes only the namespaced key", () => {
    writeNamespacedStorage("fifolders:ops", "{}", "mainnet");
    expect(localStorage.getItem("fifolders:ops")).toBeNull();
    expect(localStorage.getItem("fifolders:ops:314")).toBe("{}");
  });
});
