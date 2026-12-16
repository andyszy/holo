/**
 * How the Billing page words a transaction (convex/billing.ts) and its amount.
 * Pure, so the tests can read it.
 */
import type { TransactionRow } from "../../../../../convex/billing";

/**
 * What a draw on the balance paid for, by the event kind that drew it
 * (DRAW_KINDS in convex/tokens.ts). A new kind of draw needs one entry here.
 * `note` is the build's name or memo the event carries, when it has one.
 */
export const DRAW_LABELS: Record<string, (note: string | null) => string> = {
  "tokens.drawn": (note) => (note ? `A build: ${note}` : "A build"),
  "check.charged": (note) => `A check: ${note ?? "a plan"}`,
  "agent.reserved": () => "Held for a session with the built-in agent",
  "invite.made": () => "Gifts set aside for an invitation",
};

const CARD_BRANDS: Record<string, string> = {
  amex: "American Express",
  cartes_bancaires: "Cartes Bancaires",
  diners: "Diners Club",
  discover: "Discover",
  eftpos_au: "eftpos",
  jcb: "JCB",
  link: "Link",
  mastercard: "Mastercard",
  unionpay: "UnionPay",
  visa: "Visa",
};

/** "Visa ending 4242, expires 8/2028". */
export function cardLine(card: { brand: string; last4: string; expMonth: number; expYear: number }): string {
  const brand = CARD_BRANDS[card.brand] ?? "Card";
  return `${brand} ending ${card.last4}, expires ${card.expMonth}/${card.expYear}`;
}

const MICROS = 1_000_000;

/**
 * An amount in micro-dollars with its sign: "+$3.85", "−$1.00", "$0.00".
 * Under a cent it shows the digits it needs, so a tiny draw never reads as
 * nothing: "−$0.0004".
 */
export function signedUsd(micros: number): string {
  if (micros === 0) return "$0.00";
  const abs = Math.abs(micros);
  const digits = abs < 10_000 ? (abs / MICROS).toFixed(6).replace(/0+$/, "") : (abs / MICROS).toFixed(2);
  return `${micros < 0 ? "−" : "+"}$${digits}`;
}

/** A row's amount as the page shows it. A gift given moved nothing on this page, so its amount carries no sign. */
export function rowAmount(row: TransactionRow): string {
  return row.kind === "giftGiven" ? signedUsd(row.micros).replace(/^\+/, "") : signedUsd(row.micros);
}

function cents(c: number): string {
  return `$${(c / 100).toFixed(2)}`;
}

function people(n: number): string {
  return n === 1 ? "1 person" : `${n} people`;
}

function monthFrom(ms: number): string {
  return new Date(ms).toLocaleDateString(undefined, { month: "long", day: "numeric" });
}

/** The row in plain words. */
export function rowLabel(row: TransactionRow): string {
  switch (row.kind) {
    case "pack":
      return row.packUsd === undefined ? "Bought building tokens" : `Bought a $${row.packUsd} pack of building tokens`;
    case "gift":
      return row.note ? `A gift of building balance: ${row.note}` : "A gift of building balance";
    case "check":
      return row.note ? `A check: ${row.note}` : "A check";
    case "setAside":
      return row.people === undefined ? "Gifts set aside for an invitation" : `Gifts set aside for an invitation for ${people(row.people)}`;
    case "giftsPaid":
      return row.people === undefined ? "Paid for an invitation's gifts" : `Paid for the gifts on an invitation for ${people(row.people)}`;
    case "giftIn":
      return row.who ? `A gift from ${row.who}` : "A gift with your invitation";
    case "giftGiven":
      return row.who ? `Your gift to ${row.who}, received` : "Your gift, received";
    case "giftBack":
      if (row.drawKind === "agent.settled") return `The built-in agent's unused hold, back in your balance (it ${row.note})`;
      return "Gifts for places no one took, back in your balance";
    case "draw": {
      const label = row.drawKind ? DRAW_LABELS[row.drawKind] : undefined;
      if (label) return label(row.note ?? null);
      return row.note ? `Drawn from your balance: ${row.note}` : "Drawn from your balance";
    }
    case "dues": {
      const what = row.periodStart === undefined ? "Dues" : `Dues for the month from ${monthFrom(row.periodStart)}`;
      return row.micros === 0 ? `${what}, nothing to pay` : what;
    }
    case "refund":
    case "dispute": {
      const amount = cents(row.takenBackCents ?? 0);
      const paidFor = row.for === "dues" ? "dues" : row.for === "gifts" ? "an invitation's gifts" : "building tokens";
      const what = row.kind === "refund" ? `Refund of ${amount} paid for ${paidFor}` : `Disputed payment of ${amount} for ${paidFor}`;
      // Money came back for gifts; what it took from the building balance is said beside it.
      return row.balanceMicros ? `${what}; ${signedUsd(row.balanceMicros)} in your building balance` : what;
    }
  }
}
