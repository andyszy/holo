/**
 * The log is the world. `appendEvent` is the one write path: the only code
 * that inserts into `events`, and it checks every change against law before it
 * lands, then updates the views in the same transaction. Nothing anywhere
 * patches, replaces or deletes an event; the charter tests scan for it.
 */
import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, type MutationCtx, query } from "./_generated/server";
import { refuse } from "./errors";
import { type Draft, KINDS } from "./kinds";
import { REALITIES, vAuthor, vReality, vVisibility } from "./model";

export interface Appended {
  id: Id<"events">;
  seq: number;
  at: number;
  /** What the event made, if anything (a citizen id, an object id). */
  made: string | null;
}

export async function appendEvent(ctx: MutationCtx, draft: Draft): Promise<Appended> {
  if (!(REALITIES as readonly string[]).includes(draft.reality)) refuse("NO_SUCH_REALITY", "There is no such reality.");
  const rule = KINDS[draft.kind];
  if (!rule) refuse("UNKNOWN_KIND", `The world has no event of kind "${draft.kind}".`);

  const author = draft.author;
  if (author.kind === "citizen") {
    if (!rule.authors.citizens) refuse("NOT_PERMITTED", `A citizen cannot write "${draft.kind}".`);
    if (!(await ctx.db.get("citizens", author.id))) refuse("NO_SUCH_CITIZEN", "Every event needs a real author.");
  } else if (!rule.authors.system.includes(author.name)) {
    refuse("NOT_PERMITTED", `The ${author.name} cannot write "${draft.kind}".`);
  }
  if (rule.visibility && draft.visibility !== rule.visibility) {
    refuse("BAD_VISIBILITY", `"${draft.kind}" is always ${rule.visibility}.`);
  }

  await rule.check(ctx, draft);

  const clock = await ctx.db
    .query("clock")
    .withIndex("by_reality", (q) => q.eq("reality", draft.reality))
    .unique();
  const now = Date.now();
  const seq = (clock?.seq ?? 0) + 1;
  const at = Math.max(now, clock?.lastAt ?? 0);

  const id = await ctx.db.insert("events", {
    reality: draft.reality,
    seq,
    at,
    author,
    kind: draft.kind,
    payload: draft.payload,
    visibility: draft.visibility,
    law: draft.law ?? rule.law,
  });
  if (clock) await ctx.db.patch("clock", clock._id, { seq, lastAt: at });
  else await ctx.db.insert("clock", { reality: draft.reality, seq, lastAt: at, genesisAt: at });

  const event = (await ctx.db.get("events", id)) as Doc<"events">;
  const made = await rule.apply(ctx, event);
  return { id, seq, at, made };
}

/**
 * Append from trusted server code or the CLI (`npx convex run log:append`),
 * which needs deploy access. Clients have no path here.
 */
export const append = internalMutation({
  args: {
    reality: vReality,
    author: vAuthor,
    kind: v.string(),
    payload: v.any(),
    visibility: vVisibility,
    law: v.optional(v.string()),
  },
  returns: v.object({ id: v.id("events"), seq: v.number(), at: v.number(), made: v.union(v.string(), v.null()) }),
  handler: async (ctx, args) => {
    if (args.kind.startsWith("repair.")) refuse("NOT_PERMITTED", "Use the checked repair process.");
    return await appendEvent(ctx, args);
  },
});

/**
 * A page of the public log, newest first. Anyone may read it, signed in or not.
 * Only `public` events appear; content that was taken down shows the reason instead.
 */
export const page = query({
  args: { reality: vReality, paginationOpts: paginationOptsValidator },
  handler: async (ctx, { reality, paginationOpts }) => {
    const numItems = Math.min(Math.max(1, Math.floor(paginationOpts.numItems)), 100);
    const result = await ctx.db
      .query("events")
      .withIndex("by_reality_visibility_seq", (q) => q.eq("reality", reality).eq("visibility", "public"))
      .order("desc")
      .paginate({ ...paginationOpts, numItems });
    const page = await Promise.all(
      result.page.map(async (e) => {
        const down = await ctx.db
          .query("takedowns")
          .withIndex("by_target", (q) => q.eq("target", e._id))
          .first();
        return {
          id: e._id,
          seq: e.seq,
          at: e.at,
          author: e.author,
          kind: e.kind,
          payload: down ? null : e.payload,
          law: e.law,
          takenDown: down ? { by: down.takedown, reason: down.reason } : null,
        };
      }),
    );
    return { ...result, page };
  },
});
