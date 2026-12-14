/**
 * For charter tests about other things: give a plan the agent's word
 * (LAWS/civil/agents.md) and record a passing check of it, as an agent that
 * checked first would have. tests/charter/agents.test.ts tests the real thing.
 */
import type { Id } from "../../convex/_generated/dataModel";
import { planHash } from "../../src/server/planHash";
import type { World } from "../setup";

export const LISTED = { model: "claude-opus-5" };

export function vouched<P extends object>(plan: P): P & { agent: { model: string } } {
  return { agent: LISTED, ...plan } as P & { agent: { model: string } };
}

export async function markChecked(t: World, plan: unknown, who: { citizen?: Id<"citizens">; key?: Id<"agentKeys">; visitorKey?: Id<"visitorKeys"> }): Promise<void> {
  const now = Date.now();
  await t.run(async (ctx) => {
    await ctx.db.insert("drafts", { ...who, createdAt: now, expiresAt: now + 3_600_000, objects: [], removals: [], files: [], planHash: planHash(plan) });
  });
}
