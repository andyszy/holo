/**
 * Acts (LAWS/civil/bills.md). The sovereign's enact job runs on every push to
 * main: it saves the world's record, deploys, and then calls one of these from
 * the command line with the deploy key. `proclaim` makes a merged bill an act,
 * once per commit; `deployed` records a deploy of main that proclaimed
 * nothing; `stall` says where putting a commit into effect failed. No client
 * reaches any of them.
 *
 * `reviewGate` is what the steward's review program asks before it spends
 * anything: whether the steward is in office, whether the month's budget has
 * room for one more review, and which commit is in force. It answers the
 * budget with yes or no only. Private conversations go on the public books a
 * day late on purpose, and a live figure would show when someone talked with
 * the steward.
 */
import { v } from "convex/values";

import { internalMutation, query, type QueryCtx } from "./_generated/server";
import { LAW_FILE, SHA } from "./billKinds";
import { refuse } from "./errors";
import { LAW } from "./law";
import { appendEvent } from "./log";
import { stewardInOffice } from "./office";
import { mayStart } from "./steward/prices";
import { spentThisMonth } from "./stewardBooks";

function commit(sha: string): string {
  const s = sha.trim().toLowerCase();
  if (!SHA.test(s)) refuse("BAD_SHA", "A commit is 40 hex characters.");
  return s;
}

/** Sequence, not wall time, orders builds and a proclamation in the same millisecond. */
export async function proclamation(ctx: QueryCtx, petition: number) {
  const act = await ctx.db.query("acts")
    .withIndex("by_reality_petition", q => q.eq("reality", "main").eq("petition", petition)).unique();
  const event = act && await ctx.db.get("events", act.event);
  if (!act || !event || event.kind !== "act.enacted" || event.reality !== "main" ||
      event.author.kind !== "system" || event.author.name !== "sovereign" || event.payload.number !== petition) return null;
  return { event: act.event, seq: event.seq };
}

async function newestDeploy(ctx: QueryCtx) {
  return await ctx.db.query("deploys").withIndex("by_at").order("desc").first();
}

/**
 * Proclaim the merged bill `pr` for `petition`, whose commit `sha` is now
 * running: appends `act.enacted` with the next act number, the review's
 * description and the law files the bill changed. Calling it again for the
 * same commit changes nothing and returns the same act.
 */
export const proclaim = internalMutation({
  args: { sha: v.string(), pr: v.number(), petition: v.number() },
  returns: v.object({ act: v.number(), already: v.boolean() }),
  handler: async (ctx, args) => {
    const sha = commit(args.sha);
    const done = await ctx.db
      .query("acts")
      .withIndex("by_sha", (q) => q.eq("sha", sha))
      .first();
    if (done) {
      if (done.pr !== args.pr || done.petition !== args.petition) refuse("ACT_EXISTS", `Commit ${sha} is already act ${done.number}, for pull request ${done.pr}.`);
      return { act: done.number, already: true };
    }
    const petition = await ctx.db
      .query("petitions")
      .withIndex("by_reality_number", (q) => q.eq("reality", "main").eq("number", args.petition))
      .first();
    if (!petition) refuse("NO_SUCH_PETITION", `There is no petition ${args.petition}.`);
    const bill = await ctx.db
      .query("bills")
      .withIndex("by_reality_pr", (q) => q.eq("reality", "main").eq("pr", args.pr))
      .unique();
    if (!bill) refuse("NOT_A_BILL", `Pull request ${args.pr} is not a bill on the docket.`);
    // The newest review that passed gives the act its description and the law files it changed.
    const passed = [...bill.reviews].reverse().find((r) => r.verdict === "pass");
    const review = passed ? await ctx.db.get("events", passed.event) : null;
    const p = (review?.payload ?? null) as { description: string; files: string[]; lawFiles: string[] } | null;
    const changed = (p?.files ?? []).filter((f) => LAW_FILE.test(f));
    const newest = await ctx.db
      .query("acts")
      .withIndex("by_reality_number", (q) => q.eq("reality", "main"))
      .order("desc")
      .first();
    const act = (newest?.number ?? 0) + 1;
    await appendEvent(ctx, {
      reality: "main",
      author: { kind: "system", name: "sovereign" },
      kind: "act.enacted",
      payload: {
        petition: petition.event,
        number: petition.number,
        pr: bill.pr,
        act,
        sha,
        description: p?.description ?? `The bill for petition ${petition.number}, pull request ${bill.pr}.`,
        lawFiles: changed.length > 0 ? changed : (p?.lawFiles ?? []),
      },
      visibility: "public",
      law: "LAWS/civil/bills.md",
    });
    return { act, already: false };
  },
});

/**
 * Putting commit `sha` into effect failed at `step` (a few plain words:
 * "snapshot", "convex deploy", "vercel"). Appends `act.stalled`, naming the
 * merged bill whose commit it is, if any. The commit in force does not change.
 */
export const stall = internalMutation({
  args: { sha: v.string(), step: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const sha = commit(args.sha);
    const bill = await ctx.db
      .query("bills")
      .withIndex("by_merge_sha", (q) => q.eq("mergeSha", sha))
      .first();
    const ref =
      bill && bill.state === "merged"
        ? { petition: bill.petitionEvent as string, number: bill.petition, pr: bill.pr }
        : { petition: null, number: null, pr: null };
    await appendEvent(ctx, {
      reality: "main",
      author: { kind: "system", name: "sovereign" },
      kind: "act.stalled",
      payload: { sha, step: args.step.trim(), ...ref },
      visibility: "public",
      law: "LAWS/civil/bills.md",
    });
    return null;
  },
});

/** A deploy of main that proclaimed no act is running: its commit is now the one in force. Recording the same commit twice in a row changes nothing. */
export const deployed = internalMutation({
  args: { sha: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const sha = commit(args.sha);
    if ((await newestDeploy(ctx))?.sha === sha) return null;
    await ctx.db.insert("deploys", { sha, at: Date.now(), act: null });
    return null;
  },
});

/**
 * What the review program asks before a review: is the steward in office,
 * does this month's budget have room for one more review at its reserve
 * (LAWS/civil/bills.md), and which commit is in force (null before any was
 * recorded). Anyone may read it. It returns these three answers and nothing else.
 */
export const reviewGate = query({
  args: {},
  returns: v.object({ inOffice: v.boolean(), budgetRoom: v.boolean(), inForceSha: v.union(v.string(), v.null()) }),
  handler: async (ctx) => {
    const spent = await spentThisMonth(ctx, Date.now());
    const room = mayStart({
      spentThisMonthMicros: spent,
      worstCaseMicros: Math.round(LAW.civil.bills.reviewReserveUsd * 1_000_000),
      budgetUsdPerMonth: LAW.civil.steward.stewardBudgetUsdPerMonth,
    });
    return { inOffice: await stewardInOffice(), budgetRoom: room.ok, inForceSha: (await newestDeploy(ctx))?.sha ?? null };
  },
});
