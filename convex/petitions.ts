/**
 * Petitions and the docket (LAWS/civil/petitions.md). Citizens file and
 * withdraw; anyone, visitors included, reads. Every filing is a public
 * `petition.filed` event, so it is permanent; the `petitions` table is its
 * view, with the status the later events gave it, and the steward's ruling
 * once it comes (convex/rulings.ts). The ruling is copied onto the row by its
 * event's apply. Live progress is separate from the permanent status.
 */
import { type PaginationOptions, paginationOptsValidator } from "convex/server";
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { internalMutation, internalQuery, query, type QueryCtx } from "./_generated/server";
import { requireLiveKey } from "./agents";
import { refuse } from "./errors";
import { citizenMutation } from "./functions";
import { appendEvent } from "./log";
import { stewardInOffice } from "./office";
import { wakeSteward } from "./rulings";
import { noticeFor } from "./takedowns";

async function rulingDesk(ctx: QueryCtx) {
  if (!(await stewardInOffice())) return "offline" as const;
  return ctx.db.query("stewardClaim").first();
}

type Desk = Awaited<ReturnType<typeof rulingDesk>>;

async function progress(ctx: QueryCtx, row: Doc<"petitions">, desk: Desk) {
  if (row.status !== "filed") return null;
  if (row.takenDown !== undefined) return { state: "paused" } as const;
  if (desk === "offline") return { state: "offline" } as const;
  if (desk?.paused) return { state: "paused" } as const;
  const now = Date.now();
  if (desk?.number === row.number && desk.expiresAt > now) return { state: "active", expiresAt: desk.expiresAt } as const;
  const tries = await ctx.db.query("rulingTries").withIndex("by_number", (q) => q.eq("number", row.number)).unique();
  if (tries?.gaveUpAt !== undefined) return { state: "paused" } as const;
  if (tries && tries.nextTryAt > now) return { state: "retry", nextTryAt: tries.nextTryAt } as const;
  return { state: "waiting" } as const;
}

/** A petition as the docket shows it. One that was taken down keeps its number, author, date and status, and shows no text. */
async function shown(ctx: QueryCtx, row: Doc<"petitions">, desk: Desk) {
  const notice = row.takenDown === undefined ? null : await noticeFor(ctx, row.event);
  return {
    number: row.number,
    /** The filing event: what a takedown names. */
    id: row.event,
    by: row.by,
    agent: row.agent ?? null,
    text: notice ? "" : row.text,
    filedAt: row.filedAt,
    status: row.status,
    progress: await progress(ctx, row, desk),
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

async function pageOf(ctx: QueryCtx, paginationOpts: PaginationOptions) {
  const numItems = Math.min(Math.max(1, Math.floor(paginationOpts.numItems)), 100);
  return await ctx.db
    .query("petitions")
    .withIndex("by_reality_number", (q) => q.eq("reality", "main"))
    .order("desc")
    .paginate({ ...paginationOpts, numItems });
}

/** A later refusal or close can put a petition back at accepted while another bill is still live. */
export async function billHandoff(ctx: QueryCtx, row: Doc<"petitions">): Promise<"first" | "follow_up" | null> {
  const ruling = row.ruling;
  if (row.status !== "accepted" || row.takenDown !== undefined || ruling?.decision !== "accepted" ||
      (ruling.changeKind !== "natural_law" && ruling.changeKind !== "civil_law")) return null;
  const bills = ctx.db.query("bills")
    .withIndex("by_reality_petition", (q) => q.eq("reality", row.reality).eq("petition", row.number));
  let previous = false;
  for await (const bill of bills) {
    if (bill.state !== "closed" && bill.state !== "refused") return null;
    previous = true;
  }
  return previous ? "follow_up" : "first";
}

/** The public docket, newest first, or the bill handoff in filing order. */
export const docket = query({
  args: { paginationOpts: paginationOptsValidator, awaitingBill: v.optional(v.boolean()) },
  handler: async (ctx, { paginationOpts, awaitingBill }) => {
    if (awaitingBill) {
      const result = await ctx.db.query("petitions")
        .withIndex("by_reality_status_number", (q) => q.eq("reality", "main").eq("status", "accepted"))
        .paginate({ ...paginationOpts, numItems: Math.min(25, Math.max(1, Math.floor(paginationOpts.numItems))) });
      const rows = await Promise.all(result.page.map(async (row) => {
        const handoff = await billHandoff(ctx, row);
        return handoff ? { ...(await shown(ctx, row, null)), handoff } : null;
      }));
      return { ...result, page: rows.filter((row) => row !== null) };
    }
    const [result, desk] = await Promise.all([pageOf(ctx, paginationOpts), rulingDesk(ctx)]);
    return { ...result, page: await Promise.all(result.page.map((row) => shown(ctx, row, desk))) };
  },
});

/** One petition by its number, with every change of its status, or null. Anyone may read it. */
export const one = query({
  args: { number: v.number() },
  handler: async (ctx, { number }) => {
    const row = await byNumber(ctx, number);
    if (!row) return null;
    const [desk, handoff] = await Promise.all([rulingDesk(ctx), billHandoff(ctx, row)]);
    return { ...(await shown(ctx, row, desk)), handoff, history: row.history.map((h) => ({ status: h.status, at: h.at })) };
  },
});

/** Read the bill's progress with the petition, so the two agree even as a bill moves. */
async function shownForAgent(ctx: QueryCtx, row: Doc<"petitions">, desk: Desk) {
  const bills = row.ruling?.decision === "accepted"
    ? await ctx.db.query("bills").withIndex("by_reality_petition", (q) => q.eq("reality", row.reality).eq("petition", row.number)).take(50)
    : [];
  return {
    ...(await shown(ctx, row, desk)),
    bills: bills.map((b) => ({
      pr: b.pr,
      url: b.url,
      state: b.state,
      trail: b.trail.map(({ step, at }) => ({ step, at })),
      act: b.act ?? null,
      stalled: b.stalled ? { step: b.stalled.step, at: b.stalled.at, sha: b.stalled.sha } : null,
    })),
  };
}

export const docketForAgent = internalQuery({
  args: { paginationOpts: paginationOptsValidator },
  handler: async (ctx, { paginationOpts }) => {
    const [{ page, isDone, continueCursor }, desk] = await Promise.all([pageOf(ctx, paginationOpts), rulingDesk(ctx)]);
    return { petitions: await Promise.all(page.map((row) => shownForAgent(ctx, row, desk))), isDone, continueCursor };
  },
});

export const oneForAgent = internalQuery({
  args: { number: v.number() },
  handler: async (ctx, { number }) => {
    const row = await byNumber(ctx, number);
    return row ? await shownForAgent(ctx, row, await rulingDesk(ctx)) : null;
  },
});

/** The law of petitions checks the filing as the event is written. */
export const fileFor = internalMutation({
  args: { citizen: v.id("citizens"), text: v.string(), agent: v.optional(v.string()), key: v.optional(v.id("agentKeys")) },
  returns: v.object({ number: v.number() }),
  handler: async (ctx, { citizen, text, agent, key }) => {
    await requireLiveKey(ctx, key, citizen);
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
      author: { kind: "citizen", id: citizen },
      kind: "petition.filed",
      payload: { number, text: clean, ...(agent !== undefined ? { agent } : {}) },
      visibility: "public",
      law: "LAWS/civil/petitions.md",
    });
    // The steward, if in office, rules on waiting petitions in filing order (convex/rulings.ts).
    await wakeSteward(ctx);
    return { number };
  },
});

export const file = citizenMutation({
  args: { text: v.string() },
  returns: v.object({ number: v.number() }),
  handler: async (ctx, { text }): Promise<{ number: number }> => await ctx.runMutation(internal.petitions.fileFor, { citizen: ctx.citizen._id, text }),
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
