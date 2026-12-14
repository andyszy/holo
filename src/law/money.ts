/**
 * How a payment for building tokens splits (LAWS/civil/money.md). Pure, so the
 * law parser, the server and the tests share one definition.
 *
 * For a payment of P whole cents:
 *   reserve   = ceil(P x reserveShare), posted first
 *   credit    = floor(P x 10,000 / (1 + surcharge)) micro-dollars of model cost
 *   surcharge = P - reserve - ceil(credit / 10,000)
 * The credit is the citizen's own prepaid building money and enters no ledger.
 */

/** Micro-dollars in one cent. One dollar of model cost is 1,000,000. */
export const MICROS_PER_CENT = 10_000;

export interface TokenSplit {
  priceCents: number;
  reserveCents: number;
  surchargeCents: number;
  /** Model cost bought, in micro-dollars. */
  creditMicros: number;
  /** The credit rounded up to whole cents: the cost part of the price. */
  costCents: number;
  /**
   * The part of the last cent of cost that buys no credit, in micro-dollars
   * (costCents x 10,000 - creditMicros). It stays in no fund and on no
   * balance; it is recorded so that reserve + surcharge + credit + rounding is
   * exactly the payment, micro-dollar for micro-dollar.
   */
  roundingMicros: number;
}

/** The largest credit c with c x (1 + surcharge) <= P x 10,000, checked in both directions against float error. */
function creditFor(priceCents: number, surcharge: number): number {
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
  const creditMicros = creditFor(priceCents, surcharge);
  const costCents = Math.ceil(creditMicros / MICROS_PER_CENT);
  const surchargeCents = priceCents - reserveCents - costCents;
  if (surchargeCents < 0) return null;
  return { priceCents, reserveCents, surchargeCents, creditMicros, costCents, roundingMicros: costCents * MICROS_PER_CENT - creditMicros };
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
