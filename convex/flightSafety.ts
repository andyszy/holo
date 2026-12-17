import type { Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { refuse } from "./errors";

/** Reading the aircraft's indexed range in the boarding transaction serializes competing claims. */
export async function requireVacantAircraft(db: MutationCtx["db"], id: Id<"objects">, cutoff: number) {
  const occupant = await db.query("presence").withIndex("by_aircraft", q => q.eq("aircraft", id))
    .filter(q => q.gt(q.field("at"), cutoff)).first();
  if (occupant) refuse("BAD_POSITION", "This quadcopter already has a pilot.");
}
