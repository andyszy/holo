/**
 * Every building balance, rebuilt from the log alone: the events in order,
 * read only for what their payloads record (LAWS/civil/money.md). The charter
 * tests compare this with the balances the server keeps. Balances are kept per
 * citizen in the one mode these tests use.
 */
import type { Doc } from "../../convex/_generated/dataModel";
import { CREDIT_KINDS, DRAW_KINDS } from "../../convex/tokens";

type Payload = Record<string, unknown>;

export function replayBalances(events: readonly Doc<"events">[]): Map<string, number> {
  const balances = new Map<string, number>();
  const add = (citizen: unknown, micros: unknown) => {
    if (typeof citizen !== "string" || typeof micros !== "number" || micros === 0) return;
    balances.set(citizen, (balances.get(citizen) ?? 0) + micros);
  };
  for (const e of [...events].sort((x, y) => x.seq - y.seq)) {
    const p = (e.payload ?? {}) as Payload;
    if (e.kind in CREDIT_KINDS) {
      if (e.kind === "tokens.purchased") add(p.citizen, p.creditMicros);
      else if (e.kind === "invite.cancelled" || e.kind === "invite.expired") add(p.citizen, p.giftBackMicros);
      else add(p.citizen, p.micros);
      continue;
    }
    const draw = DRAW_KINDS[e.kind];
    if (draw && e.author.kind === "citizen") {
      // A build drawn before a dollar was a dollar of balance recorded only its cost, and drew that.
      const micros = p[draw.field] ?? (e.kind === "tokens.drawn" ? p.modelCostMicros : undefined);
      if (typeof micros === "number") add(e.author.id, -micros);
      continue;
    }
    // Stripe took back a token pack: its share comes back, as far as the balance held it.
    if (e.kind === "payment.reversed" && p.for === "tokens" && typeof p.citizen === "string") {
      const have = balances.get(p.citizen) ?? 0;
      add(p.citizen, -Math.min(p.clawbackMicros as number, have));
    }
  }
  return balances;
}
