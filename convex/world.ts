import { v } from "convex/values";

import { query } from "./_generated/server";
import { currentCitizen } from "./citizens";
import { vAuthor, vPoint, vReality, vVisibility } from "./model";

const vObject = v.object({
  id: v.id("objects"),
  kind: v.string(),
  data: v.any(),
  position: vPoint,
  owner: vAuthor,
  visibility: vVisibility,
  createdBy: v.id("events"),
  updatedBy: v.id("events"),
});

/**
 * The things in a reality that the caller may see: public ones for everyone,
 * `citizens` ones for citizens, private ones for their owner. Taken-down
 * objects are left out; their record stays in the log.
 */
export const objects = query({
  args: { reality: vReality },
  returns: v.array(vObject),
  handler: async (ctx, { reality }) => {
    const me = await currentCitizen(ctx);
    const rows = await ctx.db
      .query("objects")
      .withIndex("by_reality", (q) => q.eq("reality", reality))
      .collect();
    return rows
      .filter(
        (o) =>
          !o.hiddenBy &&
          (o.visibility === "public" ||
            (o.visibility === "citizens" && me !== null) ||
            (o.visibility === "private" && me !== null && o.owner.kind === "citizen" && o.owner.id === me._id)),
      )
      .map((o) => ({
        id: o._id,
        kind: o.kind,
        data: o.data,
        position: o.position,
        owner: o.owner,
        visibility: o.visibility,
        createdBy: o.createdBy,
        updatedBy: o.updatedBy,
      }));
  },
});
