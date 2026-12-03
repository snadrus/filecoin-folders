/**
 * Local Pay-funds reservation ledger (Andy, t253u). Two adds that start together both read the same on-chain Pay
 * state (neither lockup is mined yet), so each would pass its funds check and together they could overspend.
 * Every add reserves its worst-case payer cost here before the check and releases it when the upload confirms or
 * fails. Nothing waits on chain: the next add's check simply counts what is already reserved for the same account.
 */

/** FWSS lockup period: 30 days of 30-second epochs. */
export const LOCKUP_EPOCHS = 30n * 2880n;

export interface PayerCost {
  lockupDelta: bigint;
  rateDelta: bigint;
  oneTime: bigint;
}

export interface Reservation {
  /** Worst-case USDFC (18 decimals) this add can lock or spend. */
  amount: bigint;
  /** Raw piece bytes of the add, for the SDK's pricing of the combined size. */
  bytes: bigint;
  /** Replace the pricing estimate with a provider-reported cost. */
  update(amount: bigint): void;
  release(): void;
}

export class ReservationLedger {
  #held = new Map<string, Set<Reservation>>();

  reserve(account: string, amount: bigint, bytes: bigint): Reservation {
    const key = account.toLowerCase();
    const set = this.#held.get(key) ?? new Set<Reservation>();
    this.#held.set(key, set);
    const entry: Reservation = {
      amount,
      bytes,
      update: (next) => {
        entry.amount = next;
      },
      release: () => {
        set.delete(entry);
        if (!set.size && this.#held.get(key) === set) this.#held.delete(key);
      },
    };
    set.add(entry);
    return entry;
  }

  /** What other in-flight adds of this account have reserved (excluding `self`). */
  others(account: string, self?: Reservation): { amount: bigint; bytes: bigint; count: number } {
    let amount = 0n;
    let bytes = 0n;
    let count = 0;
    for (const entry of this.#held.get(account.toLowerCase()) ?? []) {
      if (entry === self) continue;
      amount += entry.amount;
      bytes += entry.bytes;
      count += 1;
    }
    return { amount, bytes, count };
  }
}

/** Process-wide ledger: one per account across every storage adapter in this page. */
export const payReservations = new ReservationLedger();

/**
 * Worst case for one add, from the FWSS pricing the SDK already read: the effective rate for the whole data set
 * (an upper bound on the rate delta) over the lockup period, plus the hour of margin. A new data set's one-time fee is
 * not included because adds go to existing data sets.
 */
export function worstCaseCost(costs: { rate?: { perEpoch?: bigint } } | undefined, marginEpochs: bigint): bigint {
  const perEpoch = costs?.rate?.perEpoch;
  if (typeof perEpoch !== "bigint") return 0n;
  return perEpoch * (LOCKUP_EPOCHS + marginEpochs);
}

const toBig = (value: unknown): bigint | undefined => {
  if (typeof value === "bigint") return value >= 0n ? value : undefined;
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) return BigInt(value);
  if (typeof value === "string" && /^\d+$/.test(value)) return BigInt(value);
  return undefined;
};

/**
 * Feature-detect the worst-case payer cost Curio returns with the AddPieces 201 (`payerCost`, e.g.
 * `{ lockupDelta, rateDelta, oneTime }`). The field names may change, so look for the object by a loose key and its
 * members by loose names; anything unrecognized yields `undefined` and the pricing estimate stays.
 */
export function payerCostFrom(response: unknown): PayerCost | undefined {
  if (!response || typeof response !== "object") return undefined;
  const root = response as Record<string, unknown>;
  const holder = Object.entries(root).find(([key, value]) => /payer.?cost/i.test(key) && value && typeof value === "object");
  const cost = holder?.[1] as Record<string, unknown> | undefined;
  if (!cost) return undefined;
  const pick = (re: RegExp): bigint | undefined => {
    const hit = Object.entries(cost).find(([key]) => re.test(key));
    return hit ? toBig(hit[1]) : undefined;
  };
  const lockupDelta = pick(/lockup/i);
  const rateDelta = pick(/rate/i);
  const oneTime = pick(/one.?time|upfront|fee/i);
  if (lockupDelta === undefined && rateDelta === undefined && oneTime === undefined) return undefined;
  return { lockupDelta: lockupDelta ?? 0n, rateDelta: rateDelta ?? 0n, oneTime: oneTime ?? 0n };
}

/** USDFC this add can cost in the worst case, from a provider-reported {@link PayerCost}. */
export function payerCostAmount(cost: PayerCost, marginEpochs: bigint): bigint {
  return cost.lockupDelta + cost.oneTime + cost.rateDelta * marginEpochs;
}
