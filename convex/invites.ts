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
import { internal } from "./_generated/api";
import { internalMutation, type MutationCtx, query, type QueryCtx } from "./_generated/server";
import { inviteHash, newCode } from "./claim";
import { currentCitizen } from "./citizens";
import { refuse } from "./errors";
import { citizenMutation } from "./functions";
import { giftToReturn, refuseOverAllowance, inviteGiftMicros, inviteJoins, inviteState, inviteUses, inviteUsesLeft, invitesLeft, sovereignGiftProblem, unmadePaidInvites } from "./kinds";
import { LAW } from "./law";
import type { MoneyMode } from "./ledgerKinds";
import { appendEvent } from "./log";
import { currentMode } from "./stripe";
import { available } from "./tokens";

/** Whether the citizen has a payment for an invitation open at Stripe right now. */
async function paying(ctx: QueryCtx, citizen: Id<"citizens">): Promise<boolean> {
  const mode = currentMode();
  if (mode === null) return false;
  const hold = await ctx.db
    .query("inviteHolds")
    .withIndex("by_citizen_mode", (q) => q.eq("citizen", citizen).eq("mode", mode))
    .first();
  return hold !== null && hold.until > Date.now();
}

/**
 * How an invitation made now by `maker` for `uses` people carries its gift
 * (LAWS/civil/citizenship.md): the sovereign's free, at the amount he names
 * (`sovereignMicros`) or the law's, a citizen's from their balance when it
 * holds all of it, otherwise paid for at Stripe first. Null when no gift is
 * carried (payments not open, or the law's gift is zero).
 */
export async function giftPlan(
  ctx: QueryCtx,
  maker: Doc<"citizens">,
  uses: number,
  sovereignMicros?: number,
): Promise<null | { micros: number; mode: MoneyMode; totalMicros: number; funding: "sovereign" | "balance" | "payment"; balanceMicros: number }> {
  const mode = currentMode();
  const micros = maker.role === "sovereign" && sovereignMicros !== undefined ? sovereignMicros : inviteGiftMicros();
  if (mode === null || micros === 0) return null;
  const totalMicros = micros * uses;
  const balanceMicros = await available(ctx, maker._id, mode);
  const funding = maker.role === "sovereign" ? "sovereign" : balanceMicros >= totalMicros ? "balance" : "payment";
  return { micros, mode, totalMicros, funding, balanceMicros };
}

async function makeInvite(
  ctx: MutationCtx,
  maker: Doc<"citizens">,
  uses: number,
  paid?: Doc<"invitePayments">,
  sovereignMicros?: number,
): Promise<{ id: Id<"invites">; code: string; expiresAt: number }> {
  const code = newCode();
  const hash = await inviteHash(code);
  if (hash === null) throw new Error("Set HOLO_CLAIM_SECRET (16+ characters) on the deployment first.");
  const expiresAt = Date.now() + LAW.civil.citizenship.inviteLifetimeDays * 86_400_000;
  const plan = paid ? null : await giftPlan(ctx, maker, uses, sovereignMicros);
  if (plan?.funding === "payment") {
    // The law's own refusals come first: a code no payment could make is refused for what it is.
    const max = LAW.civil.citizenship.inviteCodeMaxUses;
    if (!Number.isInteger(uses) || uses < 1 || uses > max) refuse("BAD_USES", `A code is good for 1 to ${max} people.`);
    await refuseOverAllowance(ctx, maker, uses);
    refuse(
      "NEEDS_PAYMENT",
      `This invitation carries $${(plan.totalMicros / 1_000_000).toFixed(2)} of gifts and your balance holds $${(plan.balanceMicros / 1_000_000).toFixed(2)}. Pay for the gifts to make the code.`,
    );
  }
  const gift = paid
    ? { micros: paid.giftMicros, funding: "payment" as const, payment: paid._id }
    : plan
      ? { micros: plan.micros, funding: plan.funding }
      : undefined;
  const setAsideMicros = plan?.funding === "balance" ? plan.totalMicros : undefined;
  // The event's check enforces the law (paid dues, the number of uses, the gift) before anything is written.
  const { id: made, at } = await appendEvent(ctx, {
    reality: "main",
    author: { kind: "citizen", id: maker._id },
    kind: "invite.made",
    payload: { expiresAt, uses, ...(gift ? { gift } : {}), ...(setAsideMicros !== undefined ? { setAsideMicros } : {}) },
    visibility: "private",
  });
  const mode = paid?.mode ?? plan?.mode;
  const giftRow =
    gift && mode
      ? {
          micros: gift.micros,
          mode,
          funding: gift.funding,
          heldMicros: gift.funding === "sovereign" ? 0 : gift.micros * uses,
          ...(paid ? { payment: paid._id } : {}),
          given: [],
        }
      : undefined;
  const id = await ctx.db.insert("invites", { maker: maker._id, hash, madeAt: at, expiresAt, made, uses, joined: [], ...(giftRow ? { gift: giftRow } : {}) });
  // Gifts set aside for places no one took go back by themselves when the code runs out.
  if (giftRow && giftRow.funding !== "sovereign") await ctx.scheduler.runAt(expiresAt + 1000, internal.invites.returnWhenRunOut, { id });
  return { id, code, expiresAt };
}

/**
 * The gift the sovereign named for each person, in micro-dollars, checked; or
 * undefined when none was named. Anyone else naming one is refused.
 */
function namedGift(maker: Doc<"citizens">, giftUsd: number | undefined): number | undefined {
  if (giftUsd === undefined) return undefined;
  if (maker.role !== "sovereign") refuse("NOT_PERMITTED", "Only the sovereign names the gift on his invitations.");
  const problem = sovereignGiftProblem(giftUsd);
  if (problem) refuse("BAD_GIFT", problem);
  if (currentMode() === null) refuse("NO_GIFT", "No gift can be carried while payments are not open.");
  return giftUsd * 1_000_000;
}

/**
 * Make an invite code good for `uses` people (1 if left out). The code comes
 * back once, here, and is never shown again. A citizen's invitation sets its
 * gifts aside from their balance; if the balance is short this refuses with
 * NEEDS_PAYMENT, and the gifts are paid for at Stripe instead
 * (`payments.startInviteCheckout`, then `reveal`). The sovereign may name the
 * gift for each person in whole dollars (`giftUsd`); nothing is paid or set
 * aside for it, and it is given when each person joins.
 */
export const make = citizenMutation({
  args: { uses: v.optional(v.number()), giftUsd: v.optional(v.number()) },
  returns: v.object({ id: v.id("invites"), code: v.string(), expiresAt: v.number() }),
  handler: async (ctx, { uses, giftUsd }) => await makeInvite(ctx, ctx.citizen, uses ?? 1, undefined, namedGift(ctx.citizen, giftUsd)),
});

/**
 * Makes the code for an invitation whose gifts were paid for at Stripe, once
 * the payment is recorded. The code exists only from here, and comes back
 * once. Asking again for the same payment refuses: a payment makes one code.
 */
export const reveal = citizenMutation({
  args: { payment: v.id("invitePayments") },
  returns: v.object({ id: v.id("invites"), code: v.string(), expiresAt: v.number() }),
  handler: async (ctx, { payment }) => {
    const paid = await ctx.db.get("invitePayments", payment);
    if (!paid || paid.maker !== ctx.citizen._id) refuse("NO_SUCH_PAYMENT", "There is no paid invitation of yours waiting for its code.");
    if (paid.madeBy !== undefined) refuse("ALREADY_MADE", "That invitation's code was already made and shown once.");
    if (paid.closedBy !== undefined || paid.uses === 0) refuse("CLOSED", "Stripe took that payment back, so the invitation was closed.");
    return await makeInvite(ctx, ctx.citizen, paid.uses, paid);
  },
});

/** Cancel one of your open invites. The uses it has left come back to you, and so do the gifts set aside for them; whoever joined on it stays. */
export const cancel = citizenMutation({
  args: { id: v.id("invites") },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    const invite = await ctx.db.get("invites", id);
    const back = invite ? giftToReturn(invite) : undefined;
    await appendEvent(ctx, {
      reality: "main",
      author: { kind: "citizen", id: ctx.citizen._id },
      kind: "invite.cancelled",
      payload: { invite: id, ...(back !== undefined && invite?.gift ? { giftBackMicros: back, citizen: invite.maker, mode: invite.gift.mode } : {}) },
      visibility: "private",
    });
    return null;
  },
});

/** Scheduled for when a code runs out: gifts still set aside for places no one took go back to its maker. */
export const returnWhenRunOut = internalMutation({
  args: { id: v.id("invites") },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    const invite = await ctx.db.get("invites", id);
    if (!invite?.gift || inviteState(invite, Date.now()) !== "expired") return null;
    const back = giftToReturn(invite);
    if (back === undefined || invite.gift.mode !== currentMode()) return null;
    await appendEvent(ctx, {
      reality: "main",
      author: { kind: "system", name: "registrar" },
      kind: "invite.expired",
      payload: { invite: id, giftBackMicros: back, citizen: invite.maker, mode: invite.gift.mode },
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
  /** The gift each place carries, in micro-dollars, and how it was funded; null for a code made before gifts. */
  gift: v.union(
    v.null(),
    v.object({ micros: v.number(), funding: v.union(v.literal("sovereign"), v.literal("balance"), v.literal("payment")), heldMicros: v.number(), returned: v.boolean() }),
  ),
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
      /** What each place on a new invitation carries, micro-dollars; 0 when payments are not open. */
      giftMicros: v.number(),
      /** The caller's building balance now, micro-dollars. */
      balanceMicros: v.number(),
      /** Invitations paid for whose code is waiting to be shown. */
      paidWaiting: v.array(v.object({ id: v.id("invitePayments"), uses: v.number(), giftMicros: v.number() })),
      /** True while a payment for an invitation is open at Stripe. */
      paying: v.boolean(),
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
          gift: r.gift ? { micros: r.gift.micros, funding: r.gift.funding, heldMicros: r.gift.heldMicros, returned: r.gift.returnedBy !== undefined } : null,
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
      giftMicros: currentMode() === null ? 0 : inviteGiftMicros(),
      balanceMicros: await available(ctx, me._id),
      paidWaiting: (await unmadePaidInvites(ctx, me._id)).map((p) => ({ id: p._id, uses: p.uses, giftMicros: p.giftMicros })),
      paying: await paying(ctx, me._id),
    };
  },
});

/**
 * Make an invite on the sovereign's behalf, from the command line
 * (`npx convex run invites:makeForSovereign '{"uses":5,"giftUsd":20}'`; `uses`
 * defaults to 1, `giftUsd` to the law's gift). Deploy access only. The code is
 * printed once and kept nowhere but its hash.
 */
export const makeForSovereign = internalMutation({
  args: { uses: v.optional(v.number()), giftUsd: v.optional(v.number()) },
  returns: v.object({ code: v.string(), expiresAt: v.number() }),
  handler: async (ctx, { uses, giftUsd }) => {
    const { code, expiresAt } = await inviteForSovereign(ctx, uses ?? 1, giftUsd);
    return { code, expiresAt };
  },
});

/** An invite on the sovereign's behalf, for `makeForSovereign` and the built-in agent's command-line trial (convex/builtinAgent.ts). */
export async function inviteForSovereign(ctx: MutationCtx, uses: number, giftUsd?: number): Promise<{ id: Id<"invites">; code: string; expiresAt: number }> {
  const sovereign = await ctx.db
    .query("citizens")
    .withIndex("by_name", (q) => q.eq("name", LAW.civil.citizenship.foundingCitizenName))
    .unique();
  if (!sovereign || sovereign.role !== "sovereign") refuse("NO_SOVEREIGN", "The sovereign has not claimed his name yet.");
  return await makeInvite(ctx, sovereign, uses, undefined, namedGift(sovereign, giftUsd));
}

/**
 * The gift the signed-in citizen arrived with, if their invitation carried
 * one: who gave it and how much, for the one notice that says so. Their own
 * only; null for a visitor and for anyone who came without a gift.
 */
export const myGift = query({
  args: {},
  returns: v.union(v.null(), v.object({ id: v.id("events"), from: v.string(), micros: v.number() })),
  handler: async (ctx) => {
    const me = await currentCitizen(ctx);
    if (me === null) return null;
    const event = await ctx.db
      .query("events")
      .withIndex("by_kind_citizen", (q) => q.eq("reality", "main").eq("kind", "invite.gift").eq("payload.citizen", me._id))
      .first();
    if (!event) return null;
    const p = event.payload as { giver: Id<"citizens">; micros: number };
    const giver = await ctx.db.get("citizens", p.giver);
    return giver ? { id: event._id, from: giver.name, micros: p.micros } : null;
  },
});
