/**
 * Bills on the docket (LAWS/civil/bills.md). GitHub's signed webhooks
 * (convex/github.ts) are the only source: the two internal mutations here
 * record what a verified delivery reports, once per delivery, as `bill.*`
 * events, and put each review's cost on the steward's books. Anyone reads a
 * petition's bills through `forPetition`.
 *
 * Everything from GitHub is data. A review's words count as the steward's
 * only because they came in the steward App's own check run, which the
 * webhook checked before calling `review`.
 */
import { ConvexError, v } from "convex/values";

import type { Doc } from "./_generated/dataModel";
import { internalMutation, query, type QueryCtx } from "./_generated/server";
import { GATES, GROUNDS, patchSides, type Review, reviewOutcome } from "./billKinds";
import { appendEvent } from "./log";
import { postRulingLine, recordSpend, reviewLineWords } from "./stewardBooks";

async function petitionByNumber(ctx: QueryCtx, number: number): Promise<Doc<"petitions"> | null> {
  return await ctx.db
    .query("petitions")
    .withIndex("by_reality_number", (q) => q.eq("reality", "main").eq("number", number))
    .first();
}

async function delivered(ctx: QueryCtx, delivery: string): Promise<boolean> {
  return (
    (await ctx.db
      .query("githubDeliveries")
      .withIndex("by_delivery", (q) => q.eq("delivery", delivery))
      .first()) !== null
  );
}

/** Runs `append` and returns the kind it wrote, or says why the law refused it. Nothing is written when it is refused: a kind's check runs first. */
async function recorded(append: () => Promise<string>): Promise<string> {
  try {
    return await append();
  } catch (e) {
    if (!(e instanceof ConvexError)) throw e;
    const d = e.data as { code?: string } | undefined;
    return `not recorded: ${d?.code ?? "REFUSED"}`;
  }
}

const vAction = v.union(v.literal("opened"), v.literal("ready"), v.literal("drafting"), v.literal("closed"), v.literal("merged"));

/** The kind each pull request step is recorded as: the only kinds `pullRequest` can append. */
export const PULL_REQUEST_KINDS = {
  opened: "bill.opened",
  ready: "bill.ready",
  drafting: "bill.drafting",
  closed: "bill.closed",
  merged: "bill.merged",
} as const;

/**
 * A bill's pull request was opened, sent to review, turned back into a draft,
 * closed or merged. Called only by the webhook, after the signature, the
 * repository, the branch and the petition line were checked. Returns what it did.
 */
export const pullRequest = internalMutation({
  args: {
    delivery: v.string(),
    action: vAction,
    petition: v.number(),
    pr: v.number(),
    url: v.string(),
    branch: v.string(),
    headSha: v.string(),
    draft: v.boolean(),
    mergeSha: v.union(v.string(), v.null()),
  },
  returns: v.string(),
  handler: async (ctx, a) => {
    if (await delivered(ctx, a.delivery)) return "already recorded";
    const row = await petitionByNumber(ctx, a.petition);
    let outcome = "not recorded: NO_SUCH_PETITION";
    if (row) {
      const base = { petition: row.event, number: row.number, pr: a.pr, url: a.url, branch: a.branch, headSha: a.headSha };
      const payload =
        a.action === "opened" ? { ...base, draft: a.draft } : a.action === "merged" ? { ...base, mergeSha: a.mergeSha } : base;
      const kind = PULL_REQUEST_KINDS[a.action];
      outcome = await recorded(async () => {
        await appendEvent(ctx, {
          reality: "main",
          author: { kind: "system", name: "github" },
          kind: PULL_REQUEST_KINDS[a.action],
          payload,
          visibility: "public",
          law: "LAWS/civil/bills.md",
        });
        return kind;
      });
    }
    await ctx.db.insert("githubDeliveries", { delivery: a.delivery, event: "pull_request", at: Date.now(), outcome });
    return outcome;
  },
});

const vReview = v.object({
  verdict: v.union(v.literal("pass"), v.literal("fail")),
  gate: v.union(v.null(), ...GATES.map((g) => v.literal(g))),
  grounds: v.array(v.union(...GROUNDS.map((g) => v.literal(g)))),
  description: v.string(),
  costAndRisk: v.string(),
  advice: v.string(),
  charterClauses: v.array(v.string()),
  lawFiles: v.array(v.string()),
  lawPatches: v.array(v.object({ file: v.string(), patch: v.string() })),
  files: v.array(v.string()),
  model: v.string(),
  costMicros: v.number(),
});

/**
 * The steward's review of a bill, from its App's completed check run. Records
 * `bill.reviewed` and puts what the review cost on the books as its own line
 * (LAWS/civil/bills.md), once per check run. The cost is recorded even when
 * the review cannot be, since the money was spent either way.
 */
export const review = internalMutation({
  args: { delivery: v.string(), checkRun: v.number(), petition: v.number(), pr: v.number(), url: v.string(), headSha: v.string(), review: vReview },
  returns: v.string(),
  handler: async (ctx, a) => {
    if (await delivered(ctx, a.delivery)) return "already recorded";
    const costed =
      (await ctx.db
        .query("githubDeliveries")
        .withIndex("by_check_run", (q) => q.eq("checkRun", a.checkRun))
        .first()) !== null;
    const row = await petitionByNumber(ctx, a.petition);
    let outcome = "not recorded: NO_SUCH_PETITION";
    if (row) {
      outcome = await recorded(async () => {
        await appendEvent(ctx, {
          reality: "main",
          author: { kind: "system", name: "steward" },
          kind: "bill.reviewed",
          payload: { petition: row.event, number: row.number, pr: a.pr, url: a.url, headSha: a.headSha, checkRun: a.checkRun, ...a.review },
          visibility: "public",
          law: "LAWS/civil/bills.md",
        });
        return "bill.reviewed";
      });
    }
    const now = Date.now();
    if (!costed && a.review.costMicros > 0) {
      const spend = await recordSpend(ctx, { job: "review", petition: a.petition, micros: a.review.costMicros, worstCase: false, model: a.review.model, requestId: null }, now);
      await postRulingLine(ctx, spend, reviewLineWords(a.petition));
    }
    await ctx.db.insert("githubDeliveries", { delivery: a.delivery, event: "check_run", at: now, outcome, checkRun: a.checkRun });
    return outcome;
  },
});

/** A review as the docket shows it: the steward's words, its advice apart, and each law's text before and after. */
function shownReview(event: Doc<"events">) {
  const p = event.payload as Review & { headSha: string; checkRun: number };
  return {
    at: event.at,
    headSha: p.headSha,
    /** passed, refused (on grounds), stopped (by a gate, which says why) or incomplete (the review could not be completed). */
    outcome: reviewOutcome(p),
    verdict: p.verdict,
    gate: p.gate,
    grounds: p.grounds,
    description: p.description,
    costAndRisk: p.costAndRisk,
    /** The steward's view of whether the change is wise: advice, never a ground (LAWS/civil/bills.md). */
    advice: p.advice,
    charterClauses: p.charterClauses,
    lawFiles: p.lawFiles,
    lawChanges: p.lawPatches.map((l) => ({ file: l.file, ...patchSides(l.patch) })),
    files: p.files,
    model: p.model,
    costMicros: p.costMicros,
  };
}

/**
 * A petition's bills, oldest first, each with its trail, its reviews, and
 * its act once proclaimed; null when there is no such petition. Anyone may
 * read it. Every string is plain text to show as text.
 */
export const forPetition = query({
  args: { number: v.number() },
  handler: async (ctx, { number }) => {
    const petition = await petitionByNumber(ctx, number);
    if (!petition) return null;
    const rows = await ctx.db
      .query("bills")
      .withIndex("by_reality_petition", (q) => q.eq("reality", "main").eq("petition", number))
      .take(50);
    const bills = await Promise.all(
      rows
        .sort((a, b) => a.openedAt - b.openedAt)
        .map(async (b) => {
          const reviews = [];
          for (const r of b.reviews) {
            const event = await ctx.db.get("events", r.event);
            if (event) reviews.push(shownReview(event));
          }
          const act =
            b.act === undefined
              ? null
              : await ctx.db
                  .query("acts")
                  .withIndex("by_reality_number", (q) => q.eq("reality", "main").eq("number", b.act as number))
                  .unique();
          return {
            pr: b.pr,
            url: b.url,
            branch: b.branch,
            state: b.state,
            openedAt: b.openedAt,
            headSha: b.headSha,
            mergeSha: b.mergeSha ?? null,
            trail: b.trail.map((t) => ({ step: t.step, at: t.at })),
            reviews,
            act: act ? { number: act.number, sha: act.sha, at: act.at } : null,
            stalled: b.stalled ? { step: b.stalled.step, at: b.stalled.at, sha: b.stalled.sha } : null,
          };
        }),
    );
    return { petition: petition.number, status: petition.status, bills };
  },
});
