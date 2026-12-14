/**
 * Petitions and the docket (LAWS/civil/petitions.md). Citizens file and
 * withdraw; anyone, visitors included, reads. Every filing is a public
 * `petition.filed` event, so it is permanent; the `petitions` table is its
 * view, with the status the later events gave it, and the steward's ruling
 * once it comes (convex/rulings.ts). The ruling is copied onto the row by its
 * event's apply, so the docket reads one row per petition.
 */
import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";

import type { Doc } from "./_generated/dataModel";
import { query, type QueryCtx } from "./_generated/server";
import { refuse } from "./errors";
import { citizenMutation } from "./functions";
import { appendEvent } from "./log";
import { wakeSteward } from "./rulings";
import { noticeFor } from "./takedowns";

/** A petition as the docket shows it. One that was taken down keeps its number, author, date and status, and shows no text. */
async function shown(ctx: QueryCtx, row: Doc<"petitions">) {
  const notice = row.takenDown === undefined ? null : await noticeFor(ctx, row.event);
  return {
    number: row.number,
    /** The filing event: what a takedown names. */
    id: row.event,
    by: row.by,
    text: notice ? "" : row.text,
    filedAt: row.filedAt,
    status: row.status,
    takenDown: notice ? { reason: notice.reason, at: notice.at, by: notice.by } : null,
    /** The steward's ruling, which a takedown of the petition leaves readable. */
    ruling: row.ruling
      ? {
          at: row.ruling.at,
          decision: row.ruling.decision,
          changeKind: row.ruling.changeKind,
          summary: row.ruling.summary,
          reasons: row.ruling.reasons,
          costAndRisk: row.ruling.costAndRisk,
          charterClauses: row.ruling.charterClauses,
          lawFiles: row.ruling.lawFiles,
          model: row.ruling.model,
          costMicros: row.ruling.costMicros,
        }
      : null,
  };
}

async function byNumber(ctx: QueryCtx, number: number): Promise<Doc<"petitions"> | null> {
  return await ctx.db
    .query("petitions")
    .withIndex("by_reality_number", (q) => q.eq("reality", "main").eq("number", number))
    .first();
}

/** The docket, newest first, a page at a time. Anyone may read it. */
export const docket = query({
  args: { paginationOpts: paginationOptsValidator },
  handler: async (ctx, { paginationOpts }) => {
    const numItems = Math.min(Math.max(1, Math.floor(paginationOpts.numItems)), 100);
    const result = await ctx.db
      .query("petitions")
      .withIndex("by_reality_number", (q) => q.eq("reality", "main"))
      .order("desc")
      .paginate({ ...paginationOpts, numItems });
    return { ...result, page: await Promise.all(result.page.map((row) => shown(ctx, row))) };
  },
});

/** One petition by its number, with every change of its status, or null. Anyone may read it. */
export const one = query({
  args: { number: v.number() },
  handler: async (ctx, { number }) => {
    const row = await byNumber(ctx, number);
    if (!row) return null;
    return { ...(await shown(ctx, row)), history: row.history.map((h) => ({ status: h.status, at: h.at })) };
  },
});

/** File a petition as the signed-in citizen. The law of petitions checks it as the event is written. */
export const file = citizenMutation({
  args: { text: v.string() },
  returns: v.object({ number: v.number() }),
  handler: async (ctx, { text }) => {
    // Line endings pasted from Windows become plain newlines rather than a refusal.
    const clean = text.replace(/\r\n/g, "\n").trim();
    const newest = await ctx.db
      .query("petitions")
      .withIndex("by_reality_number", (q) => q.eq("reality", "main"))
      .order("desc")
      .first();
    const number = (newest?.number ?? 0) + 1;
    await appendEvent(ctx, {
      reality: "main",
      author: { kind: "citizen", id: ctx.citizen._id },
      kind: "petition.filed",
      payload: { number, text: clean },
      visibility: "public",
      law: "LAWS/civil/petitions.md",
    });
    // The steward, if in office, rules on waiting petitions in filing order (convex/rulings.ts).
    await wakeSteward(ctx);
    return { number };
  },
});

/** Withdraw one of your own petitions while it waits. It stays on the docket, marked withdrawn. */
export const withdraw = citizenMutation({
  args: { number: v.number() },
  returns: v.null(),
  handler: async (ctx, { number }) => {
    const row = await byNumber(ctx, number);
    if (!row) refuse("NO_SUCH_PETITION", "There is no such petition.");
    await appendEvent(ctx, {
      reality: "main",
      author: { kind: "citizen", id: ctx.citizen._id },
      kind: "petition.withdrawn",
      payload: { petition: row.event, number: row.number },
      visibility: "public",
      law: "LAWS/civil/petitions.md",
    });
    return null;
  },
});
