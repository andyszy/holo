/**
 * The builders for every public function that changes anything. Each refuses
 * visitors before the handler runs, so a visitor can write nothing. The
 * charter tests check that no other public mutation or action exists outside
 * the auth files and the clock.
 */
import { getAuthUserId } from "@convex-dev/auth/server";
import type { ObjectType, PropertyValidators, Validator } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { type ActionCtx, action, type MutationCtx, mutation } from "./_generated/server";
import { currentCitizen } from "./citizens";
import { refuse } from "./errors";

export function citizenMutation<Args extends PropertyValidators, Result>(def: {
  args: Args;
  /** What it returns, checked by Convex like any function's `returns`. */
  returns?: Validator<Result, "required", string>;
  handler: (ctx: MutationCtx & { citizen: Doc<"citizens"> }, args: ObjectType<Args>) => Promise<Result>;
}) {
  const config = {
    args: def.args,
    handler: async (ctx: MutationCtx, args: ObjectType<Args>): Promise<Result> => {
      const citizen = await currentCitizen(ctx);
      if (citizen === null) refuse("NOT_A_CITIZEN", "Visitors can look but not change anything. Sign in first.");
      return await def.handler({ ...ctx, citizen }, args);
    },
  };
  // Convex checks the result against `returns` at run time; the handler's own type already matches it.
  return mutation(def.returns ? ({ ...config, returns: def.returns } as typeof config) : config);
}

/**
 * A public action only a signed-in citizen may call. The citizen comes from
 * the session, never from the arguments.
 */
export function citizenAction<Args extends PropertyValidators, Result>(def: {
  args: Args;
  handler: (ctx: ActionCtx & { citizen: Doc<"citizens"> }, args: ObjectType<Args>) => Promise<Result>;
}) {
  return action({
    args: def.args,
    handler: async (ctx: ActionCtx, args: ObjectType<Args>): Promise<Result> => {
      // getAuthUserId needs only ctx.auth and ctx.runQuery; its declared context type lags this Convex version's ActionCtx.
      const id = await getAuthUserId<"citizens">(ctx as unknown as Parameters<typeof getAuthUserId>[0]);
      const citizen = id === null ? null : await ctx.runQuery(internal.citizens.byId, { id });
      if (citizen === null) refuse("NOT_A_CITIZEN", "Visitors can look but not change anything. Sign in first.");
      return await def.handler({ ...ctx, citizen }, args);
    },
  });
}
