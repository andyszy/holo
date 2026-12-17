/**
 * Operator-only, daily aggregates of observed server results. These are not
 * agent replies or petition offers: Holo cannot see what an outside agent told
 * its person. No request text, keys, ids, positions or exact cell counts land here.
 */
import { v } from "convex/values";

import { internalMutation, internalQuery, type MutationCtx } from "./_generated/server";
import type { RunResult } from "./buildNode";

const SIGNALS = [
  "passed",
  "cave_over_160",
  "cave_shape",
  "cave_size_limit",
  "cave_placement",
  "other_limit",
  "other_refusal",
  "balance_held",
  "other_held",
  "steward_draft_returned",
  "steward_answer_only",
  "steward_answer_failed",
  "agent_petition_filed",
  "agent_petition_rejected",
] as const;
type Signal = (typeof SIGNALS)[number];
type Stage = "check" | "commit" | "steward" | "petition";
const KEEP_DAYS = 90;
const DAY_MS = 86_400_000;

/** Classify the result the server actually returned, never an inferred agent decision. */
export function observedBuildSignal(result: RunResult): Signal {
  if (result.ok) return "passed";
  if (result.held) return result.held.code === "NEEDS_BALANCE" ? "balance_held" : "other_held";
  if (result.refusals.some((r) => r.code === "TOO_MANY_CAVE_CELLS")) return "cave_over_160";
  if (result.refusals.some((r) => r.code === "BAD_CAVE" && r.message === "The cave exceeds the size limit.")) return "cave_size_limit";
  if (result.refusals.some((r) => r.code === "BAD_CAVE" && r.hook === "cave.carve" && r.law)) return "cave_placement";
  if (result.refusals.some((r) => r.code === "BAD_CAVE" && r.hook === "cave.carve")) return "cave_shape";
  if (result.refusals.some((r) => [
    "TOO_MANY_CALLS", "PLAN_TOO_BIG", "RECIPE_TOO_LONG", "TOO_MANY_MATERIALS",
    "TOO_MANY_INSTANCES", "TOO_MANY_TRIANGLES", "MESH_TOO_BIG", "TOO_BIG",
    "TOO_LOW", "TOO_HIGH", "OUT_OF_BOUNDS", "PLAQUE_TOO_LONG",
  ].includes(r.code))) return "other_limit";
  return "other_refusal";
}

export async function recordSignal(ctx: MutationCtx, stage: Stage, signal: Signal): Promise<void> {
  const day = Math.floor(Date.now() / DAY_MS);
  const row = await ctx.db.query("agentDiagnostics")
    .withIndex("by_day_stage_signal", (q) => q.eq("day", day).eq("stage", stage).eq("signal", signal))
    .unique();
  if (row) await ctx.db.patch("agentDiagnostics", row._id, { count: row.count + 1 });
  else await ctx.db.insert("agentDiagnostics", { day, stage, signal, count: 1 });
}

export const record = internalMutation({
  args: { stage: v.union(v.literal("check"), v.literal("commit"), v.literal("petition")), signal: v.string() },
  handler: async (ctx, { stage, signal }) => {
    if (!(SIGNALS as readonly string[]).includes(signal)) throw new Error("Unknown agent diagnostic signal");
    await recordSignal(ctx, stage, signal as Signal);
  },
});

/** Read with deployment access, e.g. `npx convex run agentDiagnostics:recent '{"days":30}'`. */
export const recent = internalQuery({
  args: { days: v.number() },
  handler: async (ctx, { days }) => {
    if (!Number.isSafeInteger(days) || days < 1 || days > KEEP_DAYS) throw new Error("Read 1 to 90 days of agent diagnostics");
    const first = Math.floor(Date.now() / DAY_MS) - days + 1;
    return await ctx.db.query("agentDiagnostics").withIndex("by_day", (q) => q.gte("day", first)).take(days * SIGNALS.length * 3);
  },
});

export const sweep = internalMutation({
  args: {},
  handler: async (ctx) => {
    const oldest = Math.floor(Date.now() / DAY_MS) - KEEP_DAYS + 1;
    for (const row of await ctx.db.query("agentDiagnostics").withIndex("by_day", (q) => q.lt("day", oldest)).take(200)) {
      await ctx.db.delete("agentDiagnostics", row._id);
    }
  },
});
