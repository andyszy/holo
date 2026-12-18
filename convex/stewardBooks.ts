/**
 * What the steward costs, and how it goes on the books (LAWS/civil/steward.md,
 * LAWS/civil/money.md; charter, article 3.3).
 *
 * Every call is written to `stewardSpend` in exact micro-dollars, private. The
 * month's running total there is what the budget reads, and it counts a call
 * that timed out at its worst case, since it may have been billed with nothing
 * coming back to say so.
 *
 * The books hold whole cents. A ruling's cost is its own public line, naming
 * the petition, rounded up to the cent. The day's private answers go on one
 * line the next day, so the books never show when a citizen talked to the
 * steward. What a cent cannot hold is carried in `stewardCarry` to the next
 * line, so over time the books add up to exactly what was spent, with nothing
 * lost or counted twice.
 *
 * While the treasury cannot carry a line, the sovereign covers the shortfall
 * first, as the law says, with a `payment.received` of source "subsidy". Like
 * every payment into the world, a tenth of it goes to the reserve, so the
 * subsidy is the smallest whole-cent payment that leaves the treasury enough.
 * The reserve is never drawn for the steward's ordinary work. While payments
 * are not open on a deployment there are no books: lines wait and post once
 * they open.
 */
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, type MutationCtx, type QueryCtx } from "./_generated/server";
import { LAW } from "./law";
import { balance, splitPayment } from "./ledger";
import { appendEvent } from "./log";
import { currentMode } from "./stripe";

const CENT = 10_000;

/** "2026-12-14", UTC. */
export function dayOf(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** "2026-12", UTC: the budget's calendar month. */
export function monthOf(ms: number): string {
  return new Date(ms).toISOString().slice(0, 7);
}

/** Everything the steward has spent this calendar month, in micro-dollars, worst cases included. */
export async function spentThisMonth(ctx: QueryCtx, now: number): Promise<number> {
  const row = await ctx.db
    .query("stewardMonths")
    .withIndex("by_month", (q) => q.eq("month", monthOf(now)))
    .unique();
  return row?.micros ?? 0;
}

export interface Spend {
  /** A ruling, a private answer, or a review of a bill (LAWS/civil/bills.md), which goes on the books as its own line like a ruling. */
  job: "rule" | "answer" | "review" | "draft" | "repair";
  petition?: number;
  micros: number;
  worstCase: boolean;
  model: string;
  requestId: string | null;
  failure?: string;
}

/** Record one call's cost. Counts it against the month; an answer's billed cost joins its day's line. */
export async function recordSpend(ctx: MutationCtx, s: Spend, now: number): Promise<Id<"stewardSpend">> {
  if (!Number.isSafeInteger(s.micros) || s.micros < 0) throw new Error("A cost is a whole number of micro-dollars.");
  const month = monthOf(now);
  const day = dayOf(now);
  const onBooks = s.worstCase ? "never" : s.job === "answer" ? "daily" : "pending";
  const id = await ctx.db.insert("stewardSpend", {
    at: now,
    month,
    day,
    job: s.job,
    ...(s.petition !== undefined ? { petition: s.petition } : {}),
    micros: s.micros,
    worstCase: s.worstCase,
    model: s.model,
    requestId: s.requestId,
    ...(s.failure ? { failure: s.failure } : {}),
    onBooks,
  });
  const m = await ctx.db
    .query("stewardMonths")
    .withIndex("by_month", (q) => q.eq("month", month))
    .unique();
  if (m) await ctx.db.patch("stewardMonths", m._id, { micros: m.micros + s.micros });
  else await ctx.db.insert("stewardMonths", { month, micros: s.micros });
  if (onBooks === "daily") {
    const d = await ctx.db
      .query("stewardDays")
      .withIndex("by_day", (q) => q.eq("day", day))
      .unique();
    if (d) await ctx.db.patch("stewardDays", d._id, { answers: d.answers + 1, micros: d.micros + s.micros });
    else await ctx.db.insert("stewardDays", { day, answers: 1, micros: s.micros, posted: false });
  }
  return id;
}

async function carryRow(ctx: MutationCtx): Promise<Doc<"stewardCarry">> {
  const row = await ctx.db.query("stewardCarry").first();
  if (row) return row;
  const id = await ctx.db.insert("stewardCarry", { micros: 0 });
  return (await ctx.db.get("stewardCarry", id)) as Doc<"stewardCarry">;
}

/** The smallest payment in whole cents that leaves the treasury at least `cents` after the reserve takes its share. */
export function subsidyFor(cents: number): number {
  let gross = Math.max(1, Math.ceil(cents / (1 - LAW.civil.money.reserveShare)));
  while (splitPayment(gross).treasuryCents < cents) gross++;
  return gross;
}

/** Plain micro-dollars, "323,108". */
function micros(n: number): string {
  return n.toLocaleString("en-US");
}

/**
 * Pay `cents` from the treasury for the steward's tokens, the sovereign
 * covering first whatever the treasury cannot carry. Null when payments are
 * not open (there are no books yet).
 */
async function pay(ctx: MutationCtx, cents: number, memo: string): Promise<Id<"events"> | null> {
  const mode = currentMode();
  if (mode === null) return null;
  const held = await balance(ctx, "treasury", mode);
  if (held < cents) {
    await appendEvent(ctx, {
      reality: "main",
      author: { kind: "system", name: "sovereign" },
      kind: "payment.received",
      payload: {
        source: "subsidy",
        amountCents: subsidyFor(cents - held),
        memo: "The sovereign covers what the treasury cannot carry of the steward's cost (LAWS/civil/steward.md).",
      },
      visibility: "public",
      law: "LAWS/civil/steward.md",
    });
  }
  const { id } = await appendEvent(ctx, {
    reality: "main",
    author: { kind: "system", name: "steward" },
    kind: "treasury.spent",
    payload: { kind: "tokens", amountCents: cents, memo },
    visibility: "public",
    law: "LAWS/civil/steward.md",
  });
  return id;
}

/** Put one ruling's cost on the books as its own line, rounded up to the cent. Does nothing while payments are not open. */
export async function postRulingLine(ctx: MutationCtx, spendId: Id<"stewardSpend">, what: string): Promise<void> {
  const row = await ctx.db.get("stewardSpend", spendId);
  if (!row || row.onBooks !== "pending" || currentMode() === null) return;
  if (row.micros === 0) {
    await ctx.db.patch("stewardSpend", row._id, { onBooks: "posted" });
    return;
  }
  const cents = Math.ceil(row.micros / CENT);
  const over = cents * CENT - row.micros;
  const memo =
    `${what} ${row.model}, ${micros(row.micros)} micro-dollars.` + (over > 0 ? ` Rounded up to the cent; the ${micros(over)} micro-dollars over come off a later line.` : "");
  const line = await pay(ctx, cents, memo);
  if (line === null) return;
  const carry = await carryRow(ctx);
  await ctx.db.patch("stewardCarry", carry._id, { micros: carry.micros - over });
  await ctx.db.patch("stewardSpend", row._id, { onBooks: "posted", line });
}

/** Words for a ruling's line, from what is on the spend row. */
export function rulingLineWords(petition: number, outcome: "ruled" | "withdrawn" | "failed", failure?: string): string {
  if (outcome === "ruled") return `The steward's ruling on petition ${petition}:`;
  if (outcome === "withdrawn") return `The steward's ruling on petition ${petition}, withdrawn before the ruling came back:`;
  return `A try at ruling on petition ${petition} that failed (${failure ?? "unknown"}):`;
}

/** Words for a review's line: the steward's review of a bill for a petition (LAWS/civil/bills.md). */
export function reviewLineWords(petition: number): string {
  return `The steward's review of a bill for petition ${petition}:`;
}

export function draftLineWords(petition: number): string {
  return `Drafting a bill for petition ${petition}:`;
}

/**
 * The daily line (a cron, just after midnight UTC): each earlier day's private
 * answers as one line, oldest day first, with what was carried. Also posts any
 * ruling's or review's line still waiting from before payments opened. Does nothing while
 * payments are not open.
 */
export const postDays = internalMutation({
  args: {},
  handler: async (ctx) => {
    if (currentMode() === null) return null;
    for (const row of await ctx.db
      .query("stewardSpend")
      .withIndex("by_job_onBooks", (q) => q.eq("job", "rule").eq("onBooks", "pending"))
      .take(100)) {
      await postRulingLine(ctx, row._id, rulingLineWords(row.petition ?? 0, row.failure ? "failed" : "ruled", row.failure));
    }
    for (const row of await ctx.db
      .query("stewardSpend")
      .withIndex("by_job_onBooks", (q) => q.eq("job", "review").eq("onBooks", "pending"))
      .take(100)) {
      await postRulingLine(ctx, row._id, reviewLineWords(row.petition ?? 0));
    }
    for (const row of await ctx.db.query("stewardSpend")
      .withIndex("by_job_onBooks", (q) => q.eq("job", "draft").eq("onBooks", "pending"))
      .take(100)) {
      await postRulingLine(ctx, row._id, draftLineWords(row.petition ?? 0));
    }
    for (const row of await ctx.db.query("stewardSpend")
      .withIndex("by_job_onBooks", q => q.eq("job", "repair").eq("onBooks", "pending")).take(100)) {
      await postRulingLine(ctx, row._id, "The steward's repair hearing:");
    }
    const today = dayOf(Date.now());
    const days = await ctx.db
      .query("stewardDays")
      .withIndex("by_posted_day", (q) => q.eq("posted", false).lt("day", today))
      .take(60);
    for (const d of days) {
      const carry = await carryRow(ctx);
      const owed = d.micros + carry.micros;
      const cents = Math.max(0, Math.floor(owed / CENT));
      const left = owed - cents * CENT;
      let line: Id<"events"> | null = null;
      if (cents > 0) {
        const was =
          carry.micros > 0
            ? ` Carried from earlier lines: ${micros(carry.micros)} micro-dollars.`
            : carry.micros < 0
              ? ` Already paid on earlier lines: ${micros(-carry.micros)} micro-dollars, taken off.`
              : "";
        const rest = left > 0 ? ` ${micros(left)} micro-dollars carry to the next line.` : "";
        line = await pay(ctx, cents, `The steward's private answers on ${d.day}: ${d.answers} ${d.answers === 1 ? "answer" : "answers"}, ${micros(d.micros)} micro-dollars.${was}${rest}`);
      }
      await ctx.db.patch("stewardCarry", carry._id, { micros: left });
      await ctx.db.patch("stewardDays", d._id, { posted: true, ...(line ? { line } : {}) });
    }
    return null;
  },
});
