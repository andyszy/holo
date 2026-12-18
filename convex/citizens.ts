import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, internalQuery, type QueryCtx, query } from "./_generated/server";
import { nextWelcomeGift } from "./kinds";
import { noticeFor, vRepairNotice } from "./repairKinds";
import { appendEvent } from "./log";
import { currentMode } from "./stripe";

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
 * law of citizenship. The claim code founds only `andy`.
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

/** Found a citizen without an invite. The phone proof is spent by claim:join in this same transaction. */
export const createFromPhone = internalMutation({
  args: {
    method: v.object({ name: v.literal("openJoin"), profile: v.object({ name: v.string() }) }),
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
    const gift = await nextWelcomeGift(ctx);
    if (gift) {
      await appendEvent(ctx, {
        reality: "main",
        author: { kind: "system", name: "registrar" },
        kind: "welcome.gift",
        payload: { citizen: made, funding: "sovereign", memo: "Welcome gift", ...gift },
        visibility: "private",
      });
    }
    return made as Id<"citizens">;
  },
});

/**
 * Convex Auth's `createUser` callback for the invite-code method. convex/claim.ts
 * has already found the invite open and the name free; the `citizen.founded`
 * check makes sure again in this same transaction, and its apply spends the code.
 */
export const createFromInvite = internalMutation({
  args: {
    method: v.object({ name: v.literal("inviteCode"), profile: v.object({ name: v.string(), invite: v.id("invites") }) }),
  },
  returns: v.id("citizens"),
  handler: async (ctx, { method }) => {
    const invite = await ctx.db.get("invites", method.profile.invite);
    const maker = invite ? await ctx.db.get("citizens", invite.maker) : null;
    if (!invite || !maker) throw new Error("An invite names its maker.");
    const { made } = await appendEvent(ctx, {
      reality: "main",
      author: { kind: "system", name: "registrar" },
      kind: "citizen.founded",
      payload: { name: method.profile.name, invitedBy: maker._id, inviter: maker.name, invite: invite._id },
      visibility: "public",
    });
    // The invitation's gift (LAWS/civil/citizenship.md), in the same transaction: the new citizen arrives with it.
    if (invite.gift && invite.gift.mode === currentMode()) {
      await appendEvent(ctx, {
        reality: "main",
        author: { kind: "system", name: "registrar" },
        kind: "invite.gift",
        payload: { invite: invite._id, citizen: made, giver: maker._id, micros: invite.gift.micros, mode: invite.gift.mode },
        visibility: "private",
      });
    }
    return made as Id<"citizens">;
  },
});

/**
 * Every citizen, oldest first, with who invited them. Anyone may read it: names
 * and the record of who brought whom in are public. Bounded like `population`.
 */
export const list = query({
  args: {},
  returns: v.array(
    v.object({
      name: v.string(),
      role: v.union(v.literal("sovereign"), v.literal("citizen")),
      foundedAt: v.number(),
      invitedBy: v.union(v.string(), v.null()),
    }),
  ),
  handler: async (ctx) => {
    const rows = await ctx.db.query("citizens").take(10_000);
    const names = new Map(rows.map((c) => [c._id, c.name]));
    return rows.map((c) => ({
      name: c.name,
      role: c.role,
      foundedAt: c.foundedAt,
      invitedBy: c.invitedBy ? (names.get(c.invitedBy) ?? null) : null,
    }));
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
      /** Whether this deployment has the built-in agent switched on, so the composer needs no query of its own. */
      builtinAgent: v.boolean(),
      repairNotices: v.optional(v.array(vRepairNotice)),
    }),
  ),
  handler: async (ctx) => {
    const me = await currentCitizen(ctx);
    if (!me) return null;
    const notices = await ctx.db.query("repairs").withIndex("by_maker", q => q.eq("maker", me._id)).order("desc").take(10);
    return { id: me._id, name: me.name, role: me.role, foundedAt: me.foundedAt, builtinAgent: process.env.HOLO_BUILTIN_AGENT === "1",
      ...(notices.length ? { repairNotices: await Promise.all(notices.map(row => noticeFor(ctx, row, me._id))) } : {}) };
  },
});

/**
 * How many citizens there are. Anyone may read it. The read is bounded; citizens
 * are counted up to 10,000.
 */
export const population = query({
  args: {},
  returns: v.number(),
  handler: async (ctx) => (await ctx.db.query("citizens").take(10_000)).length,
});
