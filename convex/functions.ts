/**
 * The builder for every public mutation that changes anything. It refuses
 * visitors before the handler runs, so a visitor can write nothing. The
 * charter tests check that no other public mutation exists outside the auth
 * files.
 */
import type { ObjectType, PropertyValidators } from "convex/values";

import type { Doc } from "./_generated/dataModel";
import { type MutationCtx, mutation } from "./_generated/server";
import { currentCitizen } from "./citizens";
import { refuse } from "./errors";

export function citizenMutation<Args extends PropertyValidators, Result>(def: {
  args: Args;
  handler: (ctx: MutationCtx & { citizen: Doc<"citizens"> }, args: ObjectType<Args>) => Promise<Result>;
}) {
  return mutation({
    args: def.args,
    handler: async (ctx: MutationCtx, args: ObjectType<Args>): Promise<Result> => {
      const citizen = await currentCitizen(ctx);
      if (citizen === null) refuse("NOT_A_CITIZEN", "Visitors can look but not change anything. Sign in first.");
      return await def.handler({ ...ctx, citizen }, args);
    },
  });
}
