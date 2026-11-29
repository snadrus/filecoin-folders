import { afterEach, describe, expect, it } from "vitest";
import {
  FRESH_LOGIN_MS,
  clearFreshLogin,
  clearSession,
  isFreshLogin,
  markFreshLogin,
  sessionLoginStorageKey,
} from "../src/persist.js";

const CHAIN = 314159;
const ROOT = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";

afterEach(() => {
  clearFreshLogin(CHAIN, ROOT);
  clearSession(CHAIN, ROOT);
});

describe("fresh login receipt", () => {
  it("survives a simulated reload (in-memory map is gone)", () => {
    expect(isFreshLogin(CHAIN, ROOT)).toBe(false);
    markFreshLogin(CHAIN, ROOT, 1_000);
    expect(isFreshLogin(CHAIN, ROOT, 1_000)).toBe(true);
    // A new page only has localStorage, not confirmedLogins.
    expect(localStorage.getItem(sessionLoginStorageKey(CHAIN, ROOT))).toBe("1000");
    expect(isFreshLogin(CHAIN, ROOT, 1_000 + FRESH_LOGIN_MS - 1)).toBe(true);
  });

  it("expires after the fresh-login window and is cleared", () => {
    markFreshLogin(CHAIN, ROOT, 1_000);
    expect(isFreshLogin(CHAIN, ROOT, 1_000 + FRESH_LOGIN_MS)).toBe(false);
    expect(localStorage.getItem(sessionLoginStorageKey(CHAIN, ROOT))).toBeNull();
  });

  it("is cleared when the session is wiped", () => {
    markFreshLogin(CHAIN, ROOT);
    clearSession(CHAIN, ROOT);
    expect(isFreshLogin(CHAIN, ROOT)).toBe(false);
  });
});
