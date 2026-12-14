/**
 * Invite codes (LAWS/civil/citizenship.md, "Invites"). A citizen whose dues
 * are paid makes codes up to the law's number; the sovereign makes as many as
 * he likes. A code is shown once to its maker and kept only as its keyed hash.
 * Making and cancelling are private events in the log, seen by the maker only.
 * A visitor redeems a code at /claim through convex/claim.ts.
 */
import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, type MutationCtx, query } from "./_generated/server";
import { inviteHash, newCode } from "./claim";
import { currentCitizen } from "./citizens";
import { refuse } from "./errors";
import { citizenMutation } from "./functions";
import { invitesLeft } from "./kinds";
import { LAW } from "./law";
import { appendEvent } from "./log";

async function makeInvite(ctx: MutationCtx, maker: Doc<"citizens">): Promise<{ id: Id<"invites">; code: string; expiresAt: number }> {
  const code = newCode();
  const hash = await inviteHash(code);
  if (hash === null) throw new Error("Set HOLO_CLAIM_SECRET (16+ characters) on the deployment first.");
  const expiresAt = Date.now() + LAW.civil.citizenship.inviteLifetimeDays * 86_400_000;
  // The event's check enforces the law (paid dues, the number of invites) before anything is written.
  const { id: made, at } = await appendEvent(ctx, {
    reality: "main",
    author: { kind: "citizen", id: maker._id },
    kind: "invite.made",
    payload: { expiresAt },
    visibility: "private",
  });
  const id = await ctx.db.insert("invites", { maker: maker._id, hash, madeAt: at, expiresAt, made });
  return { id, code, expiresAt };
}

/** Make an invite code. The code comes back once, here, and is never shown again. */
export const make = citizenMutation({
  args: {},
  returns: v.object({ id: v.id("invites"), code: v.string(), expiresAt: v.number() }),
  handler: async (ctx) => await makeInvite(ctx, ctx.citizen),
});

/** Cancel one of your open invites; it comes back to you. */
export const cancel = citizenMutation({
  args: { id: v.id("invites") },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    await appendEvent(ctx, {
      reality: "main",
      author: { kind: "citizen", id: ctx.citizen._id },
      kind: "invite.cancelled",
      payload: { invite: id },
      visibility: "private",
    });
    return null;
  },
});

const vInviteRow = v.object({
  id: v.id("invites"),
  madeAt: v.number(),
  expiresAt: v.number(),
  cancelledAt: v.union(v.number(), v.null()),
  usedAt: v.union(v.number(), v.null()),
  /** The name of the citizen the code made. */
  joined: v.union(v.string(), v.null()),
});

/**
 * Your invites, newest first, and how many the law gives you: `limit` is null
 * for the sovereign, who has none. `paid` says whether your dues are paid.
 * Open and expired are told apart by the reader's clock against `expiresAt`.
 */
export const mine = query({
  args: {},
  returns: v.union(
    v.null(),
    v.object({
      sovereign: v.boolean(),
      paid: v.boolean(),
      limit: v.union(v.number(), v.null()),
      invites: v.array(vInviteRow),
    }),
  ),
  handler: async (ctx) => {
    const me = await currentCitizen(ctx);
    if (me === null) return null;
    const left = await invitesLeft(ctx, me);
    const rows = await ctx.db
      .query("invites")
      .withIndex("by_maker", (q) => q.eq("maker", me._id))
      .order("desc")
      .take(200);
    const invites = await Promise.all(
      rows.map(async (r) => ({
        id: r._id,
        madeAt: r.madeAt,
        expiresAt: r.expiresAt,
        cancelledAt: r.cancelledAt ?? null,
        usedAt: r.usedAt ?? null,
        joined: r.usedBy ? ((await ctx.db.get("citizens", r.usedBy))?.name ?? null) : null,
      })),
    );
    const sovereign = me.role === "sovereign";
    return { sovereign, paid: sovereign || left !== "unpaid", limit: sovereign ? null : LAW.civil.citizenship.invitesPerPaidCitizen, invites };
  },
});

/**
 * Make an invite on the sovereign's behalf, from the command line
 * (`npx convex run invites:makeForSovereign`). Deploy access only. The code is
 * printed once and kept nowhere but its hash.
 */
export const makeForSovereign = internalMutation({
  args: {},
  returns: v.object({ code: v.string(), expiresAt: v.number() }),
  handler: async (ctx) => {
    const sovereign = await ctx.db
      .query("citizens")
      .withIndex("by_name", (q) => q.eq("name", LAW.civil.citizenship.foundingCitizenName))
      .unique();
    if (!sovereign || sovereign.role !== "sovereign") refuse("NO_SOVEREIGN", "The sovereign has not claimed his name yet.");
    const { code, expiresAt } = await makeInvite(ctx, sovereign);
    return { code, expiresAt };
  },
});
