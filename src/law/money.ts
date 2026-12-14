/**
 * How a payment for building tokens splits, and what building costs
 * (LAWS/civil/money.md). Pure, so the law parser, the server and the tests
 * share one definition.
 *
 * A dollar paid is a dollar of building balance. For a payment of P whole cents:
 *   credit    = P x 10,000 micro-dollars of building balance
 *   reserve   = ceil(P x reserveShare), posted first
 *   cost      = ceil(P / (1 + surcharge)) cents: the part of the price that pays for computing
 *   surcharge = P - reserve - cost, posted to the treasury
 * The credit is the citizen's own prepaid building money and enters no ledger.
 * The surcharge is taken again as the balance is spent: whatever building uses
 * is drawn at its cost x (1 + surcharge), rounded up to the micro-dollar.
 */

/** Micro-dollars in one cent. One dollar is 1,000,000. */
export const MICROS_PER_CENT = 10_000;

export interface TokenSplit {
  priceCents: number;
  reserveCents: number;
  surchargeCents: number;
  /** Building balance bought, in micro-dollars: the whole payment, dollar for dollar. */
  creditMicros: number;
  /** The cost part of the price, in whole cents: what the balance will pay the world's computers. It enters neither fund. */
  costCents: number;
}

/** The largest number of micro-dollars c with c x (1 + surcharge) <= P x 10,000, checked in both directions against float error. */
function costMicrosIn(priceCents: number, surcharge: number): number {
  const budget = priceCents * MICROS_PER_CENT;
  let c = Math.floor(budget / (1 + surcharge));
  while (c > 0 && c * (1 + surcharge) > budget) c -= 1;
  while ((c + 1) * (1 + surcharge) <= budget) c += 1;
  return c;
}

/**
 * Splits a token payment, or returns null if the law's numbers would push the
 * surcharge below zero (the reserve's share larger than the surcharge's part).
 */
export function tryTokenSplit(priceCents: number, surcharge: number, reserveShare: number): TokenSplit | null {
  if (!Number.isSafeInteger(priceCents) || priceCents <= 0) return null;
  if (!(surcharge >= 0) || !(reserveShare >= 0 && reserveShare < 1)) return null;
  const reserveCents = Math.ceil(priceCents * reserveShare);
  const costCents = Math.ceil(costMicrosIn(priceCents, surcharge) / MICROS_PER_CENT);
  const surchargeCents = priceCents - reserveCents - costCents;
  if (surchargeCents < 0) return null;
  return { priceCents, reserveCents, surchargeCents, creditMicros: priceCents * MICROS_PER_CENT, costCents };
}

/** Like tryTokenSplit, but throws a plain message when the law's numbers do not work. */
export function tokenSplit(priceCents: number, surcharge: number, reserveShare: number): TokenSplit {
  const split = tryTokenSplit(priceCents, surcharge, reserveShare);
  if (split === null) {
    throw new Error(
      `A token payment of ${priceCents} cents cannot be split: with a surcharge of ${surcharge} and a reserve share of ${reserveShare}, ` +
        "the reserve's share would be larger than the surcharge, so the surcharge would fall below zero.",
    );
  }
  return split;
}

/**
 * What building that cost `costMicros` to run draws from a balance: the cost
 * plus the surcharge, rounded up to the micro-dollar. Never below cost.
 */
export function priceMicros(costMicros: number, surcharge: number): number {
  if (!Number.isSafeInteger(costMicros) || costMicros < 0) throw new Error("A cost is a whole number of micro-dollars, zero or more.");
  if (!(surcharge >= 0)) throw new Error("The surcharge cannot be below zero.");
  const exact = costMicros * (1 + surcharge);
  const near = Math.round(exact);
  // Float error must not round a whole number up: 1,000 x 1.3 is 1,300, not 1,301.
  const price = Math.abs(exact - near) <= 1e-9 * Math.max(1, exact) ? near : Math.ceil(exact);
  return Math.max(costMicros, price);
}

/**
 * What a check that ran `ms` milliseconds draws, in micro-dollars: its time at
 * the money law's rate a second, plus the surcharge, rounded up once. Never
 * below what `checkCostMicros` records as its cost.
 */
export function checkPriceMicros(ms: number, usdPerSecond: number, surcharge: number): number {
  if (!(surcharge >= 0)) throw new Error("The surcharge cannot be below zero.");
  const cost = checkCostMicros(ms, usdPerSecond);
  const exact = (ms / 1000) * usdPerSecond * 1_000_000 * (1 + surcharge);
  const near = Math.round(exact);
  // Float error must not round a whole number up.
  const price = Math.abs(exact - near) <= 1e-9 * Math.max(1, exact) ? near : Math.ceil(exact);
  return Math.max(cost, price);
}

/** What a check that ran `ms` milliseconds cost to run, in micro-dollars, rounded up: the money law's rate a second. For the record; the price is `checkPriceMicros`. */
export function checkCostMicros(ms: number, usdPerSecond: number): number {
  if (!(ms >= 0) || !Number.isFinite(ms)) throw new Error("A check's time is a number of milliseconds, zero or more.");
  const exact = (ms / 1000) * usdPerSecond * 1_000_000;
  const near = Math.round(exact);
  return Math.abs(exact - near) <= 1e-9 * Math.max(1, exact) ? near : Math.ceil(exact);
}
