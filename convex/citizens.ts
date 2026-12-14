import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, internalQuery, type QueryCtx, query } from "./_generated/server";
import { appendEvent } from "./log";

/** The citizen the caller is signed in as, or null for a visitor. */
export async function currentCitizen(ctx: QueryCtx): Promise<Doc<"citizens"> | null> {
  const id = await getAuthUserId<"citizens">(ctx);
  return id === null ? null : await ctx.db.get("citizens", id);
}

/** A citizen by id, for actions (which cannot read the database themselves). */
export const byId = internalQuery({
  args: { id: v.id("citizens") },
  handler: async (ctx, { id }): Promise<Doc<"citizens"> | null> => await ctx.db.get("citizens", id),
});

/**
 * Convex Auth's `createUser` callback for the claim-code method. A citizen
 * exists only as a view of a `citizen.founded` event, whose check enforces the
 * law of citizenship (one citizen, `andy`, until sign-up opens).
 */
export const createFromClaim = internalMutation({
  args: {
    method: v.object({ name: v.literal("claimCode"), profile: v.object({ name: v.string() }) }),
  },
  returns: v.id("citizens"),
  handler: async (ctx, { method }) => {
    const { made } = await appendEvent(ctx, {
      reality: "main",
      author: { kind: "system", name: "registrar" },
      kind: "citizen.founded",
      payload: { name: method.profile.name },
      visibility: "public",
    });
    return made as Id<"citizens">;
  },
});

/** Who the caller is: their citizen record, or null when signed out. */
export const whoAmI = query({
  args: {},
  returns: v.union(
    v.null(),
    v.object({
      id: v.id("citizens"),
      name: v.string(),
      role: v.union(v.literal("sovereign"), v.literal("citizen")),
      foundedAt: v.number(),
    }),
  ),
  handler: async (ctx) => {
    const me = await currentCitizen(ctx);
    return me ? { id: me._id, name: me.name, role: me.role, foundedAt: me.foundedAt } : null;
  },
});

/**
 * How many citizens there are. Anyone may read it. The read is bounded; citizens
 * are few until sign-up opens, and a counter replaces this before they are many.
 */
export const population = query({
  args: {},
  returns: v.number(),
  handler: async (ctx) => (await ctx.db.query("citizens").take(10_000)).length,
});
