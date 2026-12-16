/**
 * The steward rules on the docket (LAWS/civil/steward.md: "The steward rules
 * on petitions in the order they were filed").
 *
 * Filing a petition, and an hourly sweep, wake `run`. `run` takes the desk
 * (the one `stewardClaim` row) in a mutation, calls the model with no
 * transaction open, and gives the desk back in a second mutation that records
 * the cost and, on success, appends the `petition.ruled` event. Convex runs
 * mutations one at a time against the same rows, so only one run holds the
 * desk: two rulings never pass the budget check together. A run that dies
 * holding the desk leaves a row past its `expiresAt`, and the next run takes
 * it over.
 *
 * The runner takes the oldest waiting petition. After a retryable failure it
 * waits with a growing delay and tries again, at most MAX_RULING_TRIES times;
 * then it gives up for now, and the petition simply waits, skipped, until the
 * next filing or the hourly sweep clears the tries and starts again. A failure
 * is never posted as a ruling. When the budget is spent, the steward is not
 * set up, or the API refuses the key, nothing is tried until the sweep.
 */
import { ConvexError, v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, type MutationCtx } from "./_generated/server";
import { LAW, LAW_TEXTS } from "./law";
import { balance } from "./ledger";
import { appendEvent } from "./log";
import type { RuledPayload } from "./kinds";
import { stewardInOffice } from "./office";
import { CAPS, JOBS, rule, type PetitionInput, type Ruling, type StewardResult, type WorldSnapshot } from "./steward";
import { dayOf, postRulingLine, recordSpend, rulingLineWords, spentThisMonth } from "./stewardBooks";
import { currentMode } from "./stripe";
import { CHARTER_TEXT } from "../src/law/library";

/** Tries at one petition before the runner gives up on it until the next filing or sweep. Not law: a bound on retrying. */
export const MAX_RULING_TRIES = 4;
/** The first retry waits this long; each after waits four times longer (1, 4, 16 minutes). */
const RETRY_FIRST_MS = 60_000;
/** How long a petition whose ruling failed for good waits before the steward tries it again. Not law: a bound on spending. */
const HARD_FAILURE_WAIT_MS = 24 * 60 * 60 * 1000;
/** How long a run may hold the desk: the harness's own deadline for a ruling, and a minute to spare. */
const CLAIM_MS = JOBS.rule.deadlineMs + 60_000;

/** Failures that say nothing about the petition: the whole queue waits for the sweep. */
function stopsTheQueue(r: Extract<StewardResult<Ruling>, { ok: false }>): boolean {
  return ["NOT_CONFIGURED", "CHARTER_MISMATCH", "UNKNOWN_MODEL", "OVER_BUDGET"].includes(r.code) || (r.code === "API_ERROR" && !r.retryable);
}

/** The world as the steward is shown it (StewardContext.state). */
export async function snapshot(ctx: MutationCtx, now: number): Promise<WorldSnapshot> {
  const mode = currentMode();
  const waiting = await ctx.db
    .query("petitions")
    .withIndex("by_reality_status_number", (q) => q.eq("reality", "main").eq("status", "filed"))
    .take(1000);
  return {
    population: (await ctx.db.query("citizens").take(10_000)).length,
    treasuryCents: mode ? await balance(ctx, "treasury", mode) : 0,
    reserveCents: mode ? await balance(ctx, "reserve", mode) : 0,
    waitingPetitions: waiting.length,
    today: dayOf(now),
  };
}

/**
 * Wake the steward: clear the tries it gave up on and schedule a run. Called
 * when a petition is filed and by the hourly sweep. Does nothing while the
 * steward is not in office.
 */
export async function wakeSteward(ctx: MutationCtx): Promise<void> {
  if (!(await stewardInOffice())) return;
  const now = Date.now();
  for (const row of await ctx.db.query("rulingTries").take(100)) {
    if (row.gaveUpAt === undefined) continue;
    // Resume only the old length rejection, retaining the attempts already paid for.
    if (row.tries < MAX_RULING_TRIES && row.lastCode === "BAD_OUTPUT" &&
        row.lastMessage === "The model's reply failed the server's checks: cost_and_risk is longer than 1600 characters.") {
      await ctx.db.patch("rulingTries", row._id, {
        gaveUpAt: undefined, nextTryAt: now, correction: `keep cost_and_risk within ${CAPS.costAndRisk} characters`,
      });
      continue;
    }
    const hard = row.cooldown ?? (row.tries < MAX_RULING_TRIES);
    if (hard && now - row.gaveUpAt < HARD_FAILURE_WAIT_MS) continue;
    await ctx.db.delete("rulingTries", row._id);
  }
  await ctx.scheduler.runAfter(0, internal.rulings.run, {});
}

/** The hourly sweep (convex/crons.ts). */
export const sweep = internalMutation({
  args: {},
  handler: async (ctx) => {
    await wakeSteward(ctx);
    return null;
  },
});

/** Take the desk and the oldest petition the steward may rule on now, with what it needs to rule. Null when there is none or the desk is taken. */
export const claim = internalMutation({
  args: {},
  handler: async (ctx) => {
    if (!(await stewardInOffice())) return null;
    const now = Date.now();
    const held = await ctx.db.query("stewardClaim").first();
    if (held && held.expiresAt > now) return null;
    let next: Doc<"petitions"> | null = null;
    let correction: string | undefined;
    for (const row of await ctx.db
      .query("petitions")
      .withIndex("by_reality_status_number", (q) => q.eq("reality", "main").eq("status", "filed"))
      .take(100)) {
      // A petition under a takedown waits: the steward does not repeat words that came down.
      if (row.takenDown !== undefined) continue;
      const tries = await ctx.db
        .query("rulingTries")
        .withIndex("by_number", (q) => q.eq("number", row.number))
        .unique();
      if (tries?.gaveUpAt !== undefined) continue;
      // The oldest is waiting out its delay: keep the order and let its retry wake the runner.
      if (tries && tries.nextTryAt > now) return null;
      correction = tries?.correction;
      next = row;
      break;
    }
    if (!next) return null;
    if (held) await ctx.db.delete("stewardClaim", held._id);
    const desk = await ctx.db.insert("stewardClaim", { number: next.number, claimedAt: now, expiresAt: now + CLAIM_MS });
    const petition: PetitionInput = { number: next.number, authorName: next.by, text: next.text, filedAt: next.filedAt };
    return { desk, petition, correction: correction ?? null, state: await snapshot(ctx, now), spentThisMonthMicros: await spentThisMonth(ctx, now) };
  },
});

/** Rule on waiting petitions, one at a time, oldest first. Scheduled; never called by a client. */
export const run = internalAction({
  args: {},
  handler: async (ctx) => {
    const job = await ctx.runMutation(internal.rulings.claim, {});
    if (!job) return null;
    const result = await rule(
      job.petition,
      {
        charter: CHARTER_TEXT,
        laws: LAW_TEXTS,
        state: job.state,
        limits: { maxPetitionCharacters: LAW.civil.petitions.maxPetitionCharacters, maxMessageCharacters: LAW.civil.steward.maxStewardMessageCharacters },
      },
      { budget: { spentThisMonthMicros: job.spentThisMonthMicros, budgetUsdPerMonth: LAW.civil.steward.stewardBudgetUsdPerMonth } },
      job.correction ?? undefined,
    );
    await ctx.runMutation(internal.rulings.finish, { desk: job.desk, number: job.petition.number, result });
    return null;
  },
});

/**
 * Give back the desk with what the model returned: record the cost, append
 * the ruling if the petition still waits, put the cost on the books, and
 * decide when to run again.
 */
export const finish = internalMutation({
  args: { desk: v.id("stewardClaim"), number: v.number(), result: v.any() },
  handler: async (ctx, args) => {
    let result = args.result as StewardResult<Ruling>;
    const now = Date.now();
    const row = await ctx.db
      .query("petitions")
      .withIndex("by_reality_number", (q) => q.eq("reality", "main").eq("number", args.number))
      .first();
    if (!row) throw new Error(`No petition ${args.number}.`);

    // The money was spent whatever happens next, so it is recorded first.
    const model = (result.ok ? result.spent.model : result.spent?.model) ?? process.env.HOLO_STEWARD_MODEL?.trim() ?? "unknown";
    let spendId: Id<"stewardSpend"> | null = null;
    let outcome: "ruled" | "withdrawn" | "failed" = "failed";
    if (result.ok) {
      outcome = row.status === "filed" && row.ruling === undefined ? "ruled" : "withdrawn";
      spendId = await recordSpend(ctx, { job: "rule", petition: row.number, micros: result.spent.costMicros, worstCase: false, model, requestId: result.spent.requestId }, now);
    } else if (result.spent) {
      spendId = await recordSpend(ctx, { job: "rule", petition: row.number, micros: result.spent.costMicros, worstCase: false, model, requestId: result.spent.requestId, failure: result.code }, now);
    } else if (result.worstCaseMicros !== null) {
      await recordSpend(ctx, { job: "rule", petition: row.number, micros: result.worstCaseMicros, worstCase: true, model, requestId: null, failure: result.code }, now);
    }

    if (result.ok && outcome === "ruled") {
      const r = result.value;
      const payload: RuledPayload = {
        petition: row.event,
        number: row.number,
        decision: r.decision,
        changeKind: r.decision === "accepted" ? r.changeKind : null,
        summary: r.summary,
        reasons: r.reasons,
        costAndRisk: r.costAndRisk,
        charterClauses: r.charterClauses,
        lawFiles: r.lawFiles,
        model: result.spent.model,
        usage: result.spent.usage,
        costMicros: result.spent.costMicros,
        requestId: result.spent.requestId,
      };
      try {
        await appendEvent(ctx, { reality: "main", author: { kind: "system", name: "steward" }, kind: "petition.ruled", payload, visibility: "public", law: "LAWS/civil/steward.md" });
      } catch (e) {
        // The kind's check refused it before anything was written: the ruling failed, and is not posted.
        if (!(e instanceof ConvexError)) throw e;
        const message = (e.data as { message?: string } | undefined)?.message ?? "The server refused the ruling.";
        result = { ok: false, job: "rule", code: "BAD_OUTPUT", message, retryable: false, spent: result.spent, worstCaseMicros: null, durationMs: result.durationMs };
        outcome = "failed";
      }
    }
    if (spendId) await postRulingLine(ctx, spendId, rulingLineWords(row.number, outcome, result.ok ? undefined : result.code));

    // Give back the desk, if it is still ours.
    const desk = await ctx.db.get("stewardClaim", args.desk);
    if (!result.ok && stopsTheQueue(result)) {
      if (desk) await ctx.db.patch("stewardClaim", desk._id, { expiresAt: now, paused: true });
      return null;
    }
    if (desk) await ctx.db.delete("stewardClaim", desk._id);

    const tries = await ctx.db
      .query("rulingTries")
      .withIndex("by_number", (q) => q.eq("number", row.number))
      .unique();
    if (result.ok || row.status !== "filed") {
      if (tries) await ctx.db.delete("rulingTries", tries._id);
      await ctx.scheduler.runAfter(0, internal.rulings.run, {});
      return null;
    }
    const count = (tries?.tries ?? 0) + 1;
    const giveUp = !result.retryable || count >= MAX_RULING_TRIES;
    const delay = RETRY_FIRST_MS * 4 ** (count - 1);
    const correction = result.correction ?? tries?.correction;
    const fields = {
      tries: count, nextTryAt: giveUp ? now : now + delay, lastCode: result.code, lastMessage: result.message.slice(0, 500),
      ...(correction ? { correction } : {}),
      ...(giveUp ? { gaveUpAt: now, cooldown: !result.retryable || correction !== undefined } : {}),
    };
    if (tries) await ctx.db.patch("rulingTries", tries._id, fields);
    else await ctx.db.insert("rulingTries", { number: row.number, ...fields });
    await ctx.scheduler.runAfter(giveUp ? 0 : delay, internal.rulings.run, {});
    return null;
  },
});
