/**
 * For charter tests about other things: record a passing check of a plan, as
 * an agent that checked first would have. tests/charter/agents.test.ts tests
 * the real thing. Naming a model is optional, so `vouched` adds nothing now; it
 * stays so the tests that call it read the same.
 */
import type { Id } from "../../convex/_generated/dataModel";
import { planHash } from "../../src/server/planHash";
import type { World } from "../setup";

export function vouched<P extends object>(plan: P): P {
  return plan;
}

export async function markChecked(t: World, plan: unknown, who: { citizen?: Id<"citizens">; key?: Id<"agentKeys">; visitorKey?: Id<"visitorKeys"> }): Promise<void> {
  const now = Date.now();
  await t.run(async (ctx) => {
    await ctx.db.insert("drafts", { ...who, createdAt: now, expiresAt: now + 3_600_000, objects: [], removals: [], files: [], planHash: planHash(plan) });
  });
}
