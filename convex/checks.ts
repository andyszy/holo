/**
 * Checks paid from the balance (LAWS/civil/money.md, "Checks") and plans that
 * wait when it is short (LAWS/civil/agents.md, "When the balance is short").
 *
 * A check made with a citizen's agent key starts only when their balance could
 * pay for the longest a check may run (`longestCheckMs`). It is charged after
 * it finishes, by how long it ran: a `check.charged` event. When the balance is
 * short the plan is kept in `waitingChecks`, up to the law's number per
 * citizen for the law's hours; balance arriving runs them by themselves,
 * oldest first (convex/buildNode.ts `runWaiting`). The same key asking again
 * for the same plan gets the stored answer, charged once.
 *
 * Checks made with a visitor's key are free, and so is every check while this
 * deployment takes no payments (no balance can be bought).
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, type MutationCtx, query, type QueryCtx } from "./_generated/server";
import { currentCitizen } from "./citizens";
import { WAITING_TRIES } from "./checkWords";
import { checkPrice, longestCheckMs } from "./kinds";
import { LAW } from "./law";
import { appendEvent } from "./log";
import { currentMode } from "./stripe";
import { takenDownBuildNames } from "./takedowns";
import { keyWorks } from "./agents";
import { available, wakeWaiting } from "./tokens";

/** What the longest check may cost, cost plus the surcharge, micro-dollars: the balance a check needs to start. */
export function neededToStart(): number {
  return checkPrice(longestCheckMs()).priceMicros;
}

async function dropRow(ctx: MutationCtx, row: Doc<"waitingChecks">): Promise<void> {
  await ctx.storage.delete(row.plan).catch(() => undefined);
  if (row.result) await ctx.storage.delete(row.result).catch(() => undefined);
  await ctx.db.delete("waitingChecks", row._id);
}

/**
 * Drops the plans a key left waiting, when it is revoked: no agent is left to
 * ask for the result. Returns how many.
 */
export async function dropWaitingFor(ctx: MutationCtx, key: Id<"agentKeys">): Promise<number> {
  const rows = await ctx.db.query("waitingChecks").withIndex("by_key_state", (q) => q.eq("key", key).eq("state", "waiting")).take(100);
  for (const r of rows) await dropRow(ctx, r);
  return rows.length;
}

/** A plan whose key was revoked or ran out is dropped rather than put back in the queue. */
async function keyGone(ctx: MutationCtx, r: Doc<"waitingChecks">): Promise<boolean> {
  return !keyWorks(await ctx.db.get("agentKeys", r.key), r.citizen);
}

/** Drops a citizen's waiting plans that ran out, and answers no one asks for any more. */
async function sweep(ctx: MutationCtx, citizen: Id<"citizens">): Promise<Doc<"waitingChecks">[]> {
  const now = Date.now();
  const rows = await ctx.db
    .query("waitingChecks")
    .withIndex("by_citizen", (q) => q.eq("citizen", citizen))
    .take(100);
  const kept: Doc<"waitingChecks">[] = [];
  for (const r of rows) {
    const gone = (r.state === "waiting" && r.expiresAt <= now) || (r.state === "done" && (r.resultUntil ?? 0) <= now);
    // A run that died without finishing gives its plan back to the queue after the longest a check may run.
    const stuck = r.state === "running" && (r.startedAt ?? 0) + longestCheckMs() * 2 < now;
    if (gone) {
      await dropRow(ctx, r);
    } else if (stuck && (await keyGone(ctx, r))) {
      await dropRow(ctx, r);
    } else if (stuck) {
      await ctx.db.patch("waitingChecks", r._id, { state: "waiting" });
      kept.push({ ...r, state: "waiting" });
    } else {
      kept.push(r);
    }
  }
  return kept;
}

export type Gate =
  | { go: "free" }
  | { go: "run" }
  | { go: "stored"; result: Id<"_storage"> }
  | { go: "running" }
  /** The key stopped working since it was presented (revoked, or past its expiry). */
  | { go: "revoked" }
  | { go: "short"; balanceMicros: number; neededMicros: number; waiting: boolean };

/**
 * Whether a check by this key of this plan may start now. Called by the build
 * entry point before anything runs.
 *
 * HARDEN LATER: (a) the gate reserves nothing. Each key can start one check on
 * a balance that covers only one, so a citizen with several keys can run past
 * the balance; the charge then records the part it could not draw as a
 * shortfall. Reserve the longest check's price here and settle it in the charge.
 */
export const gate = internalMutation({
  args: { citizen: v.id("citizens"), key: v.id("agentKeys"), planHash: v.string() },
  handler: async (ctx, { citizen, key, planHash }): Promise<Gate> => {
    // Checked again here, where work is admitted: a request resolved just before the key was retired starts nothing.
    if (!keyWorks(await ctx.db.get("agentKeys", key), citizen)) return { go: "revoked" };
    const mode = currentMode();
    if (mode === null) return { go: "free" };
    const rows = await sweep(ctx, citizen);
    const same = rows.find((r) => r.key === key && r.planHash === planHash);
    if (same?.state === "done" && same.result) return { go: "stored", result: same.result };
    if (same?.state === "running") return { go: "running" };
    const balanceMicros = await available(ctx, citizen, mode);
    const neededMicros = neededToStart();
    if (balanceMicros >= neededMicros) {
      // Balance is here now: the plan runs at once rather than waiting its turn.
      if (same) await dropRow(ctx, same);
      return { go: "run" };
    }
    return { go: "short", balanceMicros, neededMicros, waiting: same?.state === "waiting" };
  },
});

/**
 * Keeps a plan whose check the balance cannot pay for. The plan's file was
 * stored by the caller; if the same plan already waits, the queue is full, or
 * the key was revoked while the file was stored (a built-in agent's session
 * ending), the file is dropped again. Returns whether the plan now waits.
 */
export const enqueue = internalMutation({
  args: { citizen: v.id("citizens"), key: v.id("agentKeys"), keyName: v.string(), planHash: v.string(), plan: v.id("_storage"), name: v.string() },
  handler: async (ctx, a): Promise<{ waiting: true; id: Id<"waitingChecks"> } | { waiting: false; full: number } | { waiting: false; revoked: true }> => {
    if (!keyWorks(await ctx.db.get("agentKeys", a.key), a.citizen)) {
      await ctx.storage.delete(a.plan);
      return { waiting: false, revoked: true };
    }
    const rows = await sweep(ctx, a.citizen);
    const same = rows.find((r) => r.key === a.key && r.planHash === a.planHash && r.state === "waiting");
    if (same) {
      await ctx.storage.delete(a.plan);
      return { waiting: true, id: same._id };
    }
    const max = LAW.civil.agents.maxWaitingChecksPerCitizen;
    if (rows.filter((r) => r.state !== "done").length >= max) {
      await ctx.storage.delete(a.plan);
      return { waiting: false, full: max };
    }
    const now = Date.now();
    const id = await ctx.db.insert("waitingChecks", {
      citizen: a.citizen,
      key: a.key,
      keyName: a.keyName,
      planHash: a.planHash,
      plan: a.plan,
      name: a.name,
      createdAt: now,
      expiresAt: now + LAW.civil.agents.waitingCheckLifetimeHours * 3_600_000,
      state: "waiting",
    });
    // Balance may have arrived while the plan's file was stored, after anything that would have woken it.
    if ((await available(ctx, a.citizen, currentMode())) >= neededToStart()) await wakeWaiting(ctx, a.citizen);
    return { waiting: true, id };
  },
});

/**
 * Records what a check cost after it ran: a `check.charged` event, priced
 * from how long it ran under the money law in force.
 */
export async function chargeCheck(ctx: MutationCtx, a: { citizen: Id<"citizens">; planHash: string; name: string; ms: number }): Promise<void> {
  const mode = currentMode();
  if (mode === null) return;
  const ms = Math.max(0, Math.round(a.ms));
  const price = checkPrice(ms);
  const drawn = Math.min(price.priceMicros, await available(ctx, a.citizen, mode));
  await appendEvent(ctx, {
    reality: "main",
    author: { kind: "citizen", id: a.citizen },
    kind: "check.charged",
    payload: {
      name: a.name.slice(0, 200) || "A plan",
      planHash: a.planHash,
      ms,
      costMicros: price.costMicros,
      priceMicros: price.priceMicros,
      drawnMicros: drawn,
      shortfallMicros: price.priceMicros - drawn,
      mode,
    },
    visibility: "private",
  });
}

/** Charges a check that ran at once. */
export const charge = internalMutation({
  args: { citizen: v.id("citizens"), planHash: v.string(), name: v.string(), ms: v.number() },
  returns: v.null(),
  handler: async (ctx, a) => {
    await chargeCheck(ctx, a);
    return null;
  },
});

/**
 * Takes the citizen's oldest waiting plan to run, if the balance can pay for
 * the longest a check may run and its key still works. Null when there is
 * nothing to run now. Oldest first: a younger plan never jumps the queue.
 */
export const claimNext = internalMutation({
  args: { citizen: v.id("citizens") },
  handler: async (
    ctx,
    { citizen },
  ): Promise<null | { id: Id<"waitingChecks">; key: Id<"agentKeys">; keyName: string; plan: Id<"_storage">; planHash: string; name: string; attempts: number }> => {
    const mode = currentMode();
    if (mode === null) return null;
    const rows = await sweep(ctx, citizen);
    if (rows.some((r) => r.state === "running")) return null;
    for (const r of rows.filter((x) => x.state === "waiting").sort((a, b) => a.createdAt - b.createdAt)) {
      if (await keyGone(ctx, r)) {
        // A revoked key's plan cannot be answered to anyone: drop it.
        await dropRow(ctx, r);
        continue;
      }
      if ((await available(ctx, citizen, mode)) < neededToStart()) return null;
      const attempts = (r.attempts ?? 0) + 1;
      await ctx.db.patch("waitingChecks", r._id, { state: "running", startedAt: Date.now(), attempts });
      return { id: r._id, key: r.key, keyName: r.keyName, plan: r.plan, planHash: r.planHash, name: r.name, attempts };
    }
    return null;
  },
});

/**
 * A waiting plan's run failed. Before its last try it waits again; after
 * that it keeps `failed` (a stored answer saying it could not be checked)
 * and is not charged, so the plans behind it move on.
 */
export const fail = internalMutation({
  args: { id: v.id("waitingChecks"), failed: v.id("_storage") },
  returns: v.null(),
  handler: async (ctx, { id, failed }) => {
    const row = await ctx.db.get("waitingChecks", id);
    if (!row || row.state !== "running") {
      await ctx.storage.delete(failed);
      return null;
    }
    if ((row.attempts ?? 0) < WAITING_TRIES) {
      await ctx.storage.delete(failed);
      if (await keyGone(ctx, row)) await dropRow(ctx, row);
      else await ctx.db.patch("waitingChecks", id, { state: "waiting" });
      return null;
    }
    const until = Date.now() + LAW.natural.building.draftLifetimeMinutes * 60_000;
    await ctx.storage.delete(row.plan).catch(() => undefined);
    await ctx.db.patch("waitingChecks", id, { state: "done", ranAt: Date.now(), result: failed, resultUntil: until, expiresAt: until });
    return null;
  },
});

/** A waiting plan whose stored file is gone can never run: it is dropped at once, uncharged. */
export const drop = internalMutation({
  args: { id: v.id("waitingChecks") },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    const row = await ctx.db.get("waitingChecks", id);
    if (row) await dropRow(ctx, row);
    return null;
  },
});

/** At most this many rows are dropped in one step of the daily sweep. */
const SWEEP_BATCH = 100;

/**
 * The daily sweep (convex/crons.ts): drops every citizen's waiting plans and
 * stored answers that ran out, with their files, so they do not wait for
 * their citizen to come back. In bounded steps; a full step schedules the next.
 */
export const sweepExpired = internalMutation({
  args: {},
  returns: v.number(),
  handler: async (ctx) => {
    const now = Date.now();
    const rows = await ctx.db
      .query("waitingChecks")
      .withIndex("by_expires", (q) => q.lte("expiresAt", now))
      .take(SWEEP_BATCH);
    let dropped = 0;
    for (const r of rows) {
      // A done row's answer lasts until resultUntil; a running row is the stuck-run sweep's.
      const gone = r.state === "waiting" || (r.state === "done" && (r.resultUntil ?? 0) <= now);
      if (!gone) continue;
      await dropRow(ctx, r);
      dropped += 1;
    }
    if (rows.length === SWEEP_BATCH && dropped > 0) await ctx.scheduler.runAfter(0, internal.checks.sweepExpired, {});
    return dropped;
  },
});

/** A waiting plan's check finished: charge it and keep its answer for when the agent asks again. */
export const finish = internalMutation({
  args: { id: v.id("waitingChecks"), ms: v.number(), result: v.id("_storage"), resultUntil: v.number() },
  returns: v.null(),
  handler: async (ctx, { id, ms, result, resultUntil }) => {
    const row = await ctx.db.get("waitingChecks", id);
    if (!row || row.state !== "running") {
      await ctx.storage.delete(result);
      return null;
    }
    await chargeCheck(ctx, { citizen: row.citizen, planHash: row.planHash, name: row.name, ms });
    await ctx.storage.delete(row.plan).catch(() => undefined);
    // The row lasts as long as its answer, so the daily sweep finds it by `expiresAt`.
    await ctx.db.patch("waitingChecks", id, { state: "done", ranAt: Date.now(), result, resultUntil, expiresAt: resultUntil });
    return null;
  },
});

const vWaiting = v.object({
  id: v.id("waitingChecks"),
  name: v.string(),
  keyName: v.string(),
  createdAt: v.number(),
  expiresAt: v.number(),
  state: v.union(v.literal("waiting"), v.literal("running"), v.literal("done")),
  ranAt: v.union(v.number(), v.null()),
});

/**
 * The signed-in citizen's own waiting plans, and what would let them run:
 * the balance a check needs to start, and what theirs holds. Null for
 * visitors. Nobody else's are ever read here.
 */
export const mine = query({
  args: {},
  returns: v.union(v.null(), v.object({ plans: v.array(vWaiting), neededMicros: v.number(), balanceMicros: v.number(), open: v.boolean() })),
  handler: async (ctx: QueryCtx) => {
    const me = await currentCitizen(ctx);
    if (me === null) return null;
    const mode = currentMode();
    if (mode === null) return { plans: [], neededMicros: 0, balanceMicros: 0, open: false };
    const now = Date.now();
    const rows = await ctx.db
      .query("waitingChecks")
      .withIndex("by_citizen", (q) => q.eq("citizen", me._id))
      .order("desc")
      .take(50);
    const hidden = await takenDownBuildNames(ctx, me._id);
    const plans = rows
      .filter((r) => (r.state === "waiting" && r.expiresAt > now) || r.state === "running" || (r.state === "done" && (r.resultUntil ?? 0) > now))
      .map((r) => ({ id: r._id, name: hidden.has(r.name.replace(/ and \d+ more$/, "")) ? "A plan" : r.name, keyName: r.keyName, createdAt: r.createdAt, expiresAt: r.expiresAt, state: r.state, ranAt: r.ranAt ?? null }));
    return { plans, neededMicros: neededToStart(), balanceMicros: await available(ctx, me._id, mode), open: true };
  },
});
