/**
 * The one clock. The server's time is the world's time; clients estimate their
 * offset from `now` and never keep a clock of their own. World time in seconds
 * is server time / 1000, and the day's phase is (world time / day length) mod 1,
 * with the day length from LAWS/natural/time.md.
 */
import { v } from "convex/values";

import { action, query } from "./_generated/server";
import { LAW } from "./law";
import { vReality } from "./model";

/**
 * The server's time right now, for clock sync. An action, not a query: a query
 * that reads the time is cached and would go stale. Anyone may call it.
 */
export const now = action({
  args: {},
  returns: v.object({ serverNow: v.number() }),
  handler: async () => ({ serverNow: Date.now() }),
});

/** The clock's law and the log's head for a reality. Reactive: it changes when an event lands. */
export const state = query({
  args: { reality: vReality },
  returns: v.object({
    dayLengthSeconds: v.number(),
    seq: v.number(),
    lastEventAt: v.union(v.number(), v.null()),
    genesisAt: v.union(v.number(), v.null()),
  }),
  handler: async (ctx, { reality }) => {
    const row = await ctx.db
      .query("clock")
      .withIndex("by_reality", (q) => q.eq("reality", reality))
      .unique();
    return {
      dayLengthSeconds: LAW.natural.time.dayLengthSeconds,
      seq: row?.seq ?? 0,
      lastEventAt: row?.lastAt ?? null,
      genesisAt: row?.genesisAt ?? null,
    };
  },
});
