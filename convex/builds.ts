/**
 * The database half of building: the world context a plan is checked against,
 * drafts (checked plans kept briefly for their maker to look at), and `land`,
 * which re-checks a plan against the law and appends its ONE event. The
 * evaluation half (recipes in sandboxes) is convex/buildNode.ts; both are
 * reached only through `buildNode.run`, the one entry point for a plan.
 */
import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import { internalMutation, internalQuery, type MutationCtx, type QueryCtx, query } from "./_generated/server";
import { keyWorks } from "./agents";
import { currentCitizen } from "./citizens";
import { type BuildPayload, type BuiltObject, keptSandPayload } from "./kinds";
import { LAW } from "./law";
import { visitorAvatarsInForce } from "./visitors";
import { record, usedSince } from "./limits";
import { appendEvent } from "./log";
import type { ObjectMesh } from "./model";
import type { MaterialGraph } from "../src/hooks/materials";
import type { HookCall, Refusal, Vec3 } from "../src/hooks/plan";
import { meshRequest, type MeshFeature } from "../src/hooks/gameplay";
import { type ExistingObject, type MeasuredMesh, type ResolvedObject, checkPlacements } from "../src/hooks/placement";
import { motionEnabled, needsSurvey as needsOceanSurvey, type Motion } from "../src/hooks/motion";
import { groundHeight } from "../src/hooks/terrain";
import { type Cave, type CaveContext } from "../src/hooks/caves";
import { bounds, obstacle } from "./beach";
import { changesGeometry } from "../src/server/meshChanges";
import { needsSurvey, portalKind, portalsEnabled } from "../src/hooks/portals";
import { applyRepair } from "./repairs";
import { eligibleTarget, repairAct } from "./repairKinds";

function measuredOf(mesh: ObjectMesh): MeasuredMesh {
  return { triangles: mesh.triangles, bytes: mesh.bytes, min: mesh.min as Vec3, max: mesh.max as Vec3, slots: mesh.slots };
}

function existingOf(o: Doc<"objects">, me: Id<"citizens">): ExistingObject | null {
  if (!o.mesh || o.hiddenBy || o.removedBy) return null;
  return {
    id: o._id,
    ...(o.motion ? { motion: o.motion } : {}),
    mine: o.owner.kind === "citizen" && o.owner.id === me,
    ...(o.handle ? { handle: o.handle } : {}),
    name: o.name ?? "",
    position: [o.position.x, o.position.y, o.position.z],
    rotation: (o.rotation ?? [0, 0, 0]) as Vec3,
    scale: o.scale ?? 1,
    ...(o.instances ? { instances: o.instances } : {}),
    mesh: measuredOf(o.mesh),
    materials: (o.materials ?? {}) as Record<string, MaterialGraph>,
    ...(o.plaque ? { plaque: o.plaque } : {}),
  };
}

export async function caveSurvey(ctx: QueryCtx, citizen?: Id<"citizens">, digging = false, sailing = false): Promise<CaveContext> {
  // Taken-down work can come back. Reserve its ground without exposing it to clients.
  const rows = await ctx.db.query("objects").withIndex("by_carved", q =>
    q.eq("reality", "main").eq("carved", true).eq("removedBy", undefined)).collect();
  const survey: CaveContext = {
    pads: portalsEnabled ? (await ctx.db.query("objects").withIndex("by_feature", q =>
      q.eq("reality", "main").eq("removedBy", undefined).gte("feature.kind", "portal_").lt("feature.kind", "portal`")).collect())
      .map(o => ({ id: o._id, position: o.position, kind: o.feature!.kind, mine: o.owner.kind === "citizen" && o.owner.id === citizen })) : [],
    caves: rows.map(o => ({ id: o._id, mine: !o.hiddenBy && o.owner.kind === "citizen" && o.owner.id === citizen, cave: o.data as Cave })),
    standing: [], present: [], incomplete: false,
    body: LAW.natural.movement.bodyHeightMeters, beach: LAW.civil.sand.beachHighestMeters,
  };
  if (!digging && !sailing) return survey;
  const now = Date.now();
  if (digging) {
    const cutoff = now - LAW.natural.presence.presenceTimeoutSeconds * 1000;
    const people = await ctx.db.query("presence").withIndex("by_reality_at", q => q.eq("reality", "main").gt("at", cutoff)).collect();
    const visitors = await visitorAvatarsInForce(ctx)
      ? await ctx.db.query("visitorPresence").withIndex("by_at", q => q.gt("at", cutoff)).collect()
      : [];
    survey.present = [...people, ...visitors].map(({ position: { x, z } }) => ({ x, z }));
  }
  const page = await ctx.db.query("objects").withIndex("by_carved", q =>
    q.eq("reality", "main").eq("carved", undefined).eq("removedBy", undefined))
    .paginate({ cursor: null, numItems: 1024, maximumBytesRead: 6 * 1024 * 1024 });
  survey.incomplete = !page.isDone;
  for (const o of page.page) {
    survey.standing.push({ ...obstacle(o), id: o._id, ...(o.motion ? { motion: o.motion } : {}) });
  }
  for (const o of await ctx.db.query("sandBuilds").withIndex("by_reality", q => q.eq("reality", "main")).collect()) {
    if (o.expiresAt > now) survey.standing.push(bounds(o));
  }
  return survey;
}

async function worldContext(ctx: QueryCtx, citizen: Id<"citizens">, key: Id<"agentKeys"> | undefined, objectIds: string[], digging = false, sailing = false, repair = false) {
  const me = await ctx.db.get("citizens", citizen);
  const survey = repair && key && objectIds.length === 1 && await repairAct(ctx);
  const existing: [string, ExistingObject][] = [];
  const revisions: { id: string; version: Id<"events">; glb: Id<"_storage">; feature?: string }[] = [];
  for (const raw of objectIds) {
    const id = ctx.db.normalizeId("objects", raw);
    const o = id ? await ctx.db.get("objects", id) : null;
    const e = o ? existingOf(o, citizen) : null;
    if (survey && e && eligibleTarget(o, citizen)) e.repairSurvey = true;
    if (e) existing.push([raw, e]);
    if ((e?.mine || e?.repairSurvey) && o?.mesh) revisions.push({ id: raw, version: o.updatedBy, glb: o.mesh.glb, ...(o.feature ? { feature: o.feature.kind } : {}) });
  }
  const handlesTaken: string[] = [];
  for (const p of LAW.civil.protected) {
    if (await ctx.db.query("objects").withIndex("by_handle", (q) => q.eq("handle", p.id)).first()) handlesTaken.push(p.id);
  }
  const siteRow = key
    ? await ctx.db.query("sites").withIndex("by_key", (q) => q.eq("key", key)).first()
    : await ctx.db.query("sites").withIndex("by_citizen", (q) => q.eq("citizen", citizen)).first();
  const site =
    siteRow && siteRow.expiresAt > Date.now()
      ? { id: siteRow._id, x: siteRow.x, z: siteRow.z, radius: siteRow.radius, title: siteRow.title, ...(siteRow.protected ? { protectedId: siteRow.protected } : {}) }
      : null;
  return { authorName: me?.name ?? "", existing, revisions, handlesTaken, site, caveContext: await caveSurvey(ctx, citizen, digging, sailing) };
}

/** What the plan will be checked against. Read by the evaluating action. */
export const context = internalQuery({
  args: { citizen: v.id("citizens"), key: v.optional(v.id("agentKeys")), objectIds: v.array(v.string()), digging: v.optional(v.boolean()), sailing: v.optional(v.boolean()), repair: v.optional(v.boolean()) },
  handler: async (ctx, { citizen, key, objectIds, digging, sailing, repair }) => await worldContext(ctx, citizen, key, objectIds, digging, sailing, repair),
});

/** Only for advisory walks. Read one bounded page, never the whole world. */
export const nearbyFloors = internalQuery({
  args: {
    boxes: v.array(v.object({ min: v.array(v.number()), max: v.array(v.number()) })),
    exclude: v.array(v.string()),
  },
  handler: async (ctx, { boxes, exclude }) => {
    const rows = await ctx.db.query("objects").withIndex("by_feature", q =>
      q.eq("reality", "main").eq("removedBy", undefined).gte("feature.kind", "portal_").lte("feature.kind", "walkable"))
      .order("desc").paginate({ cursor: null, numItems: 256, maximumBytesRead: 4 * 1024 * 1024 });
    const floors = [];
    let remaining = 3072;
    for (const o of rows.page) {
      if (!o.feature || (o.feature.kind !== "walkable" && !portalKind(o.feature.kind)) ||
          o.visibility !== "public" || o.hiddenBy || o.motion || exclude.includes(o._id)) continue;
      const { min, max } = bounds(o);
      if (!boxes.some(b => [0, 1, 2].every(i => b.max[i]! + 1 >= min[i]! && b.min[i]! - 1 <= max[i]!))) continue;
      const { faces } = o.feature as MeshFeature;
      remaining -= faces.length;
      if (remaining < 0) break;
      floors.push({ id: o._id, name: o.name ?? o._id, walkable: faces });
    }
    return { floors, limited: !rows.isDone || remaining < 0 };
  },
});

/** A resolved object with its files, as the action hands it to `land` or `saveDraft`. */
const vResolved = v.any();

/** A commit's claim on a draft's meshes: the draft, and the stored files (GLB and source) it takes from it. */
export const vReuse = v.object({ draft: v.id("drafts"), files: v.array(v.id("_storage")) });

function placementInput(
  calls: HookCall[],
  resolvedMeshes: Record<string, MeasuredMesh>,
  materials: Record<string, MaterialGraph>,
  context: Awaited<ReturnType<typeof worldContext>>,
  requireSite: boolean,
) {
  return {
    calls,
    meshes: new Map(Object.entries(resolvedMeshes)),
    materials: new Map(Object.entries(materials)),
    authorName: context.authorName,
    site: context.site,
    caveContext: context.caveContext,
    requireSite,
    protectedThings: LAW.civil.protected,
    existing: new Map(context.existing),
    handlesTaken: new Set(context.handlesTaken),
    worldRadius: LAW.natural.movement.worldRadiusMeters,
    law: LAW.natural.building,
    groundAt: groundHeight,
  };
}

/**
 * Commit a checked plan: check it again against the world as it is now (rights,
 * site, protected things, limits), then append ONE `build.committed` event and
 * end the site. All or nothing: a refusal writes nothing. The meshes were
 * evaluated from source by the server itself (buildNode.run), never taken from a client.
 */
export const land = internalMutation({
  args: {
    repair: v.optional(v.boolean()),
    citizen: v.id("citizens"),
    key: v.optional(v.id("agentKeys")),
    keyName: v.optional(v.string()),
    calls: v.any(),
    planHash: v.optional(v.string()),
    meshes: v.any(),
    materials: v.any(),
    agent: v.optional(v.object({ model: v.string(), harness: v.optional(v.string()) })),
    /** The meshes came from this draft's check (its files), not from running the recipes again. */
    reuse: v.optional(vReuse),
  },
  handler: async (ctx, args): Promise<{ ok: true; event: Id<"events">; seq: number; objects: string[] } | { ok: false; refusals: Refusal[]; stale?: true }> => {
    const calls = args.calls as HookCall[];
    const meshes = args.meshes as Record<string, ObjectMesh>;
    const law = LAW.natural.building;
    // The draft may have expired, been committed by another request, or lost its files since the action read it.
    if (args.reuse && !(await draftHolds(ctx, args.reuse))) return { ok: false, refusals: [], stale: true };
    // The key may have been revoked (or the citizen gone) since the plan was checked: look again, here.
    if (args.key) {
      if (!keyWorks(await ctx.db.get("agentKeys", args.key), args.citizen)) {
        return { ok: false, refusals: [{ call: null, hook: null, code: "BAD_KEY", message: "That key has been revoked or is unknown, so it can build nothing.", law: "LAWS/natural/building.md" }] };
      }
    }
    const objectIds = calls.flatMap((c) => (c.hook === "object.revise" || c.hook === "object.remove" ? [c.object] : []));
    const context = await worldContext(ctx, args.citizen, args.key, objectIds, calls.some(needsSurvey), needsOceanSurvey(calls), args.repair);
    const measured = Object.fromEntries(Object.entries(meshes).map(([id, m]) => [id, measuredOf(m)]));
    const result = checkPlacements(placementInput(calls, measured, args.materials as Record<string, MaterialGraph>, context, true));
    if (result.refusals.length) return { ok: false, refusals: result.refusals };
    const requests = result.objects.map(o => meshRequest(calls[o.call]!));
    const checked = (requests.some(Boolean) || result.objects.some(o => o.motion)) && args.reuse ? await ctx.db.get("drafts", args.reuse.draft) : null;
    const previews = checked?.objects as (DraftObjectView & { glb: Id<"_storage"> })[] | undefined;
    const features = new Map<number, MeshFeature>();
    for (const [i, o] of result.objects.entries()) {
      const call = calls[o.call]!;
      const request = requests[i], preview = previews?.[i];
      if (o.motion && request?.kind.startsWith("portal_")) {
        return { ok: false, refusals: [{ call: o.call, hook: call.hook, code: "BAD_PORTAL", message: "Portal decks must be stationary." }] };
      }
      const prior = context.revisions.find(r => r.id === o.object);
      if (o.motion && (!checked || !sameMaker(checked, args) || checked.planHash !== args.planHash ||
          !preview?.motion || preview.version !== (prior?.version ?? null) || preview.object !== (o.object ?? null) ||
          preview.glb !== (o.mesh ? meshes[o.mesh]?.glb : prior?.glb))) {
        return { ok: false, refusals: [{ call: o.call, hook: call.hook, code: "NOT_CHECKED", message: "Check and inspect a full lap for this version before committing." }] };
      }
      if (!request && !preview?.feature && !(prior?.feature && changesGeometry(call))) continue;
      if (!request || !checked || checked.planHash !== args.planHash || !sameMaker(checked, args) ||
          (call.hook !== "object.place" && call.hook !== "object.revise") || (call.hook === "object.revise" && !prior) ||
          !preview?.feature || preview.feature.kind !== request.kind || preview.object !== (o.object ?? null) ||
          preview.glb !== (o.mesh ? meshes[o.mesh]?.glb : prior?.glb) || preview.version !== (prior?.version ?? null) ||
          preview.feature.faces.length !== request.faces.length ||
          preview.feature.faces.some((f, j) => f.face !== request.faces[j]!.face || f.edge !== request.faces[j]!.edge)) {
        return { ok: false, refusals: [{ call: o.call, hook: call.hook, code: "NOT_CHECKED", message: "Check the mesh feature on the current object and inspect its preview again." }] };
      }
      features.set(i, preview.feature);
    }
    const placing = result.objects.filter((o) => o.kind === "place").length;
    if (placing > 0) {
      const day = 86_400_000;
      const used = (await usedSince(ctx, args.citizen, "objects", Date.now() - day, law.maxObjectsPerCitizenPerDay + 1)).reduce((n, row) => n + row.n, 0);
      if (used + placing > law.maxObjectsPerCitizenPerDay) {
        return {
          ok: false,
          refusals: [
            {
              call: null,
              hook: null,
              code: "DAILY_LIMIT",
              message: `You have placed ${used} things in the last day; the law allows ${law.maxObjectsPerCitizenPerDay} a day, and this plan places ${placing} more. Try again tomorrow, or revise what you have.`,
              law: "LAWS/natural/building.md#max_objects_per_citizen_per_day",
              details: { placed: used, placing, limit: law.maxObjectsPerCitizenPerDay },
            },
          ],
        };
      }
    }

    const objects: BuiltObject[] = result.objects.map((o: ResolvedObject, i) => ({
      kind: o.kind,
      ...(o.motion ? { motion: o.motion } : {}),
      ...(features.has(i) ? { feature: features.get(i)! } : {}),
      ...(o.cave ? { cave: o.cave } : {}),
      ...(o.object ? { object: o.object } : {}),
      name: o.name,
      handle: o.handle,
      mesh: o.mesh !== null ? (meshes[o.mesh] as ObjectMesh) : null,
      materials: o.materialIds ? o.materials : null,
      position: o.position,
      rotation: o.rotation,
      scale: o.scale,
      instances: o.instances,
      plaque: o.plaque,
    }));
    const payload: BuildPayload = {
      via: args.keyName ? { kind: "agent", key: args.keyName } : { kind: "server" },
      site: context.site ? { x: context.site.x, z: context.site.z, radius: context.site.radius, title: context.site.title } : null,
      objects,
      removals: result.removals,
      renderedTriangles: result.renderedTriangles,
      ...(args.agent ? { agent: args.agent } : {}),
    };
    const appended = args.repair ? await applyRepair(ctx, args.citizen, args.key, checked, payload) : await appendEvent(ctx, {
      reality: "main",
      author: { kind: "citizen", id: args.citizen },
      kind: "build.committed",
      payload,
      visibility: "public",
    });
    if (context.site) await ctx.db.delete("sites", context.site.id);
    if (placing > 0) await record(ctx, args.citizen, "objects", placing, 86_400_000);
    if (args.reuse) await spendDraft(ctx, args.reuse);
    const made = await ctx.db
      .query("objects")
      .withIndex("by_created_by", (q) => q.eq("createdBy", appended.id))
      .collect();
    return { ok: true, event: appended.id, seq: appended.seq, objects: made.map((o) => o._id) };
  },
});

/** One public build per sandcastle, so each keeps its own model and record. */
export async function keepSand(ctx: MutationCtx, citizen: Id<"citizens">, visitor: Doc<"visitorKeys">) {
  if (!visitor.built) return;
  let kept = 0;
  for (const id of [...(visitor.earlier ?? []), visitor.built]) {
    const sand = await ctx.db.get("sandBuilds", id);
    if (!sand || sand.expiresAt <= Date.now()) continue;
    const appended = await appendEvent(ctx, {
      reality: "main",
      author: { kind: "citizen", id: citizen },
      kind: "build.committed",
      law: "LAWS/civil/sand.md",
      payload: keptSandPayload(sand),
      visibility: "public",
    });
    // Its share card goes with it, and its sand link now shows the kept build (LAWS/civil/sand.md).
    const made = await ctx.db
      .query("objects")
      .withIndex("by_created_by", (q) => q.eq("createdBy", appended.id))
      .first();
    if (made) {
      await ctx.db.insert("shareCards", {
        object: made._id,
        ...(sand.card ? { picture: sand.card } : {}),
        ...(sand.called ? { called: sand.called } : {}),
        at: Date.now(),
        sand: id,
      });
    }
    kept++;
  }
  if (kept) await record(ctx, citizen, "objects", kept, 86_400_000);
}

/** Keep a checked plan for its maker to look at, for a law-set time. */
export const saveDraft = internalMutation({
  args: {
    repair: v.optional(v.boolean()),
    citizen: v.optional(v.id("citizens")),
    key: v.optional(v.id("agentKeys")),
    visitorKey: v.optional(v.id("visitorKeys")),
    objects: vResolved,
    removals: v.array(v.string()),
    files: v.array(v.id("_storage")),
    planHash: v.optional(v.string()),
    meshes: v.optional(v.any()),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    const expiresAt = now + LAW.natural.building.draftLifetimeMinutes * 60_000;
    const id = await ctx.db.insert("drafts", { ...args, createdAt: now, expiresAt });
    await ctx.scheduler.runAt(expiresAt, internal.builds.dropDraft, { id });
    return { id, expiresAt };
  },
});

/** True when the same key has a live draft (a passing check) of the plan with this hash (LAWS/civil/agents.md). */
export const checkedBefore = internalQuery({
  args: { planHash: v.string(), citizen: v.optional(v.id("citizens")), key: v.optional(v.id("agentKeys")), visitorKey: v.optional(v.id("visitorKeys")) },
  handler: async (ctx, { planHash, citizen, key, visitorKey }) => {
    const now = Date.now();
    for (const d of await ctx.db.query("drafts").withIndex("by_plan_hash", (q) => q.eq("planHash", planHash)).take(50)) {
      if (d.expiresAt <= now) continue;
      if (sameMaker(d, { citizen, key, visitorKey })) return true;
    }
    return false;
  },
});

/** What a check keeps for a commit of the same plan (convex/buildNode.ts). */
export interface DraftMeshes {
  /** Every recipe's report, as the check gave it. */
  reports: { id: string; ok: boolean }[];
  /** Each used mesh as stored: GLB and source files, and what was measured. */
  stored: Record<string, ObjectMesh>;
  /** Each used mesh's loose pieces, for the review. */
  loose: Record<string, unknown>;
}

function sameMaker(d: Doc<"drafts">, who: { citizen?: Id<"citizens">; key?: Id<"agentKeys">; visitorKey?: Id<"visitorKeys"> }): boolean {
  return who.visitorKey ? d.visitorKey === who.visitorKey : d.citizen === who.citizen && d.key === who.key && !d.visitorKey;
}

async function filesExist(ctx: QueryCtx, files: Id<"_storage">[]): Promise<boolean> {
  for (const f of files) if (!(await ctx.db.system.get("_storage", f))) return false;
  return true;
}

/**
 * The newest live draft of this plan by the same key whose meshes a commit can
 * use: not yet used by a commit, with every stored file still there. Null
 * otherwise, and the commit runs the recipes as before.
 */
export const reusableDraft = internalQuery({
  args: { planHash: v.string(), citizen: v.optional(v.id("citizens")), key: v.optional(v.id("agentKeys")), visitorKey: v.optional(v.id("visitorKeys")) },
  handler: async (ctx, { planHash, ...who }): Promise<{ id: Id<"drafts">; meshes: DraftMeshes } | null> => {
    const now = Date.now();
    const drafts = await ctx.db.query("drafts").withIndex("by_plan_hash", (q) => q.eq("planHash", planHash)).order("desc").take(50);
    for (const d of drafts) {
      if (d.expiresAt <= now || d.spent !== undefined || !d.meshes || !sameMaker(d, who)) continue;
      const meshes = d.meshes as DraftMeshes;
      const files = Object.values(meshes.stored).flatMap((m) => [m.glb, m.source]);
      if (files.every((f) => d.files.includes(f)) && (await filesExist(ctx, files))) return { id: d._id, meshes };
    }
    return null;
  },
});

/** Whether a draft can still give these files to a commit: live, unused, and holding them all. */
export async function draftHolds(ctx: QueryCtx, reuse: { draft: Id<"drafts">; files: Id<"_storage">[] }): Promise<boolean> {
  const d = await ctx.db.get("drafts", reuse.draft);
  if (!d || d.expiresAt <= Date.now() || d.spent !== undefined) return false;
  return reuse.files.every((f) => d.files.includes(f)) && (await filesExist(ctx, reuse.files));
}

/**
 * The commit now owns these files: take them off the draft, so its expiry
 * leaves them alone, and mark it used, so a second commit of the plan runs
 * the recipes as a fresh commit would.
 */
export async function spendDraft(ctx: MutationCtx, reuse: { draft: Id<"drafts">; files: Id<"_storage">[] }): Promise<void> {
  const d = (await ctx.db.get("drafts", reuse.draft)) as Doc<"drafts">;
  await ctx.db.patch("drafts", d._id, { files: d.files.filter((f) => !reuse.files.includes(f)), spent: Date.now() });
}

/** Forget an expired draft and its files. */
export const dropDraft = internalMutation({
  args: { id: v.id("drafts") },
  handler: async (ctx, { id }) => {
    const d = await ctx.db.get("drafts", id);
    if (!d) return null;
    for (const f of d.files) await ctx.storage.delete(f);
    await ctx.db.delete("drafts", id);
    return null;
  },
});

/** Delete files the action stored for a plan that was then refused. */
export const dropFiles = internalMutation({
  args: { files: v.array(v.id("_storage")) },
  handler: async (ctx, { files }) => {
    for (const f of files) await ctx.storage.delete(f);
    return null;
  },
});

export interface DraftObjectView {
  motion?: Motion;
  feature?: MeshFeature;
  version?: string | null;
  cave?: Cave;
  kind: "place" | "revise";
  object: string | null;
  name: string;
  meshUrl: string | null;
  previews: Record<string, string | null>;
  triangles: number;
  slots: string[];
  materials: Record<string, MaterialGraph>;
  position: Vec3;
  rotation: Vec3;
  scale: number;
  instances: unknown[] | null;
  plaque: unknown;
  bounds: { min: Vec3; max: Vec3 };
}

async function draftView(ctx: QueryCtx, d: Doc<"drafts">) {
  const objects = d.objects as (Omit<DraftObjectView, "meshUrl" | "previews"> & { glb: Id<"_storage">; previewFiles: Record<string, Id<"_storage">> })[];
  return {
    id: d._id,
    createdAt: d.createdAt,
    expiresAt: d.expiresAt,
    removals: d.removals,
    objects: await Promise.all(
      objects.map(async ({ glb, previewFiles, ...o }) => ({
        ...o,
        meshUrl: glb ? await ctx.storage.getUrl(glb) : null,
        previews: Object.fromEntries(await Promise.all(Object.entries(previewFiles ?? {}).map(async ([k, f]) => [k, await ctx.storage.getUrl(f)]))),
      })),
    ),
  };
}

/** A draft, for its owner only (the browser draws it for preview pictures). */
export const draft = query({
  args: { id: v.string() },
  handler: async (ctx, { id }) => {
    const me = await currentCitizen(ctx);
    const draftId = ctx.db.normalizeId("drafts", id);
    const d = draftId ? await ctx.db.get("drafts", draftId) : null;
    if (!me || !d || !d.citizen || d.citizen !== me._id) return null;
    return await draftView(ctx, d);
  },
});

/** A draft for an agent key's citizen, or for the visitor key that made it (HTTP API). */
export const draftFor = internalQuery({
  args: { id: v.string(), citizen: v.optional(v.id("citizens")), visitorKey: v.optional(v.id("visitorKeys")) },
  handler: async (ctx, { id, citizen, visitorKey }) => {
    const draftId = ctx.db.normalizeId("drafts", id);
    const d = draftId ? await ctx.db.get("drafts", draftId) : null;
    if (!d || !((citizen && d.citizen === citizen) || (visitorKey && d.visitorKey === visitorKey))) return null;
    return await draftView(ctx, d);
  },
});

/** Objects standing near a point (HTTP API: what is already there). Public data only. */
export const near = internalQuery({
  args: { x: v.number(), z: v.number(), radius: v.number() },
  handler: async (ctx, { x, z, radius }) => {
    const rows = await ctx.db.query("objects").withIndex("by_reality", (q) => q.eq("reality", "main")).collect();
    const out = [];
    for (const o of rows) {
      if (o.hiddenBy || o.removedBy || o.visibility !== "public") continue;
      const m = motionEnabled ? o.motion : undefined, distance = Math.hypot(x, z);
      if (Math.hypot(o.position.x - x, o.position.z - z) > radius &&
          (!m || m.blocked || distance + radius < m.inner || distance - radius > m.outer)) continue;
      const owner = o.owner.kind === "citizen" ? (await ctx.db.get("citizens", o.owner.id))?.name : o.owner.name;
      out.push({
        id: o._id,
        name: o.name ?? o.kind,
        ...(m ? { motion: m } : {}),
        ...(o.carved ? { cave: o.data as Cave } : {}),
        handle: o.handle ?? null,
        by: owner ?? "",
        position: [o.position.x, o.position.y, o.position.z],
        rotation: o.rotation ?? [0, 0, 0],
        scale: o.scale ?? 1,
        instances: o.instances ? (o.instances as unknown[]).length : 1,
        size: o.mesh ? o.mesh.max.map((m, i) => (m - o.mesh!.min[i]!) * (o.scale ?? 1)) : null,
        triangles: o.mesh?.triangles ?? null,
        model: o.model ?? null,
        createdBy: o.createdBy as string | null,
        sand: false,
        expiresAt: null as number | null,
      });
    }
    for (const o of await ctx.db.query("sandBuilds").withIndex("by_reality", (q) => q.eq("reality", "main")).take(200)) {
      if (Math.hypot(o.position.x - x, o.position.z - z) > radius) continue;
      out.push({
        id: o._id as string,
        name: o.name,
        handle: null,
        by: "",
        position: [o.position.x, o.position.y, o.position.z],
        rotation: o.rotation,
        scale: o.scale,
        instances: 1,
        size: o.mesh.max.map((m, i) => (m - o.mesh.min[i]!) * o.scale),
        triangles: o.mesh.triangles,
        model: o.model ?? null,
        createdBy: null,
        sand: true,
        expiresAt: o.expiresAt,
      });
    }
    return out;
  },
});
