/** The private worker gets one first attempt. Only signed GitHub events change the docket. */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import { internalAction, internalMutation, type QueryCtx } from "./_generated/server";
import { LAW } from "./law";
import { stewardInOffice } from "./office";
import { billHandoff } from "./petitions";
import { mayStart } from "./steward/prices";
import { draftLineWords, postRulingLine, recordSpend, spentThisMonth } from "./stewardBooks";

export const DRAFT_MODEL = "claude-fable-5-2";
export const DRAFT_MAX_MICROS = 5_000_000;
const HANDLED_MANUALLY = new Set([2, 6]);
const RECOVERY_MS = [5 * 60_000, 15 * 60_000];

async function next(ctx: QueryCtx) {
  if (!process.env.HOLO_DRAFT_TOKEN?.trim() || !(await stewardInOffice())) return null;
  if (await ctx.db.query("billDrafts").withIndex("by_state", (q) => q.eq("state", "active")).first()) return null;
  const accepted = ctx.db.query("petitions")
    .withIndex("by_reality_status_number", (q) => q.eq("reality", "main").eq("status", "accepted"));
  for await (const row of accepted) {
    if (HANDLED_MANUALLY.has(row.number) || !row.ruling || await billHandoff(ctx, row) !== "first") continue;
    if (await ctx.db.query("githubContributions")
      .withIndex("by_petition_hold", (q) => q.eq("petition", row.number).gt("holdUntil", Date.now())).first()) continue;
    if (await ctx.db.query("billDrafts").withIndex("by_number", (q) => q.eq("number", row.number)).first()) continue;
    return row;
  }
  return null;
}

async function room(ctx: QueryCtx) {
  return mayStart({
    spentThisMonthMicros: await spentThisMonth(ctx, Date.now()),
    worstCaseMicros: DRAFT_MAX_MICROS,
    budgetUsdPerMonth: LAW.civil.steward.stewardBudgetUsdPerMonth,
  }).ok;
}

/** Schedule the watchdog before making the network call: even a 204 can lose a wake. */
export const wake = internalMutation({
  args: { expectedAt: v.optional(v.number()), attempt: v.optional(v.number()) },
  handler: async (ctx, { expectedAt, attempt = 0 }) => {
    if (!process.env.HOLO_DRAFT_DISPATCH_TOKEN?.trim()) return;
    const pending = await ctx.db.query("billWake").unique();
    if (expectedAt !== undefined && pending?.nextAt !== expectedAt) return;
    const row = await next(ctx);
    if (!row) return;
    const now = Date.now();
    if (pending?.number === row.number && pending.nextAt > now && expectedAt === undefined) return;
    const ready = await room(ctx);
    const tries = pending?.number === row.number ? attempt : 0;
    const date = new Date(now);
    const delay = RECOVERY_MS[tries];
    const nextAt = ready ? now + (delay ?? 0) : Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1);
    const slot = { number: row.number, nextAt };
    if (pending) await ctx.db.patch("billWake", pending._id, slot);
    else await ctx.db.insert("billWake", slot);
    if (!ready || delay !== undefined) {
      await ctx.scheduler.runAt(nextAt, internal.billDrafts.wake, { expectedAt: nextAt, attempt: ready ? tries + 1 : 0 });
    }
    if (ready) await ctx.scheduler.runAfter(0, internal.billDrafts.dispatch, {});
  },
});

export const dispatch = internalAction({
  args: {},
  handler: async () => {
    const token = process.env.HOLO_DRAFT_DISPATCH_TOKEN?.trim();
    if (!token) return;
    const res = await fetch("https://api.github.com/repos/andyszy/holo-sovereign/dispatches", {
      method: "POST",
      redirect: "error",
      headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "Content-Type": "application/json", "User-Agent": "holo-bills" },
      body: JSON.stringify({ event_type: "holo-bill-ready" }),
    });
    if (res.status !== 204) throw new Error(`Bill dispatch failed: HTTP ${res.status}`);
  },
});

export const claim = internalMutation({
  args: { runId: v.string() },
  handler: async (ctx, { runId }) => {
    if (await ctx.db.query("billDrafts").withIndex("by_run", (q) => q.eq("runId", runId)).first()) return null;
    const row = await next(ctx);
    if (!row?.ruling) return null;
    if (!(await room(ctx))) {
      await ctx.scheduler.runAfter(0, internal.billDrafts.wake, {});
      return null;
    }
    // The same total is read by rulings, answers and the review gate. A lost worker
    // leaves the full amount counted, never a fictitious payment on the public books.
    const spend = await recordSpend(ctx, {
      job: "draft", petition: row.number, micros: DRAFT_MAX_MICROS, worstCase: true, model: DRAFT_MODEL, requestId: runId,
    }, Date.now());
    const id = await ctx.db.insert("billDrafts", { number: row.number, runId, spend, state: "active" });
    await ctx.scheduler.runAfter(45 * 60_000, internal.billDrafts.expire, { id });
    const { summary, reasons, costAndRisk, lawFiles, changeKind } = row.ruling;
    return { id, number: row.number, text: row.text, ruling: { summary, reasons, costAndRisk, lawFiles, changeKind }, maxMicros: DRAFT_MAX_MICROS };
  },
});

export const expire = internalMutation({
  args: { id: v.id("billDrafts") },
  handler: async (ctx, { id }) => {
    if ((await ctx.db.get("billDrafts", id))?.state !== "active") return;
    await ctx.db.patch("billDrafts", id, { state: "expired" });
    await ctx.scheduler.runAfter(0, internal.billDrafts.wake, {});
  },
});

export const finish = internalMutation({
  args: {
    id: v.string(), outcome: v.union(v.literal("opened"), v.literal("failed"), v.literal("skipped")),
    costMicros: v.union(v.number(), v.null()), pr: v.optional(v.number()),
  },
  handler: async (ctx, { id, outcome, costMicros, pr }) => {
    if (costMicros !== null && (!Number.isSafeInteger(costMicros) || costMicros < 0 || costMicros > DRAFT_MAX_MICROS)) return false;
    const key = ctx.db.normalizeId("billDrafts", id);
    const draft = key && await ctx.db.get("billDrafts", key);
    if (!draft) return false;
    if (draft.state !== "active" && draft.state !== "expired") {
      return draft.state === outcome && draft.costMicros === costMicros && draft.pr === pr;
    }
    if (costMicros !== null) {
      const spend = await ctx.db.get("stewardSpend", draft.spend);
      if (!spend || !spend.worstCase) throw new Error("Missing drafting reservation");
      const month = await ctx.db.query("stewardMonths").withIndex("by_month", (q) => q.eq("month", spend.month)).unique();
      if (!month || month.micros < spend.micros) throw new Error("Missing monthly reservation");
      await ctx.db.patch("stewardMonths", month._id, { micros: month.micros - spend.micros + costMicros });
      await ctx.db.patch("stewardSpend", spend._id, {
        micros: costMicros, worstCase: false, onBooks: costMicros ? "pending" : "never",
        failure: outcome === "opened" ? undefined : outcome,
      });
      if (costMicros) await postRulingLine(ctx, draft.spend, draftLineWords(draft.number));
    }
    await ctx.db.patch("billDrafts", draft._id, { state: outcome, costMicros, pr });
    await ctx.scheduler.runAfter(0, internal.billDrafts.wake, {});
    return true;
  },
});
