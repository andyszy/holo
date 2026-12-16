/**
 * Every building balance, and every gift held for an invitation's places,
 * rebuilt from the log: the events in order, read only for what their payloads
 * record (LAWS/civil/money.md, LAWS/civil/citizenship.md). The charter tests
 * compare this with what the server keeps. Balances are kept per citizen in the
 * one mode these tests use.
 *
 * Holds are keyed by the row the server keeps them on: a code (`invites`) or a
 * paid invitation whose code is not made yet (`invitePayments`). Events name
 * those rows by id, and an `invite.made` or `invite.funded` event does not know
 * the id of the row it made, so the caller passes the links read from those
 * rows (`made` and `event`): fixed when the row is written, never changed.
 *
 * Besides the balances it keeps the books' sum: whatever came in (purchases,
 * paid gifts, grants, the sovereign's gifts) is on a balance, held for a place,
 * spent, or taken back by Stripe, to the micro-dollar. And a reversal may leave
 * a shortfall only when nothing it could take was left.
 */
import type { Doc } from "../../convex/_generated/dataModel";
import { CREDIT_KINDS, DRAW_KINDS } from "../../convex/tokens";

type Payload = Record<string, unknown>;

export interface Links {
  /** invite.made event id -> the code's row id. */
  inviteOfMade: Map<string, string>;
  /** invite.funded event id -> the paid invitation's row id. */
  paidOfFunded: Map<string, string>;
  /** stripePayments row id -> the event that recorded the payment. */
  eventOfPayment: Map<string, string>;
}

interface Hold {
  maker: string;
  funding: "balance" | "payment";
  held: number;
  micros: number;
  /** Code rows only: still open (not cancelled, run out or returned). */
  open: boolean;
  madeSeq: number;
  /** What went back to the maker's balance when the code was cancelled or ran out. */
  returned: number;
  /** A code made from a paid invitation: that invitation's row. */
  paid?: string;
  /** The places the row is good for: on a code, everyone who joined plus the places still held. */
  uses: number;
}

export interface Books {
  balances: Map<string, number>;
  /** Row id -> micro-dollars held for places no one took. */
  held: Map<string, number>;
  /** Row id -> the places it is good for, as reversals left them. */
  uses: Map<string, number>;
  cameIn: number;
  spent: number;
  takenBack: number;
  /** Anything in the log that breaks the books' rules. */
  problems: string[];
}

export function replayBooks(events: readonly Doc<"events">[], links: Links): Books {
  const balances = new Map<string, number>();
  const holds = new Map<string, Hold>();
  const problems: string[] = [];
  let cameIn = 0;
  let spent = 0;
  let takenBack = 0;
  // What earlier reversals of a payment (gifts) took from its maker's balance, claims on a session's hold
  // included, and sent back from places they emptied in part, by stripePayments id: as the live rule counts them.
  const before = new Map<string, { taken: number; back: number }>();
  // What reversals claimed from a built-in agent session's hold, paid at its settlement, by session id.
  const claims = new Map<string, number>();
  const add = (citizen: unknown, micros: unknown) => {
    if (typeof citizen !== "string" || typeof micros !== "number" || micros === 0) return;
    balances.set(citizen, (balances.get(citizen) ?? 0) + micros);
  };
  const bal = (c: string) => balances.get(c) ?? 0;
  const codeOfPaid = (paid: string): string | undefined => [...holds.entries()].find(([, h]) => h.paid === paid)?.[0];

  for (const e of [...events].sort((x, y) => x.seq - y.seq)) {
    const p = (e.payload ?? {}) as Payload;
    switch (e.kind) {
      case "agent.settled": {
        // The whole hold counted as spent when it was drawn. What it did not use pays any reversal's claim first.
        const claim = claims.get(p.session as string) ?? 0;
        const reclaimed = (p.reclaimedMicros as number | undefined) ?? 0;
        if (((p.claimMicros as number | undefined) ?? 0) !== claim) problems.push(`settlement ${e.seq} does not carry what reversals claimed from its hold`);
        if (reclaimed !== Math.min(claim, p.returnedMicros as number)) problems.push(`settlement ${e.seq} pays the claim on its hold wrongly`);
        add(p.citizen, (p.returnedMicros as number) - reclaimed);
        spent -= p.returnedMicros as number;
        takenBack += reclaimed;
        continue;
      }
      case "tokens.purchased":
        add(p.citizen, p.creditMicros);
        cameIn += p.creditMicros as number;
        continue;
      case "tokens.granted":
      case "tokens.restated":
        add(p.citizen, p.micros);
        cameIn += p.micros as number;
        continue;
      case "invite.funded": {
        const credit = (p.priceCents as number) * 10_000;
        cameIn += credit;
        const id = links.paidOfFunded.get(e._id);
        if (id) holds.set(id, { maker: p.citizen as string, funding: "payment", held: credit, micros: p.giftMicros as number, open: true, madeSeq: e.seq, returned: 0, uses: p.uses as number });
        continue;
      }
      case "invite.made": {
        const id = links.inviteOfMade.get(e._id);
        const gift = p.gift as { funding: string; micros: number; payment?: string } | undefined;
        const maker = (e.author as { id: string }).id;
        if (typeof p.setAsideMicros === "number") {
          add(maker, -p.setAsideMicros);
          if (id) holds.set(id, { maker, funding: "balance", held: p.setAsideMicros, micros: gift!.micros, open: true, madeSeq: e.seq, returned: 0, uses: p.uses as number });
        } else if (gift?.funding === "payment" && gift.payment && id) {
          const paid = holds.get(gift.payment);
          holds.delete(gift.payment);
          holds.set(id, { ...(paid ?? { maker, funding: "payment" as const, micros: gift.micros, returned: 0 }), held: paid?.held ?? 0, open: true, madeSeq: e.seq, paid: gift.payment, uses: p.uses as number });
        }
        continue;
      }
      case "invite.gift": {
        const hold = holds.get(p.invite as string);
        add(p.citizen, p.micros);
        if (hold) hold.held -= p.micros as number;
        else cameIn += p.micros as number; // the sovereign's gift: new balance, from no one's
        continue;
      }
      case "invite.cancelled":
      case "invite.expired": {
        const hold = holds.get(p.invite as string);
        if (typeof p.giftBackMicros === "number") add(p.citizen, p.giftBackMicros);
        if (hold) {
          hold.open = false;
          if (typeof p.giftBackMicros === "number") {
            hold.held -= p.giftBackMicros;
            hold.returned += p.giftBackMicros;
          }
        }
        continue;
      }
      case "payment.reversed": {
        let pending: { payment: string; counts: { taken: number; back: number } } | null = null;
        const citizen = p.citizen as string;
        const clawback = p.clawbackMicros as number;
        const shortfall = p.shortfallMicros as number;
        if (p.for === "dues") continue;
        if (Array.isArray(p.fromHolds) && typeof p.fromBalanceMicros === "number") {
          add(citizen, -p.fromBalanceMicros);
          let taken = p.fromBalanceMicros;
          let claimed = 0;
          const prev = before.get(p.payment as string);
          const earlier = { taken: prev?.taken ?? 0, back: prev?.back ?? 0 };
          earlier.taken += p.fromBalanceMicros;
          for (const h of p.fromHolds as { invite?: string; paid?: string; session?: string; takenMicros: number; backMicros: number; usesAfter: number }[]) {
            earlier.back += h.backMicros;
            if (h.session) {
              earlier.taken += h.takenMicros;
              // Still held for the session: taken back only when it settles.
              claims.set(h.session, (claims.get(h.session) ?? 0) + h.takenMicros);
              taken += h.takenMicros;
              claimed += h.takenMicros;
              continue;
            }
            const id = h.invite ?? h.paid!;
            const hold = holds.get(id);
            if (!hold) {
              problems.push(`reversal ${e.seq} names a hold the log never made`);
              continue;
            }
            hold.held -= h.takenMicros + h.backMicros;
            hold.uses = h.usesAfter;
            add(hold.maker, h.backMicros);
            taken += h.takenMicros;
          }
          if (taken + shortfall !== clawback) problems.push(`reversal ${e.seq}: what it took and its shortfall are not its clawback`);
          takenBack += taken - claimed;
          // Counted after this reversal's own shortfall check below, which reads what came before it.
          pending = p.for === "gifts" ? { payment: p.payment as string, counts: earlier } : null;
        } else if (p.for === "tokens") {
          // Before holds were taken from: the balance only.
          const take = Math.min(clawback, bal(citizen));
          add(citizen, -take);
          takenBack += take;
        } else {
          // Before: the payment's own hold only.
          const funded = links.eventOfPayment.get(p.payment as string);
          const paid = funded ? links.paidOfFunded.get(funded) : undefined;
          const id = paid ? (codeOfPaid(paid) ?? paid) : undefined;
          const hold = id ? holds.get(id) : undefined;
          const take = Math.min(clawback, hold && hold.open ? hold.held : 0);
          if (hold) hold.held -= take;
          takenBack += take;
        }
        // A shortfall is what no longer exists to take: nothing left that the rule could reach.
        if (shortfall > 0) {
          if (bal(citizen) > 0 && p.for === "tokens") problems.push(`reversal ${e.seq}: a shortfall while the balance still held some`);
          if (p.for === "tokens") {
            for (const [, h] of holds) if (h.maker === citizen && h.funding === "balance" && h.open && h.held > 0) problems.push(`reversal ${e.seq}: a shortfall while gifts were still held on an open code`);
          } else {
            const funded = links.eventOfPayment.get(p.payment as string);
            const paid = funded ? links.paidOfFunded.get(funded) : undefined;
            const id = paid ? (codeOfPaid(paid) ?? paid) : undefined;
            const hold = id ? holds.get(id) : undefined;
            if (hold && hold.open && hold.held > 0) problems.push(`reversal ${e.seq}: a shortfall while the code still held gifts`);
            const prior = before.get(p.payment as string) ?? { taken: 0, back: 0 };
            const room = (hold?.returned ?? 0) + prior.back - prior.taken - (p.fromBalanceMicros as number);
            if (room > 0 && bal(citizen) > 0) problems.push(`reversal ${e.seq}: a shortfall while the balance held what the code had returned`);
          }
        }
        if (pending) before.set(pending.payment, pending.counts);
        pending = null;
        continue;
      }
    }
    if (e.kind in CREDIT_KINDS) continue;
    const draw = DRAW_KINDS[e.kind];
    if (draw && e.author.kind === "citizen" && draw.entry === "draw") {
      // A build drawn before a dollar was a dollar of balance recorded only its cost, and drew that.
      const micros = p[draw.field] ?? (e.kind === "tokens.drawn" ? p.modelCostMicros : undefined);
      if (typeof micros === "number") {
        add(e.author.id, -micros);
        spent += micros;
      }
    }
  }
  for (const [c, b] of balances) if (b < 0) problems.push(`balance of ${c} below zero`);
  for (const [id, h] of holds) if (h.held < 0) problems.push(`hold ${id} below zero`);
  const held = new Map([...holds].map(([id, h]) => [id, h.held]));
  const uses = new Map([...holds].map(([id, h]) => [id, h.uses]));
  const onBalances = [...balances.values()].reduce((a, b) => a + b, 0);
  const onHolds = [...held.values()].reduce((a, b) => a + b, 0);
  if (onBalances + onHolds + spent + takenBack !== cameIn) {
    problems.push(`the books do not add up: balances ${onBalances} + held ${onHolds} + spent ${spent} + taken back ${takenBack} is not what came in, ${cameIn}`);
  }
  return { balances, held, uses, cameIn, spent, takenBack, problems };
}

/** Balances only, for tests that keep no invitations. */
export function replayBalances(events: readonly Doc<"events">[]): Map<string, number> {
  return replayBooks(events, { inviteOfMade: new Map(), paidOfFunded: new Map(), eventOfPayment: new Map() }).balances;
}
