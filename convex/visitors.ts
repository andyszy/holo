/**
 * Anyone can see how many visitors are looking around. Each page keeps the
 * id of its own row so it can update the time or leave. Only the count goes
 * to other pages (LAWS/natural/presence.md).
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import { internalMutation, mutation, query } from "./_generated/server";
import { currentCitizen } from "./citizens";
import { LAW } from "./law";

/** Limit how many rows the shared count reads even on a busy day. */
const MAX_COUNTED = 1000;

/**
 * The count answers only in whole steps of this many milliseconds, so no one can
 * read a single visitor's report time closer than that. Pages round to the same
 * step (VISITOR_COUNT_STEP_MS in src/app/ui/counts.ts).
 */
export const COUNT_STEP_MS = 5000;

/** Rows the sweep deletes in one run; a full batch runs the sweep again at once. */
const SWEEP_BATCH = 500;

/**
 * A page's report. With no row it makes one; with its row it moves the time on.
 * A row that is gone stays gone: the report may have crossed the page's own
 * leave, so it answers null and the page starts a new row next time.
 */
export const report = mutation({
  args: { row: v.optional(v.id("visitorsHere")) },
  returns: v.union(v.id("visitorsHere"), v.null()),
  handler: async (ctx, { row }) => {
    const existing = row ? await ctx.db.get("visitorsHere", row) : null;
    if (await currentCitizen(ctx)) {
      if (existing) await ctx.db.delete("visitorsHere", existing._id);
      return null;
    }
    if (existing) {
      await ctx.db.patch("visitorsHere", existing._id, { at: Date.now() });
      return existing._id;
    }
    if (row) return null;
    return await ctx.db.insert("visitorsHere", { at: Date.now() });
  },
});

export const leave = mutation({
  args: { row: v.id("visitorsHere") },
  returns: v.null(),
  handler: async (ctx, { row }) => {
    if (await ctx.db.get("visitorsHere", row)) await ctx.db.delete("visitorsHere", row);
    return null;
  },
});

/** Time passing alone never wakes a query, so pages move the same rounded cutoff forward together. */
export const count = query({
  args: { since: v.number() },
  returns: v.number(),
  handler: async (ctx, { since }) => {
    const from = Math.ceil(since / COUNT_STEP_MS) * COUNT_STEP_MS;
    const rows = await ctx.db
      .query("visitorsHere")
      .withIndex("by_at", (q) => q.gte("at", from))
      .take(MAX_COUNTED);
    return rows.length;
  },
});

export const sweep = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const since = Date.now() - LAW.natural.presence.visitorSeenSeconds * 1000;
    const old = await ctx.db
      .query("visitorsHere")
      .withIndex("by_at", (q) => q.lt("at", since))
      .take(SWEEP_BATCH);
    for (const row of old) await ctx.db.delete("visitorsHere", row._id);
    if (old.length === SWEEP_BATCH) await ctx.scheduler.runAfter(0, internal.visitors.sweep, {});
    return null;
  },
});
