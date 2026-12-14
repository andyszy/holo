import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export default defineSchema({
  // One row per minted code, by its keyed hash. The raw code is never stored.
  codes: defineTable({
    hash: v.string(),
    state: v.union(v.literal("open"), v.literal("used"), v.literal("revoked")),
    mintedAt: v.number(),
    usedAt: v.optional(v.number()),
    /** The app user (citizen) id the code signed in. */
    userId: v.optional(v.string()),
  })
    .index("by_hash", ["hash"])
    .index("by_state", ["state"]),
});
