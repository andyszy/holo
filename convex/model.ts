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
 * `steward` is the AI steward (build step 9), `stripe` records what
 * Stripe reports about payments (it names the citizen in the payload), and
 * `github` records what GitHub's signed webhooks report about bills (build
 * step 10): a pull request opened, sent to review, closed or merged.
 */
export const SYSTEM_ACTORS = ["registrar", "sovereign", "steward", "stripe", "github"] as const;
export const vSystemActor = v.union(v.literal("registrar"), v.literal("sovereign"), v.literal("steward"), v.literal("stripe"), v.literal("github"));
export type SystemActor = Infer<typeof vSystemActor>;

export const vAuthor = v.union(
  v.object({ kind: v.literal("citizen"), id: v.id("citizens") }),
  v.object({ kind: v.literal("system"), name: vSystemActor }),
);
export type Author = Infer<typeof vAuthor>;

/** A point in the world, in meters. +X east, +Y up, -Z north. */
export const vPoint = v.object({ x: v.number(), y: v.number(), z: v.number() });
export const vMotion = v.object({
  radius: v.number(), period: v.number(), phase: v.number(), yaw: v.number(),
  inner: v.number(), outer: v.number(), blocked: v.boolean(),
});
export const vRepairState = v.union(v.literal("pending"), v.literal("hearing"), v.literal("approved"),
  v.literal("denied"), v.literal("applied"), v.literal("appeal"), v.literal("reversed"));

export const vMeshFeature = v.object({
  kind: v.string(),
  faces: v.array(v.object({
    face: v.number(), edge: v.optional(v.number()),
    a: v.array(v.number()), b: v.array(v.number()), c: v.array(v.number()),
  })),
});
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
 * LAWS/civil/steward.md, LAWS/civil/bills.md). A closed set: `filed` waits for
 * the steward, `withdrawn` was taken back by its author, and the steward's
 * ruling (a `petition.ruled` event) makes it `accepted` (waiting for its bill)
 * or `declined`. A bill then moves it, each step by its own event: `drafting`
 * (a draft pull request, `bill.opened` or `bill.drafting`), `under_test`
 * (`bill.ready`, or a review that passed), `merged` (`bill.merged`) and
 * `enacted` (`act.enacted`). A refused review or a bill closed unmerged sends
 * it back to `accepted`. Rows written before bills existed are still valid.
 */
export const PETITION_STATUSES = ["filed", "withdrawn", "accepted", "declined", "drafting", "under_test", "merged", "enacted"] as const;
export const vPetitionStatus = v.union(
  v.literal("filed"),
  v.literal("withdrawn"),
  v.literal("accepted"),
  v.literal("declined"),
  v.literal("drafting"),
  v.literal("under_test"),
  v.literal("merged"),
  v.literal("enacted"),
);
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

/**
 * Where one bill stands (LAWS/civil/bills.md): a draft, sent to review,
 * refused or passed by the steward's review, closed unmerged, merged, or
 * proclaimed as an act.
 */
export const vBillState = v.union(
  v.literal("drafting"),
  v.literal("under_test"),
  v.literal("refused"),
  v.literal("passed"),
  v.literal("closed"),
  v.literal("merged"),
  v.literal("enacted"),
);
export type BillState = Infer<typeof vBillState>;

/** One step on a bill's trail, each from its own event. */
export const vBillStep = v.union(
  v.literal("opened"),
  v.literal("ready"),
  v.literal("drafting"),
  v.literal("reviewed"),
  v.literal("closed"),
  v.literal("merged"),
  v.literal("enacted"),
  v.literal("stalled"),
);
export type BillStep = Infer<typeof vBillStep>;
