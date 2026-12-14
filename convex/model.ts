/**
 * Shared shapes of the world's record: realities, authors, visibility and the
 * fixed vocabulary the charter sets. Pure values and validators, no functions.
 */
import { v, type Infer } from "convex/values";

/** Realities. Only `main` exists; the field keeps preview realities possible. */
export const REALITIES = ["main"] as const;
export const vReality = v.literal("main");
export type Reality = Infer<typeof vReality>;

/**
 * Visibility, widest first. An event keeps the level it was written with, and
 * nothing derived from it may be shown more widely (the charter: privacy).
 */
export const VISIBILITY = ["public", "citizens", "private"] as const;
export const vVisibility = v.union(v.literal("public"), v.literal("citizens"), v.literal("private"));
export type Visibility = Infer<typeof vVisibility>;

/** Rank of a visibility level: 0 is the widest audience. */
export function visibilityRank(level: Visibility): number {
  return VISIBILITY.indexOf(level);
}

/** True when `next` would show something to more people than `current` does. */
export function widens(current: Visibility, next: Visibility): boolean {
  return visibilityRank(next) < visibilityRank(current);
}

/**
 * Named actors that are not citizens. `registrar` enrolls citizens under the
 * law of citizenship, `sovereign` is the deploy-key holder acting from the CLI,
 * `steward` is the AI steward (build step 9), and `stripe` records what
 * Stripe reports about payments (it names the citizen in the payload).
 */
export const SYSTEM_ACTORS = ["registrar", "sovereign", "steward", "stripe"] as const;
export const vSystemActor = v.union(v.literal("registrar"), v.literal("sovereign"), v.literal("steward"), v.literal("stripe"));
export type SystemActor = Infer<typeof vSystemActor>;

export const vAuthor = v.union(
  v.object({ kind: v.literal("citizen"), id: v.id("citizens") }),
  v.object({ kind: v.literal("system"), name: vSystemActor }),
);
export type Author = Infer<typeof vAuthor>;

/** A point in the world, in meters. +X east, +Y up, -Z north. */
export const vPoint = v.object({ x: v.number(), y: v.number(), z: v.number() });
export type Point = Infer<typeof vPoint>;

/** A checked mesh as stored: GLB and recipe source in file storage, and what the server measured. */
export const vObjectMesh = v.object({
  glb: v.id("_storage"),
  source: v.id("_storage"),
  language: v.union(v.literal("sculta"), v.literal("js")),
  triangles: v.number(),
  bytes: v.number(),
  min: v.array(v.number()),
  max: v.array(v.number()),
  slots: v.array(v.string()),
});
export type ObjectMesh = Infer<typeof vObjectMesh>;

/**
 * Where a petition stands on the docket (LAWS/civil/petitions.md,
 * LAWS/civil/steward.md). A closed set: `filed` waits for the steward,
 * `withdrawn` was taken back by its author, and the steward's ruling (a
 * `petition.ruled` event) makes it `accepted` (waiting for its bill) or
 * `declined`. Acts (build step ten) add `drafting`, `under_test` and `enacted`
 * here, each with its own event kind.
 */
export const vPetitionStatus = v.union(v.literal("filed"), v.literal("withdrawn"), v.literal("accepted"), v.literal("declined"));
export type PetitionStatus = Infer<typeof vPetitionStatus>;

/**
 * The steward's ruling as the docket row keeps it: a copy of the
 * `petition.ruled` event's payload, written only by that event's apply, so the
 * docket reads one row per petition and still rebuilds from the log alone.
 */
export const vRuling = v.object({
  /** The `petition.ruled` event. */
  event: v.id("events"),
  at: v.number(),
  decision: v.union(v.literal("accepted"), v.literal("declined")),
  changeKind: v.union(v.literal("world"), v.literal("natural_law"), v.literal("civil_law"), v.null()),
  summary: v.string(),
  reasons: v.string(),
  costAndRisk: v.string(),
  charterClauses: v.array(v.string()),
  lawFiles: v.array(v.string()),
  model: v.string(),
  costMicros: v.number(),
});
export type RulingRow = Infer<typeof vRuling>;
