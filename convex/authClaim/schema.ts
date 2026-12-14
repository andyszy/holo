import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export default defineSchema({
  // One row per minted code, by its keyed hash. The raw code is never stored.
  codes: defineTable({
    hash: v.string(),
    state: v.union(v.literal("open"), v.literal("used"), v.literal("revoked")),
    mintedAt: v.number(),
    /**
     * The app user (citizen) id a recovery code signs in as. Absent on the
     * founder's claim codes, which found or sign in the sovereign.
     */
    forUser: v.optional(v.string()),
    usedAt: v.optional(v.number()),
    /** The app user (citizen) id the code signed in. */
    userId: v.optional(v.string()),
  })
    .index("by_hash", ["hash"])
    .index("by_state", ["state"]),
});
