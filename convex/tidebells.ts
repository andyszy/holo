import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { LAW_FILES, LAW_TEXTS } from "./law";

export async function tidebellLaw(ctx: QueryCtx) {
  const files: Record<string, Record<string, unknown>> = LAW_FILES;
  const law = files["natural/presence.md"];
  if (law?.tidebell_range_meters !== 8 || law.tidebell_interval_seconds !== 8 ||
      !LAW_TEXTS["natural/presence.md"]?.includes("Tidebell: ") ||
      !LAW_TEXTS["natural/movement.md"]?.includes("may play a Tidebell")) return null;
  const act = await ctx.db.query("acts")
    .withIndex("by_reality_petition", q => q.eq("reality", "main").eq("petition", 22)).unique();
  const event = act && await ctx.db.get("events", act.event);
  if (!event || event.kind !== "act.enacted" || event.reality !== "main" ||
      event.author.kind !== "system" || event.author.name !== "sovereign" || event.payload.number !== 22) return null;
  return { range: law.tidebell_range_meters, interval: law.tidebell_interval_seconds };
}

export function isTidebell(o: Doc<"objects">) {
  return o.reality === "main" && o.owner.kind === "citizen" && o.visibility === "public" &&
    !o.hiddenBy && !o.removedBy && !o.handle && !!o.name?.startsWith("Tidebell: ") &&
    o.name.slice("Tidebell: ".length).trim().length > 0;
}

export function phraseAt(ctx: QueryCtx, object: Id<"objects">) {
  return ctx.db.query("tidebells").withIndex("by_object", q => q.eq("object", object)).unique();
}

export async function clearBell(ctx: MutationCtx, object: Id<"objects">) {
  const phrase = await phraseAt(ctx, object);
  if (phrase) await ctx.db.delete("tidebells", phrase._id);
}
