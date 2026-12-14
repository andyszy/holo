/**
 * Invite codes (LAWS/civil/citizenship.md, "Invites"). A code is good for one
 * person unless its maker asks for more, up to the law's most. A citizen whose
 * dues are paid invites up to the law's number of people, counted by uses; the
 * sovereign invites as many as he likes. A code is shown once to its maker and kept only as its keyed hash.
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
import { inviteJoins, inviteState, inviteUses, inviteUsesLeft, invitesLeft } from "./kinds";
import { LAW } from "./law";
import { appendEvent } from "./log";

async function makeInvite(
  ctx: MutationCtx,
  maker: Doc<"citizens">,
  uses: number,
): Promise<{ id: Id<"invites">; code: string; expiresAt: number }> {
  const code = newCode();
  const hash = await inviteHash(code);
  if (hash === null) throw new Error("Set HOLO_CLAIM_SECRET (16+ characters) on the deployment first.");
  const expiresAt = Date.now() + LAW.civil.citizenship.inviteLifetimeDays * 86_400_000;
  // The event's check enforces the law (paid dues, the number of uses) before anything is written.
  const { id: made, at } = await appendEvent(ctx, {
    reality: "main",
    author: { kind: "citizen", id: maker._id },
    kind: "invite.made",
    payload: { expiresAt, uses },
    visibility: "private",
  });
  const id = await ctx.db.insert("invites", { maker: maker._id, hash, madeAt: at, expiresAt, made, uses, joined: [] });
  return { id, code, expiresAt };
}

/**
 * Make an invite code good for `uses` people (1 if left out). The code comes
 * back once, here, and is never shown again.
 */
export const make = citizenMutation({
  args: { uses: v.optional(v.number()) },
  returns: v.object({ id: v.id("invites"), code: v.string(), expiresAt: v.number() }),
  handler: async (ctx, { uses }) => await makeInvite(ctx, ctx.citizen, uses ?? 1),
});

/** Cancel one of your open invites. The uses it has left come back to you; whoever joined on it stays. */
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
  /** When the code's last use was spent; null while it has uses left. */
  usedAt: v.union(v.number(), v.null()),
  /** The name of the first citizen the code made, or null. */
  joined: v.union(v.string(), v.null()),
  /** How many people the code is good for. */
  uses: v.number(),
  /** How many have joined on it. */
  joinedCount: v.number(),
  /** Uses left. Whether they can still be spent depends on `cancelledAt` and `expiresAt`. */
  usesLeft: v.number(),
  /** Everyone who joined on it, oldest first. */
  people: v.array(v.object({ name: v.string(), at: v.number() })),
});

/**
 * Your invites, newest first, and how many people the law lets you invite:
 * `limit` is null for the sovereign, who has none, and `left` is how many you
 * may still invite now (null for the sovereign, 0 when dues are unpaid).
 * `paid` says whether your dues are paid. Open and expired are told apart by
 * the reader's clock against `expiresAt`.
 */
export const mine = query({
  args: {},
  returns: v.union(
    v.null(),
    v.object({
      sovereign: v.boolean(),
      paid: v.boolean(),
      limit: v.union(v.number(), v.null()),
      left: v.union(v.number(), v.null()),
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
    const now = Date.now();
    const invites = await Promise.all(
      rows.map(async (r) => {
        const joins = inviteJoins(r);
        const people = await Promise.all(joins.map(async (j) => ({ name: (await ctx.db.get("citizens", j.citizen))?.name ?? "—", at: j.at })));
        return {
          id: r._id,
          madeAt: r.madeAt,
          expiresAt: r.expiresAt,
          cancelledAt: r.cancelledAt ?? null,
          usedAt: inviteState(r, now) === "used" ? (joins.at(-1)?.at ?? null) : null,
          joined: people[0]?.name ?? null,
          uses: inviteUses(r),
          joinedCount: joins.length,
          usesLeft: inviteUsesLeft(r),
          people,
        };
      }),
    );
    const sovereign = me.role === "sovereign";
    return {
      sovereign,
      paid: sovereign || left !== "unpaid",
      limit: sovereign ? null : LAW.civil.citizenship.invitesPerPaidCitizen,
      left: left === "unpaid" ? 0 : left,
      invites,
    };
  },
});

/**
 * Make an invite on the sovereign's behalf, from the command line
 * (`npx convex run invites:makeForSovereign '{"uses":5}'`; `uses` defaults to
 * 1). Deploy access only. The code is printed once and kept nowhere but its hash.
 */
export const makeForSovereign = internalMutation({
  args: { uses: v.optional(v.number()) },
  returns: v.object({ code: v.string(), expiresAt: v.number() }),
  handler: async (ctx, { uses }) => {
    const sovereign = await ctx.db
      .query("citizens")
      .withIndex("by_name", (q) => q.eq("name", LAW.civil.citizenship.foundingCitizenName))
      .unique();
    if (!sovereign || sovereign.role !== "sovereign") refuse("NO_SOVEREIGN", "The sovereign has not claimed his name yet.");
    const { code, expiresAt } = await makeInvite(ctx, sovereign, uses ?? 1);
    return { code, expiresAt };
  },
});
