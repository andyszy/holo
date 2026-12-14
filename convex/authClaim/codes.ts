import { v } from "convex/values";

import { mutation, query } from "./_generated/server";

/**
 * Store a new code's hash and revoke every code still open for the same
 * person: one live code at a time for the founder, and one for each citizen a
 * recovery code is minted for.
 */
export const record = mutation({
  args: { hash: v.string(), forUser: v.optional(v.string()) },
  returns: v.null(),
  handler: async (ctx, { hash, forUser }) => {
    const open = await ctx.db
      .query("codes")
      .withIndex("by_state", (q) => q.eq("state", "open"))
      .collect();
    for (const row of open) if (row.forUser === forUser) await ctx.db.patch("codes", row._id, { state: "revoked" });
    await ctx.db.insert("codes", { hash, state: "open", mintedAt: Date.now(), ...(forUser === undefined ? {} : { forUser }) });
    return null;
  },
});

/** The state of a code, or "unknown". */
export const status = query({
  args: { hash: v.string() },
  returns: v.union(v.literal("open"), v.literal("used"), v.literal("revoked"), v.literal("unknown")),
  handler: async (ctx, { hash }) => {
    const row = await ctx.db
      .query("codes")
      .withIndex("by_hash", (q) => q.eq("hash", hash))
      .unique();
    return row?.state ?? "unknown";
  },
});

/** The state of a code, and who a recovery code signs in as (null for the founder's claim codes). */
export const lookup = query({
  args: { hash: v.string() },
  returns: v.object({
    state: v.union(v.literal("open"), v.literal("used"), v.literal("revoked"), v.literal("unknown")),
    forUser: v.union(v.string(), v.null()),
  }),
  handler: async (ctx, { hash }) => {
    const row = await ctx.db
      .query("codes")
      .withIndex("by_hash", (q) => q.eq("hash", hash))
      .unique();
    return { state: row?.state ?? ("unknown" as const), forUser: row?.forUser ?? null };
  },
});

/** Spend an open code for a user. Throws unless the code is open, so a code works once. */
export const redeem = mutation({
  args: { hash: v.string(), userId: v.string() },
  returns: v.null(),
  handler: async (ctx, { hash, userId }) => {
    const row = await ctx.db
      .query("codes")
      .withIndex("by_hash", (q) => q.eq("hash", hash))
      .unique();
    if (row === null || row.state !== "open") throw new Error("This claim code is not open.");
    await ctx.db.patch("codes", row._id, { state: "used", usedAt: Date.now(), userId });
    return null;
  },
});
