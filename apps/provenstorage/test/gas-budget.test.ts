import { describe, expect, it } from "vitest";
import {
  emptyGasState,
  lifetimeCapWei,
  limitsFromEnv,
  releaseGas,
  resetLifetimeCounters,
  pruneStaleReservations,
  reserveGas,
  reservedCostWei,
  settleGas,
  GasBudgetError,
} from "../sponsor/gas-budget.js";

const limits = limitsFromEnv({
  SPONSOR_GAS_HOURLY_FIL: "0.01",
  SPONSOR_GAS_BURST_FIL: "0.02",
  SPONSOR_GAS_DAILY_FIL: "0.05",
  SPONSOR_GAS_LIFETIME_BASE_FIL: "0.01",
  SPONSOR_GAS_LIFETIME_PER_PURCHASE_FIL: "0.002",
  SPONSOR_GAS_TX_MAX_GAS: "1000000",
  SPONSOR_GAS_TX_MAX_FEE_FIL: "0.01",
  SPONSOR_GAS_SESSION_DAILY_FIL: "0.015",
  SPONSOR_GAS_IP_HOURLY_FIL: "0.02",
  SPONSOR_GAS_FIL_FLOOR_FIL: "0.05",
});
const fil = (n: string) => limitsFromEnv({ SPONSOR_GAS_HOURLY_FIL: n }).hourlyWei;
const now0 = 1_700_000_000_000;

describe("gas budget", () => {
  it("reserves estimate×1.3×maxFee and settles the actual, refunding unused tokens", () => {
    expect(reservedCostWei(1_000_000n, 10n ** 9n)).toBe(1_300_000n * 10n ** 9n);
    const state = emptyGasState();
    const cost = reservedCostWei(100_000n, 10n ** 9n); // 0.00013 FIL
    reserveGas(state, limits, {
      account: "0xabc",
      reservationId: "r1",
      costWei: cost,
      gas: 100_000n,
      maxFeePerGas: 10n ** 9n,
      lifetimeCapWei: lifetimeCapWei(0, limits),
      sponsorFilWei: fil("1"),
      now: now0,
    });
    expect(state.reservations.r1?.amount).toBe(cost.toString());
    settleGas(state, "r1", cost / 2n);
    expect(state.reservations.r1).toBeUndefined();
    expect(state.accounts["0xabc"]!.dayUsed).toBe((cost / 2n).toString());
  });

  it("trips hourly, daily, lifetime, tx, session, ip and fil-floor with Retry-After", () => {
    const tight = limitsFromEnv({
      SPONSOR_GAS_HOURLY_FIL: "0.001",
      SPONSOR_GAS_BURST_FIL: "0.001",
      SPONSOR_GAS_DAILY_FIL: "1",
      SPONSOR_GAS_LIFETIME_BASE_FIL: "1",
      SPONSOR_GAS_TX_MAX_GAS: "100",
      SPONSOR_GAS_TX_MAX_FEE_FIL: "0.0000000000001",
      SPONSOR_GAS_FIL_FLOOR_FIL: "0.5",
    });
    const state = emptyGasState();
    const base = {
      account: "0x1",
      reservationId: "a",
      costWei: 10n ** 15n,
      gas: 50n,
      maxFeePerGas: 1n,
      lifetimeCapWei: 10n ** 18n,
      sponsorFilWei: 10n ** 18n,
      now: now0,
    };
    try {
      reserveGas(state, tight, { ...base, gas: 200n });
      throw new Error("expected throw");
    } catch (e) {
      expect(e).toBeInstanceOf(GasBudgetError);
      expect((e as GasBudgetError).limit).toBe("tx-gas");
      expect((e as GasBudgetError).status).toBe(429);
    }
    try {
      reserveGas(state, tight, { ...base, costWei: 10n ** 16n, gas: 50n });
      throw new Error("expected throw");
    } catch (e) {
      expect((e as GasBudgetError).limit).toBe("tx-fee");
    }
    try {
      reserveGas(state, tight, { ...base, sponsorFilWei: 10n ** 17n }); // 0.1 < 0.5 floor
      throw new Error("expected throw");
    } catch (e) {
      expect((e as GasBudgetError).limit).toBe("fil-floor");
      expect((e as GasBudgetError).retryAfter).toBeGreaterThan(0);
    }
    const hour = limitsFromEnv({
      SPONSOR_GAS_HOURLY_FIL: "0.001",
      SPONSOR_GAS_BURST_FIL: "0.001",
      SPONSOR_GAS_DAILY_FIL: "1",
      SPONSOR_GAS_LIFETIME_BASE_FIL: "1",
      SPONSOR_GAS_TX_MAX_FEE_FIL: "1",
      SPONSOR_GAS_FIL_FLOOR_FIL: "0",
    });
    const s2 = emptyGasState();
    reserveGas(s2, hour, { ...base, costWei: 10n ** 15n, reservationId: "h1" }); // 0.001 = burst
    try {
      reserveGas(s2, hour, { ...base, costWei: 1n, reservationId: "h2" });
      throw new Error("expected throw");
    } catch (e) {
      expect((e as GasBudgetError).limit).toBe("hourly");
      expect((e as GasBudgetError).retryAfter).toBeGreaterThan(0);
    }
    releaseGas(s2, "h1");

    const day = limitsFromEnv({
      SPONSOR_GAS_HOURLY_FIL: "10",
      SPONSOR_GAS_BURST_FIL: "10",
      SPONSOR_GAS_DAILY_FIL: "0.002",
      SPONSOR_GAS_LIFETIME_BASE_FIL: "1",
      SPONSOR_GAS_TX_MAX_FEE_FIL: "1",
      SPONSOR_GAS_FIL_FLOOR_FIL: "0",
    });
    const s3 = emptyGasState();
    reserveGas(s3, day, { ...base, costWei: 2n * 10n ** 15n, reservationId: "d1" });
    try {
      reserveGas(s3, day, { ...base, costWei: 1n, reservationId: "d2" });
      throw new Error("expected throw");
    } catch (e) {
      expect((e as GasBudgetError).limit).toBe("daily");
    }

    const life = limitsFromEnv({
      SPONSOR_GAS_HOURLY_FIL: "10",
      SPONSOR_GAS_BURST_FIL: "10",
      SPONSOR_GAS_DAILY_FIL: "10",
      SPONSOR_GAS_LIFETIME_BASE_FIL: "0.001",
      SPONSOR_GAS_LIFETIME_PER_PURCHASE_FIL: "0.002",
      SPONSOR_GAS_TX_MAX_FEE_FIL: "1",
      SPONSOR_GAS_FIL_FLOOR_FIL: "0",
    });
    expect(limitsFromEnv({}).sessionCallDailyWei).toBe(10n ** 17n); // 0.1 FIL default
    expect(lifetimeCapWei(0, life)).toBe(10n ** 15n);
    expect(lifetimeCapWei(3, life)).toBe(7n * 10n ** 15n);
    const s4 = emptyGasState();
    reserveGas(s4, life, { ...base, costWei: 10n ** 15n, lifetimeCapWei: lifetimeCapWei(0, life), reservationId: "l1" });
    settleGas(s4, "l1", 10n ** 15n);
    try {
      reserveGas(s4, life, { ...base, costWei: 1n, lifetimeCapWei: lifetimeCapWei(0, life), reservationId: "l2" });
      throw new Error("expected throw");
    } catch (e) {
      expect((e as GasBudgetError).limit).toBe("lifetime");
    }

    const sess = limitsFromEnv({
      SPONSOR_GAS_HOURLY_FIL: "10",
      SPONSOR_GAS_BURST_FIL: "10",
      SPONSOR_GAS_DAILY_FIL: "10",
      SPONSOR_GAS_LIFETIME_BASE_FIL: "10",
      SPONSOR_GAS_SESSION_DAILY_FIL: "0.001",
      SPONSOR_GAS_TX_MAX_FEE_FIL: "1",
      SPONSOR_GAS_FIL_FLOOR_FIL: "0",
    });
    const s5 = emptyGasState();
    reserveGas(s5, sess, { ...base, costWei: 10n ** 15n, sessionKey: "0x55", reservationId: "s1" });
    try {
      reserveGas(s5, sess, { ...base, costWei: 1n, sessionKey: "0x55", reservationId: "s2" });
      throw new Error("expected throw");
    } catch (e) {
      expect((e as GasBudgetError).limit).toBe("session");
    }

    const ip = limitsFromEnv({
      SPONSOR_GAS_HOURLY_FIL: "10",
      SPONSOR_GAS_BURST_FIL: "10",
      SPONSOR_GAS_DAILY_FIL: "10",
      SPONSOR_GAS_LIFETIME_BASE_FIL: "10",
      SPONSOR_GAS_IP_HOURLY_FIL: "0.001",
      SPONSOR_GAS_TX_MAX_FEE_FIL: "1",
      SPONSOR_GAS_FIL_FLOOR_FIL: "0",
    });
    const s6 = emptyGasState();
    reserveGas(s6, ip, { ...base, costWei: 10n ** 15n, ip: "1.2.3.4", reservationId: "i1" });
    try {
      reserveGas(s6, ip, { ...base, costWei: 1n, ip: "1.2.3.4", reservationId: "i2" });
      throw new Error("expected throw");
    } catch (e) {
      expect((e as GasBudgetError).limit).toBe("ip");
    }
  });

  it("applies the 1B gas cap only when reserveGas is given the terminateService override", () => {
    const defaults = limitsFromEnv({
      SPONSOR_GAS_HOURLY_FIL: "1",
      SPONSOR_GAS_BURST_FIL: "1",
      SPONSOR_GAS_DAILY_FIL: "1",
      SPONSOR_GAS_LIFETIME_BASE_FIL: "1",
      SPONSOR_GAS_TX_MAX_FEE_FIL: "1",
      SPONSOR_GAS_FIL_FLOOR_FIL: "0.05",
    });
    expect(defaults.txMaxGas).toBe(500_000_000n);
    expect(defaults.txMaxGasTerminate).toBe(1_000_000_000n);
    const gas = 573_540_834n; // observed live on Calibration for sponsored terminateService
    const maxFeePerGas = 100n;
    const cost = reservedCostWei(gas, maxFeePerGas);
    const base = {
      account: "0xabc",
      costWei: cost,
      gas,
      maxFeePerGas,
      lifetimeCapWei: lifetimeCapWei(1, defaults),
      sponsorFilWei: fil("1"),
      now: now0,
    };
    try {
      reserveGas(emptyGasState(), defaults, { ...base, reservationId: "ordinary" });
      throw new Error("expected throw");
    } catch (e) {
      expect((e as GasBudgetError).limit).toBe("tx-gas");
    }
    const state = emptyGasState();
    reserveGas(state, defaults, { ...base, reservationId: "term", txMaxGas: defaults.txMaxGasTerminate });
    expect(state.reservations.term?.amount).toBe(cost.toString());
    try {
      reserveGas(state, defaults, {
        ...base,
        reservationId: "over",
        costWei: 1n,
        gas: 1_000_000_001n,
        txMaxGas: defaults.txMaxGasTerminate,
      });
      throw new Error("expected throw");
    } catch (e) {
      expect((e as GasBudgetError).limit).toBe("tx-gas");
    }
  });
});

describe("session-call gas accounting", () => {
  const roomy = limitsFromEnv({
    SPONSOR_GAS_HOURLY_FIL: "10",
    SPONSOR_GAS_BURST_FIL: "10",
    SPONSOR_GAS_DAILY_FIL: "0.05",
    SPONSOR_GAS_LIFETIME_BASE_FIL: "0.001",
    SPONSOR_GAS_SESSION_DAILY_FIL: "0.02",
    SPONSOR_GAS_SESSION_CALL_DAILY_FIL: "1",
    SPONSOR_GAS_TX_MAX_FEE_FIL: "1",
    SPONSOR_GAS_FIL_FLOOR_FIL: "0",
    SPONSOR_GAS_IP_HOURLY_FIL: "10",
  });
  const base = { account: "0xabc", gas: 1n, maxFeePerGas: 1n, lifetimeCapWei: lifetimeCapWei(1, roomy), sponsorFilWei: 10n ** 21n, now: now0 };
  const limit = (fn: () => void) => {
    try {
      fn();
    } catch (e) {
      return (e as GasBudgetError).limit;
    }
    return undefined;
  };

  it("session calls skip the lifetime cap and the owner daily cap, up to the per-day backstop", () => {
    const state = emptyGasState();
    reserveGas(state, roomy, { ...base, costWei: 10n ** 15n, reservationId: "o1" });
    settleGas(state, "o1", 10n ** 15n);
    // Owner-signed: the lifetime cap is spent.
    expect(limit(() => reserveGas(state, roomy, { ...base, costWei: 10n ** 16n, reservationId: "o2" }))).toBe("lifetime");
    // Session call: unaffected by it, and by the 0.02/day per-session rule.
    for (let i = 0; i < 5; i += 1) {
      reserveGas(state, roomy, { ...base, costWei: 10n ** 17n, reservationId: `a${i}`, sessionCall: true, sessionKey: "0xkey" });
      settleGas(state, `a${i}`, 10n ** 17n);
    }
    const row = state.accounts["0xabc"]! as { dayUsed: string; allowDayUsed?: string; allowLife?: string; life?: string };
    expect(row.dayUsed).toBe((10n ** 15n).toString()); // owner counters untouched
    expect(row.life).toBe((10n ** 15n).toString());
    expect(row.allowDayUsed).toBe((5n * 10n ** 17n).toString());
    expect(row.allowLife).toBe((5n * 10n ** 17n).toString());
    // The much higher per-day backstop is the only cumulative cap left.
    reserveGas(state, roomy, { ...base, costWei: 4n * 10n ** 17n, reservationId: "a5", sessionCall: true, sessionKey: "0xkey" });
    expect(limit(() => reserveGas(state, roomy, { ...base, costWei: 2n * 10n ** 17n, reservationId: "a6", sessionCall: true, sessionKey: "0xkey" }))).toBe("daily");
    releaseGas(state, "a5");
    expect(state.accounts["0xabc"]!.allowReserved).toBe("0");
  });

  it("still enforces hourly, per-tx fee and per-IP limits on session calls", () => {
    const tight = limitsFromEnv({ SPONSOR_GAS_HOURLY_FIL: "0.001", SPONSOR_GAS_BURST_FIL: "0.001", SPONSOR_GAS_TX_MAX_FEE_FIL: "0.0005", SPONSOR_GAS_FIL_FLOOR_FIL: "0", SPONSOR_GAS_IP_HOURLY_FIL: "0.0007" });
    const state = emptyGasState();
    expect(limit(() => reserveGas(state, tight, { ...base, costWei: 10n ** 15n, reservationId: "t1", sessionCall: true }))).toBe("tx-fee");
    expect(limit(() => reserveGas(state, tight, { ...base, costWei: 4n * 10n ** 14n, reservationId: "t2", sessionCall: true, ip: "1.2.3.4" }))).toBeUndefined();
    expect(limit(() => reserveGas(state, tight, { ...base, costWei: 4n * 10n ** 14n, reservationId: "t3", sessionCall: true, ip: "1.2.3.4" }))).toBe("ip");
    expect(limit(() => reserveGas(state, tight, { ...base, costWei: 4n * 10n ** 14n, reservationId: "t4", sessionCall: true }))).toBeUndefined();
    expect(limit(() => reserveGas(state, tight, { ...base, costWei: 4n * 10n ** 14n, reservationId: "t5", sessionCall: true }))).toBe("hourly");
  });

  it("clears the stored lifetime counters exactly once", () => {
    const state = emptyGasState();
    reserveGas(state, roomy, { ...base, costWei: 10n ** 15n, reservationId: "o1" });
    settleGas(state, "o1", 10n ** 15n);
    expect((state.accounts["0xabc"] as { life?: string }).life).toBe((10n ** 15n).toString());
    expect(resetLifetimeCounters(state, now0)).toBe(1);
    expect((state.accounts["0xabc"] as { life?: string }).life).toBe("0");
    reserveGas(state, roomy, { ...base, costWei: 10n ** 14n, reservationId: "o2" });
    settleGas(state, "o2", 10n ** 14n);
    expect(resetLifetimeCounters(state, now0)).toBe(0); // second run is a no-op
    expect((state.accounts["0xabc"] as { life?: string }).life).toBe((10n ** 14n).toString());
  });

  it("a leaked reservation no longer locks an account: pruned when stale and recomputed on the one-time reset", () => {
    const state = emptyGasState();
    reserveGas(state, roomy, { ...base, costWei: 2n * 10n ** 15n, reservationId: "leak" }); // never settled
    expect(limit(() => reserveGas(state, roomy, { ...base, costWei: 2n * 10n ** 15n, reservationId: "n1", now: now0 + 60_000 }))).toBe("lifetime");
    expect(resetLifetimeCounters(state, now0 + 60_000)).toBe(0); // no settled life, but the hold is recomputed (still live)
    expect(state.accounts["0xabc"]!.reserved).toBe((2n * 10n ** 15n).toString());
    expect(pruneStaleReservations(state, now0 + 2 * 3_600_000)).toBe(1);
    expect(state.accounts["0xabc"]!.reserved).toBe("0");
    reserveGas(state, roomy, { ...base, costWei: 10n ** 15n, reservationId: "n2", now: now0 + 2 * 3_600_000 });
  });
});
