"use node";
/**
 * THE entry point for a plan. Everything that builds, whether an outside agent
 * over HTTP (convex/http.ts) or anything the world may run itself later, calls
 * `run` with an identified citizen and a list of hook calls:
 *
 *   mode "check":  evaluate every recipe in its sandbox, check every call
 *                  against the law, and return per-object statistics, bounds,
 *                  preview pictures and every refusal. Keeps a draft for a
 *                  law-set time. Writes no event.
 *   mode "commit": the same, then `builds.land` re-checks against the world as
 *                  it is and appends ONE event. All or nothing.
 *
 * Recipes are always evaluated here from their source; a mesh is never taken
 * from the caller.
 */
import { ConvexError, v } from "convex/values";

import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { type ActionCtx, internalAction } from "./_generated/server";
import { LAW } from "./law";
import type { ObjectMesh } from "./model";
import { writeGlb, readGlb, readStoredMesh } from "../src/server/glb";
import { runJsRecipe } from "../src/server/jsRecipe";
import { renderPreviews, runScultaRecipe, setScultaLocation } from "../src/server/sculta";
import { type MeshData, meshProblem, meshStats } from "../src/hooks/mesh";
import { plainError } from "../src/server/plainError";
import { type MaterialGraph, previewColor } from "../src/hooks/materials";
import { type MeasuredMesh, checkPlacements } from "../src/hooks/placement";
import { type HookCall, type Plan, type Refusal, type Vec3, checkPlanShape, lawKey } from "../src/hooks/plan";
import { checkSandCalls, checkSandObjects } from "../src/hooks/sand";
import { groundHeight } from "../src/hooks/terrain";
import { CELL, footprint, overlaps } from "../src/hooks/caves";
import { needsSurvey, obstructs, portalsEnabled } from "../src/hooks/portals";
import { caveSection } from "../src/server/caveSection";
import { lapPreview } from "../src/server/gameplay/lap";
import { motionEnabled, needsSurvey as needsOceanSurvey } from "../src/hooks/motion";
import { meshRequest, type MeshFeature } from "../src/hooks/gameplay";
import { inspectFeature, reviewUnmarked } from "../src/server/meshFeature";
import { reviewAccess } from "../src/hooks/walkable";
import { reviewJoins } from "../src/server/reviewJoins";
import { changesGeometry } from "../src/server/meshChanges";
import { planAgent } from "../src/hooks/agent";
import { type LoosePieces, loosePieces, reviewObject, standLink } from "../src/hooks/review";
import { planHash } from "../src/server/planHash";
import { WAITING_TRIES, failedAnswer, needsBalanceMessage } from "./checkWords";
import { FIGURE_GREY, FIGURE_SLOT, figureFor, mergeMeshes } from "../src/server/figure";
import { withCopies } from "../src/server/card";
import { sharePath, shareText } from "../src/hooks/share";
import { siteOrigin } from "./watch";

export interface MeshReport {
  id: string;
  language: "sculta" | "js";
  ok: boolean;
  triangles?: number;
  vertices?: number;
  bytes?: number;
  size?: Vec3;
  min?: Vec3;
  max?: Vec3;
  slots?: string[];
  /** Engine notes: warnings, lint, the recipe's own log lines. */
  notes?: string[];
  error?: string;
}

export interface ObjectReport {
  call: number;
  name: string;
  triangles: number;
  renderedTriangles: number;
  bounds: { min: Vec3; max: Vec3 };
  /** Plain sentences of advice (src/hooks/review.ts). They never refuse a plan. */
  review: string[];
  /** On a commit: the path and query that stand a person in front of it (`/?start=...`). */
  link?: string;
}

/** What a landed build hands its person to post. */
export interface Share {
  url: string;
  picture: string;
  text: string;
}

export type RunResult =
  | {
      ok: true;
      mode: "check" | "commit";
      meshes: MeshReport[];
      objects: ObjectReport[];
      /** On a commit: the first object's link, the one to give your person. */
      link?: string;
      renderedTriangles: number;
      draft?: { id: string; expiresAt: number; previews: Record<string, Record<string, string | null>> };
      event?: { id: string; seq: number; objects: string[] };
      /** A sand build: not an event; it washes away at expiresAt. */
      sand?: { id: string; expiresAt: number };
      /** On a commit: the build's share link, its card picture and a line its person may post (LAWS/natural/building.md, "Share links"). */
      share?: Share;
    }
  | {
      ok: false;
      mode: "check" | "commit";
      refusals: Refusal[];
      meshes: MeshReport[];
      /** For a visitor: what citizenship is for. */
      beyondSand?: string;
      /** A check that did not run because of the balance (LAWS/civil/agents.md, "When the balance is short"). */
      held?: { status: 401 | 402 | 409 | 429; code: "NEEDS_BALANCE" | "WAITING_FULL" | "CHECK_RUNNING" | "BAD_KEY"; message: string; details: Record<string, unknown> };
    };

/** What a plan builds, in a few words, for the citizen's Billing page: its first object's name, and how many more. */
export function planName(plan: unknown): string {
  const calls = (plan as { calls?: unknown })?.calls;
  const names = Array.isArray(calls)
    ? calls.flatMap((c) => {
        const call = c as { hook?: unknown; name?: unknown };
        return (call?.hook === "object.place" || call?.hook === "object.revise") && typeof call.name === "string" && call.name.trim() ? [call.name.trim().slice(0, 80)] : [];
      })
    : [];
  if (names.length === 0) return "A plan";
  return names.length === 1 ? names[0]! : `${names[0]} and ${names.length - 1} more`;
}

const held = (h: NonNullable<Extract<RunResult, { ok: false }>["held"]>): RunResult => ({ ok: false, mode: "check", refusals: [], meshes: [], held: h });

/**
 * A check made with a citizen's agent key, paid from their balance
 * (LAWS/civil/money.md, "Checks"). It starts only when the balance could pay
 * for the longest a check may run; otherwise the plan waits (convex/checks.ts).
 * The same key asking again for the same plan gets the stored answer.
 */
async function paidCheck(ctx: ActionCtx, actor: { citizen: Id<"citizens">; key: Id<"agentKeys">; keyName?: string }, plan: unknown): Promise<RunResult> {
  const hash = planHash(plan);
  const gate = await ctx.runMutation(internal.checks.gate, { citizen: actor.citizen, key: actor.key, planHash: hash });
  if (gate.go === "revoked") return held({ status: 401, code: "BAD_KEY", message: "That key is unknown or has been revoked.", details: {} });
  if (gate.go === "free") return await runPlan(ctx, actor, plan, "check");
  if (gate.go === "stored") {
    const blob = await ctx.storage.get(gate.result);
    if (blob) return JSON.parse(await blob.text()) as RunResult;
  }
  if (gate.go === "running") {
    return held({
      status: 409,
      code: "CHECK_RUNNING",
      message: "This plan is being checked right now, from when it waited for balance. Send it again in a minute for the result.",
      details: {},
    });
  }
  if (gate.go === "short") {
    const details = { balanceMicros: gate.balanceMicros, neededMicros: gate.neededMicros, whereToAdd: "Billing, under the citizen's name in Holo" };
    if (!gate.waiting) {
      const stored = await ctx.storage.store(new Blob([JSON.stringify(plan)], { type: "application/json" }));
      const q = await ctx.runMutation(internal.checks.enqueue, { citizen: actor.citizen, key: actor.key, keyName: actor.keyName ?? "", planHash: hash, plan: stored, name: planName(plan) });
      if (!q.waiting && "revoked" in q) {
        return held({
          status: 401,
          code: "BAD_KEY",
          message: "That key was revoked while the plan was being saved, so the plan was not kept.",
          details: {},
        });
      }
      if (!q.waiting) {
        return held({
          status: 429,
          code: "WAITING_FULL",
          message: `${q.full} plans are already waiting for your balance, the most the law keeps. This one was not saved. Add to your balance on the Billing page in Holo, then send it again.`,
          details: { ...details, maxWaiting: q.full },
        });
      }
    }
    return held({ status: 402, code: "NEEDS_BALANCE", message: needsBalanceMessage(gate.balanceMicros, gate.neededMicros), details: { ...details, waiting: true } });
  }
  // The balance can pay: run it, then charge for the time it took.
  const started = Date.now();
  // HARDEN LATER: (b) a check whose action dies (timeout, crash) never reaches this `finally`, and a charge
  // the log refuses is lost with it: such a check is never charged. Record the start, and charge unfinished
  // starts from a sweep.
  try {
    return await runPlan(ctx, actor, plan, "check");
  } finally {
    await ctx.runMutation(internal.checks.charge, { citizen: actor.citizen, planHash: hash, name: planName(plan), ms: Date.now() - started });
  }
}

/** Convex's Node runtime finds external packages only from a function's own module, while it runs. */
async function locateSculta(): Promise<void> {
  // The literal import makes Convex install the external package with this bundle.
  await import("sculta-3d");
  try {
    setScultaLocation((import.meta as unknown as { resolve: (s: string) => string }).resolve("sculta-3d"));
  } catch {
    /* tests resolve it themselves */
  }
}

const PREVIEW_VIEWS = ["iso", "front", "right", "top"];
/** The views that show a person beside the object for scale (src/server/figure.ts). */
const FIGURE_VIEWS = ["iso", "front", "right"];
const PREVIEW_SIZE = 512;


async function evaluateRecipe(language: "sculta" | "js", source: string, timeMs: number): Promise<{ ok: true; mesh: MeshData; notes: string[] } | { ok: false; error: string }> {
  const r = await evaluateRaw(language, source, timeMs);
  if (!r.ok) return r;
  // One check for every recipe language: finite numbers, real indices, some size.
  const problem = meshProblem(r.mesh);
  return problem ? { ok: false, error: problem } : r;
}

async function evaluateRaw(language: "sculta" | "js", source: string, timeMs: number): Promise<{ ok: true; mesh: MeshData; notes: string[] } | { ok: false; error: string }> {
  const law = LAW.natural.building;
  if (language === "js") {
    const r = await runJsRecipe(source, {
      timeMs,
      memoryBytes: law.sandboxMemoryMb * 1024 * 1024,
      maxTriangles: law.maxTrianglesPerObject,
      maxVertices: law.maxTrianglesPerObject * 3,
    });
    return r.ok ? { ok: true, mesh: r.mesh, notes: r.log } : { ok: false, error: r.log.length ? `${r.error}\nlog: ${r.log.join("\n")}` : r.error };
  }
  const r = await runScultaRecipe(source, { timeMs, memoryMb: law.sandboxMemoryMb });
  if (!r.ok) return r;
  try {
    return { ok: true, mesh: readGlb(r.glb), notes: [r.text, ...r.warnings, ...(r.lint ? [r.lint] : [])].filter(Boolean) };
  } catch (e) {
    return { ok: false, error: plainError(e, "The recipe engine returned a mesh the world cannot read.") };
  }
}

async function store(ctx: ActionCtx, bytes: Uint8Array | string, type: string): Promise<Id<"_storage">> {
  const blob = typeof bytes === "string" ? new Blob([bytes], { type }) : new Blob([new Uint8Array(bytes)], { type });
  return await ctx.storage.store(blob);
}

/** Who is building: a citizen (through one of their agent keys), or a visitor key with no identity. */
export type Actor = { citizen: Id<"citizens">; key?: Id<"agentKeys">; keyName?: string; visitorKey?: undefined } | { visitorKey: Id<"visitorKeys">; citizen?: undefined; key?: undefined; keyName?: undefined };

/** Refusals for a mesh's measured size against the law in force now (on a check, and again on a commit that reuses the check's mesh). */
function sizeRefusals(id: string, call: number, triangles: number, bytes: number): Refusal[] {
  const law = LAW.natural.building;
  const out: Refusal[] = [];
  if (triangles === 0) out.push({ call, hook: "mesh.fromRecipe", code: "EMPTY_MESH", message: `Mesh "${id}" has no triangles.` });
  if (triangles > law.maxTrianglesPerObject) {
    out.push({
      call,
      hook: "mesh.fromRecipe",
      code: "TOO_MANY_TRIANGLES",
      message: `Mesh "${id}" has ${triangles} triangles; the law allows ${law.maxTrianglesPerObject} per mesh (repeat it with instances instead).`,
      law: lawKey("max_triangles_per_object"),
      details: { triangles, limit: law.maxTrianglesPerObject },
    });
  }
  if (bytes > law.maxMeshBytes) {
    out.push({
      call,
      hook: "mesh.fromRecipe",
      code: "MESH_TOO_BIG",
      message: `Mesh "${id}" is ${bytes} bytes stored; the law allows ${law.maxMeshBytes}.`,
      law: lawKey("max_mesh_bytes"),
      details: { bytes, limit: law.maxMeshBytes },
    });
  }
  return out;
}

/** A check's mesh reports as a draft keeps them: notes cut short so the draft stays small. */
function keptReports(reports: MeshReport[]): MeshReport[] {
  return reports.map((r) => (r.notes ? { ...r, notes: r.notes.map((n) => (n.length > 4000 ? `${n.slice(0, 4000)}…` : n)) } : r));
}

/** Additions must leave every original triangle, winding, slot and vertex attribute intact. */
function addedFaces(before: MeshData, after: MeshData) {
  const extra = after.indices.length - before.indices.length;
  if (extra <= 0 || extra > 3 * 256) return null;
  const added = [];
  let group = 0, original = 0;
  for (let i = 0; i < after.indices.length; i++) {
    while (i >= after.groups[group]!.start + after.groups[group]!.count) group++;
    const slot = after.groups[group]!.slot;
    const b = after.indices[i]!;
    if (i >= before.indices.length) {
      added.push([slot, ...after.positions.slice(3 * b, 3 * b + 3)]);
      continue;
    }
    const a = before.indices[i]!;
    while (i >= before.groups[original]!.start + before.groups[original]!.count) original++;
    if (before.groups[original]!.slot !== slot) return null;
    for (const key of ["positions", "normals", "uvs", "colors"] as const) {
      const n = key === "uvs" ? 2 : 3;
      for (let j = 0; j < n; j++) if (before[key]?.[a * n + j] !== after[key]?.[b * n + j]) return null;
    }
  }
  return added;
}

export async function runPlan(ctx: ActionCtx, actor: Actor, plan: unknown, mode: "check" | "commit", opts: { reuse?: boolean } = {}): Promise<RunResult> {
  const law = LAW.natural.building;
  const visitor = actor.visitorKey !== undefined;
  // Visitors build only sand; a citizen builds sand by saying so ({"sand": true, "calls": [...]}).
  const sand = visitor || (plan !== null && typeof plan === "object" && (plan as { sand?: unknown }).sand === true);
  const shape = checkPlanShape(plan, law);
  const meshes: MeshReport[] = [];
  // The agent's word (LAWS/civil/agents.md): optional. A model it names is recorded, never checked; only a malformed `agent` is refused.
  const agentLaw = LAW.civil.agents;
  const agent = planAgent(plan, agentLaw);
  const agentRefusals: Refusal[] = [];
  const AGENTS = "LAWS/civil/agents.md";
  if (agent.problem) {
    agentRefusals.push({ call: null, hook: null, code: "BAD_AGENT", message: agent.problem, law: AGENTS });
  }
  if (shape.refusals.length || agentRefusals.length) return { ok: false, mode, refusals: [...agentRefusals, ...shape.refusals], meshes };
  const hash = planHash(plan);
  const calls = (plan as { calls: HookCall[] }).calls;
  const { appendToVersion } = plan as Plan;
  const repair = (plan as Plan).repair === true;
  if (appendToVersion !== undefined && (!repair || typeof appendToVersion !== "string" || !appendToVersion ||
      shape.recipes.size !== 1 || !calls.some(c => c.hook === "object.revise" && c.mesh))) {
    return { ok: false, mode, refusals: [{ call: null, hook: null, code: "BAD_REPAIR", message: "Append only one addition recipe to a surveyed repair version." }], meshes };
  }
  if (repair) {
    const edits = calls.filter(c => c.hook === "object.revise");
    if (sand || !actor.key || edits.length !== 1 || !edits[0]?.walkable ||
        calls.some(c => !["object.revise", "material.define", "material.use", "mesh.fromRecipe"].includes(c.hook)) ||
        Object.keys(edits[0]).some(k => !["hook", "object", "walkable", "materials", "mesh"].includes(k))) {
      return { ok: false, mode, refusals: [{ call: null, hook: null, code: "BAD_REPAIR", message: "Survey one stationary public object with checked walkable faces and a citizen key." }], meshes };
    }
  }
  if (!motionEnabled && calls.some(c => "route" in c)) {
    return { ok: false, mode, refusals: [{ call: null, hook: null, code: "BAD_MOTION", message: "Motion is not available." }], meshes };
  }
  if (!portalsEnabled && calls.some(c => "portal" in c)) {
    return { ok: false, mode, refusals: [{ call: null, hook: null, code: "BAD_PORTAL", message: "Portals are not available." }], meshes };
  }
  if (sand) {
    const pre = checkSandCalls(calls, LAW.civil.sand, visitor);
    if (pre.length) return { ok: false, mode, refusals: pre, meshes };
  }
  const objectIds = calls.flatMap((c) => (c.hook === "object.revise" || c.hook === "object.remove" ? [c.object] : []));
  const context = actor.citizen && !sand
    ? await ctx.runQuery(internal.builds.context, { citizen: actor.citizen, ...(actor.key ? { key: actor.key } : {}), objectIds, digging: calls.some(needsSurvey), sailing: needsOceanSurvey(calls), repair })
    : { authorName: "", site: null, existing: [], revisions: [], handlesTaken: [], caveContext: undefined };
  if (repair && !context.existing[0]?.[1].repairSurvey) {
    return { ok: false, mode, refusals: [{ call: null, hook: null, code: "NOT_YOURS", message: "This object is not eligible for repair under current law." }], meshes };
  }
  if (appendToVersion !== undefined && context.revisions[0]?.version !== appendToVersion) {
    return { ok: false, mode, refusals: [{ call: null, hook: null, code: "STALE_REPAIR", message: "Survey the current version before appending." }], meshes };
  }
  // A commit uses what the check of this same plan built, if it is all still there (convex/builds.ts
  // reusableDraft), instead of running the recipes again. Everything that depends on the world now is checked below as always.
  const reusable = mode === "commit" && opts.reuse !== false ? await ctx.runQuery(internal.builds.reusableDraft, { planHash: hash, ...who(actor) }) : null;
  const fromDraft = reusable && [...shape.recipes.keys()].every((id) => reusable.meshes.reports.some((r) => r.id === id && r.ok)) ? reusable : null;
  // Evaluate every recipe from source, in its sandbox.
  const refusals: Refusal[] = [];
  const evaluated = new Map<string, { mesh: MeshData; language: "sculta" | "js"; source: string }>();
  const measured = new Map<string, MeasuredMesh>();
  // One time budget for all of a plan's recipes together (LAWS/natural/building.md#plan_sandbox_time_ms).
  const deadline = Date.now() + law.planSandboxTimeMs;
  for (const [id, recipe] of shape.recipes) {
    if (fromDraft) {
      const report = fromDraft.meshes.reports.find((r) => r.id === id) as MeshReport;
      meshes.push(report);
      refusals.push(...sizeRefusals(id, recipe.call, report.triangles!, report.bytes!));
      measured.set(id, { triangles: report.triangles!, bytes: report.bytes!, min: report.min!, max: report.max!, slots: report.slots! });
      continue;
    }
    const left = deadline - Date.now();
    if (left < 50) {
      meshes.push({ id, language: recipe.language, ok: false, error: "not run: the plan's recipes used up their time together" });
      refusals.push({
        call: recipe.call,
        hook: "mesh.fromRecipe",
        code: "PLAN_TIME",
        message: `The plan's recipes may run for ${law.planSandboxTimeMs} ms together; mesh "${id}" had no time left. Make the recipes faster or send fewer.`,
        law: lawKey("plan_sandbox_time_ms"),
        details: { limitMs: law.planSandboxTimeMs },
      });
      continue;
    }
    const r = await evaluateRecipe(recipe.language, recipe.source, Math.min(law.sandboxTimeMs, left));
    if (!r.ok) {
      meshes.push({ id, language: recipe.language, ok: false, error: r.error });
      refusals.push({ call: recipe.call, hook: "mesh.fromRecipe", code: "RECIPE_FAILED", message: `Mesh "${id}": ${r.error}` });
      continue;
    }
    if (appendToVersion !== undefined) {
      const blob = await ctx.storage.get(context.revisions[0]!.glb);
      if (!blob || r.mesh.indices.length > 256 * 3) {
        return { ok: false, mode, refusals: [{ call: recipe.call, hook: "mesh.fromRecipe", code: "BAD_REPAIR", message: "Append at most 256 triangles to an available mesh." }], meshes };
      }
      const original = readStoredMesh(new Uint8Array(await blob.arrayBuffer()));
      const combined = mergeMeshes(original, r.mesh);
      const last = original.groups.length - 1;
      if (combined.groups[last]!.slot === combined.groups[last + 1]!.slot) {
        const group = combined.groups[last]!;
        combined.groups[last] = { ...group, count: group.count + combined.groups.splice(last + 1, 1)[0]!.count };
      }
      if (new Set(combined.groups.map(g => g.slot)).size !== combined.groups.length) {
        return { ok: false, mode, refusals: [{ call: recipe.call, hook: "mesh.fromRecipe", code: "BAD_REPAIR", message: "Start with the last original slot or use new slots to preserve face order." }], meshes };
      }
      r.mesh = combined;
    }
    let stats: ReturnType<typeof meshStats>;
    try {
      stats = meshStats(r.mesh);
    } catch (e) {
      meshes.push({ id, language: recipe.language, ok: false, error: plainError(e) });
      refusals.push({ call: recipe.call, hook: "mesh.fromRecipe", code: "BAD_MESH", message: `Mesh "${id}": ${plainError(e)}` });
      continue;
    }
    const glb = writeGlb(r.mesh, id);
    const report: MeshReport = {
      id,
      language: recipe.language,
      ok: true,
      triangles: stats.triangles,
      vertices: stats.vertices,
      bytes: glb.byteLength,
      size: stats.size,
      min: stats.min,
      max: stats.max,
      slots: r.mesh.groups.map((g) => g.slot),
      notes: r.notes.slice(0, 20),
    };
    meshes.push(report);
    refusals.push(...sizeRefusals(id, recipe.call, stats.triangles, glb.byteLength));
    evaluated.set(id, { mesh: r.mesh, language: recipe.language, source: recipe.source });
    measured.set(id, { triangles: stats.triangles, bytes: glb.byteLength, min: stats.min, max: stats.max, slots: report.slots! });
  }

  // Check every placement against the law and the world as it is.
  const materials = new Map<string, MaterialGraph>([...shape.materials].map(([id, m]) => [id, m.graph]));
  const placed = checkPlacements({
    calls,
    meshes: measured,
    materials,
    authorName: context.authorName,
    site: context.site,
    caveContext: context.caveContext,
    requireSite: mode === "commit" && !sand,
    protectedThings: LAW.civil.protected,
    existing: new Map(context.existing),
    handlesTaken: new Set(context.handlesTaken),
    worldRadius: LAW.natural.movement.worldRadiusMeters,
    law,
    groundAt: groundHeight,
  });
  refusals.push(...placed.refusals);
  if (sand && placed.refusals.length === 0) {
    const sandContext = await ctx.runQuery(internal.sand.context, who(actor));
    if (sandContext.pads?.some(p => placed.objects.some(o => obstructs(o.bounds, p.position)))) {
      refusals.push({ call: null, hook: null, code: "LANDING_RESERVED", message: "Keep the portal landing clear." });
    }
    if (sandContext.caves.some(c => placed.objects.some(o => overlaps(o.bounds, footprint(c.cave))))) {
      refusals.push({ call: null, hook: null, code: "CAVE_RESERVED", message: "Keep the cave and its approach clear." });
    }
    refusals.push(...checkSandObjects(placed.objects, groundHeight, sandContext.otherSites, LAW.civil.sand, visitor));
  }
  if (refusals.length) return { ok: false, mode, refusals, meshes };
  const inspected = new Map<number, { feature: MeshFeature; png: Uint8Array }>();
  for (const o of placed.objects) {
    const call = calls[o.call]!;
    if (call.hook !== "object.place" && call.hook !== "object.revise") continue;
    const request = meshRequest(call);
    const prior = context.revisions.find(r => r.id === o.object);
    if (!request && !(prior?.feature && changesGeometry(call))) continue;
    if (!request || sand || !actor.citizen || (call.hook === "object.revise" && !prior)) {
      refusals.push({ call: o.call, hook: call.hook, code: "BAD_FEATURE", message: "Supply or clear mesh features on your own permanent object when changing its geometry." });
      continue;
    }
    if (mode !== "check") continue;
    let mesh = o.mesh ? evaluated.get(o.mesh)?.mesh : undefined;
    if (!o.mesh && prior) {
      const blob = await ctx.storage.get(prior.glb);
      if (blob) mesh = readGlb(new Uint8Array(await blob.arrayBuffer()));
    }
    const review = mesh ? inspectFeature(request, mesh, o, law, LAW.natural.movement) : { problem: "The mesh is unavailable for checking." };
    if ("problem" in review) refusals.push({ call: o.call, hook: call.hook, code: "BAD_FEATURE", message: review.problem, law: "LAWS/natural/building.md" });
    else inspected.set(o.call, review);
  }
  if (refusals.length) return { ok: false, mode, refusals, meshes };
  // Check before commit (LAWS/civil/agents.md): asked last, so a plan with other problems hears about those first.
  if (mode === "commit" && agentLaw.checkBeforeCommit) {
    const checked = await ctx.runQuery(internal.builds.checkedBefore, { planHash: hash, ...who(actor) });
    if (!checked) {
      return {
        ok: false,
        mode,
        refusals: [
          {
            call: null,
            hook: null,
            code: "NOT_CHECKED",
            message: `Check this exact plan first (POST /api/v1/builds/check with the same key and the same body), look at its pictures and read its review, then commit it unchanged. A check counts for ${law.draftLifetimeMinutes} minutes (LAWS/civil/agents.md).`,
            law: AGENTS,
          },
        ],
        meshes,
      };
    }
  }

  // Store each used mesh as a GLB beside its recipe source.
  const used = new Set(placed.objects.flatMap((o) => (o.mesh ? [o.mesh] : [])));
  // A draft that lacks a mesh this plan uses cannot stand in for the recipes: run them.
  if (fromDraft && [...used].some((id) => !fromDraft.meshes.stored[id])) return await runPlan(ctx, actor, plan, mode, { reuse: false });
  const reuse = fromDraft ? { draft: fromDraft.id, files: [...used].flatMap((id) => [fromDraft.meshes.stored[id]!.glb, fromDraft.meshes.stored[id]!.source]) } : undefined;
  const files: Id<"_storage">[] = [];
  const stored: Record<string, ObjectMesh> = {};
  const glbs: Record<string, Uint8Array> = {};
  // From here on, any failure (a refusal thrown inside appendEvent, a document over the size limit, a crash)
  // drops every file this plan stored before it rethrows or refuses.
  let kept = false;
  try {
    for (const id of used) {
      if (fromDraft) {
        // The check's own files: the same bytes a fresh commit would store. Not added to `files`, so a refusal leaves them with the draft.
        stored[id] = fromDraft.meshes.stored[id]!;
        continue;
      }
      const e = evaluated.get(id)!;
      const m = measured.get(id)!;
      const colors: Record<string, [number, number, number]> = {};
      const o = placed.objects.find((p) => p.mesh === id);
      for (const [slot, g] of Object.entries(o?.materials ?? {})) colors[slot] = previewColor(g);
      const glbBytes = writeGlb(e.mesh, id, colors);
      glbs[id] = glbBytes;
      const glb = await store(ctx, glbBytes, "model/gltf-binary");
      const source = await store(ctx, e.source, e.language === "js" ? "text/javascript" : "text/plain");
      files.push(glb, source);
      stored[id] = { glb, source, language: e.language, triangles: m.triangles, bytes: m.bytes, min: m.min, max: m.max, slots: m.slots };
    }

  let addition;
  if (repair && mode === "check" && used.size) {
    const prior = context.revisions[0]!;
    const file = await ctx.storage.get(prior.glb);
    const next = stored[placed.objects[0]!.mesh!]!;
    const old = context.existing[0]![1].mesh;
    addition = file && addedFaces(readGlb(new Uint8Array(await file.arrayBuffer())), readGlb(glbs[placed.objects[0]!.mesh!]!));
    if (!addition || next.min.some((x, i) => x !== old.min[i] || next.max[i] !== old.max[i])) {
      return { ok: false, mode, refusals: [{ call: null, hook: null, code: "BAD_REPAIR", message: "Keep the original triangles and bounds; only small additions can be reviewed." }], meshes };
    }
  }
  // The mechanical review: advice per object, from the mesh and where it stands.
  const looseByMesh = new Map<string, LoosePieces | null>();
  const objectsSummary: ObjectReport[] = placed.objects.map((o, k) => {
    let loose: LoosePieces | null = null;
    if (o.mesh) {
      if (!looseByMesh.has(o.mesh)) {
        looseByMesh.set(o.mesh, fromDraft ? ((fromDraft.meshes.loose[o.mesh] as LoosePieces | null | undefined) ?? null) : loosePieces(evaluated.get(o.mesh)!.mesh));
      }
      loose = looseByMesh.get(o.mesh) ?? null;
    }
    const review = o.cave ? [`Inspect the section and plan. The ramp faces north; headroom is ${o.cave.height} m.`] : reviewObject({
      bounds: o.bounds,
      renderedTriangles: o.renderedTriangles,
      slots: o.measured.slots.length,
      sand,
      groundAt: groundHeight,
      bodyHeight: LAW.natural.movement.bodyHeightMeters,
      loose,
      instances: o.instances?.length ?? 1,
      others: placed.objects.filter((_, j) => j !== k).map((p) => p.bounds),
    });
    if (mode === "check" && !sand && !o.cave && !context.caveContext?.caves.some(c => overlaps(o.bounds, footprint(c.cave)))) {
      const marks = inspected.get(o.call)?.feature.faces;
      const mesh = o.mesh && evaluated.get(o.mesh)?.mesh;
      const advice = marks ? reviewAccess(marks, groundHeight) : mesh && reviewUnmarked(mesh, o, law);
      if (advice) review.push(advice);
    }
    return {
      call: o.call,
      name: o.name,
      triangles: o.measured.triangles,
      renderedTriangles: o.renderedTriangles,
      bounds: o.bounds,
      review,
      ...(mode === "commit" ? { link: o.cave
        ? `/?start=${o.position[0]},${o.position[2] + CELL / 2},${o.position[0]},${o.position[2]}`
        : standLink(o.bounds, o.rotation, groundHeight).path } : {}),
    };
  });
  const floors = placed.objects.flatMap(o => {
    const walkable = inspected.get(o.call)?.feature.faces;
    return !o.motion && walkable?.length ? [{ id: `draft:${o.call}`, name: o.name, call: o.call, walkable, bounds: o.bounds }] : [];
  });
  if (mode === "check" && floors.length) {
    const nearby = await ctx.runQuery(internal.builds.nearbyFloors, {
      boxes: floors.map(o => o.bounds),
      exclude: calls.flatMap(c => c.hook === "object.remove" || (c.hook === "object.revise" && (c.walkable || c.route)) ? [c.object] : []),
    });
    const joins = reviewJoins([...floors, ...nearby.floors], LAW.natural.movement, groundHeight);
    for (const report of objectsSummary) {
      const warning = joins.warnings.get(report.call);
      if (warning) report.review.push(warning);
    }
    if (nearby.limited || joins.limited) objectsSummary.find(o => o.call === floors[0]!.call)!.review.push(
      "Only a sample of possible walkable joins was checked. Test every connection in both directions.");
  }
  const link = objectsSummary[0]?.link;

  if (mode === "commit" && sand) {
    const o = placed.objects[0]!;
    const landed = await ctx.runMutation(internal.sand.land, {
      ...who(actor),
      name: o.name,
      position: o.position,
      rotation: o.rotation,
      scale: o.scale,
      mesh: stored[o.mesh!]!,
      materials: o.materials,
      bounds: o.bounds,
      ...(agent.model ? { model: agent.model } : {}),
      ...(reuse ? { reuse } : {}),
    });
    if (!landed.ok && "stale" in landed) return await runPlan(ctx, actor, plan, mode, { reuse: false });
    if (!landed.ok) {
      return { ok: false, mode, refusals: [{ call: o.call, hook: "object.place", code: landed.code, message: landed.message, law: "LAWS/civil/sand.md" }], meshes };
    }
    kept = true;
    return { ok: true, mode, meshes, objects: objectsSummary, ...(link ? { link } : {}), renderedTriangles: placed.renderedTriangles, sand: { id: landed.id, expiresAt: landed.expiresAt } };
  }

  if (mode === "commit" && actor.citizen) {
    const landed = await ctx.runMutation(internal.builds.land, {
      repair,
      citizen: actor.citizen,
      planHash: hash,
      ...(actor.key ? { key: actor.key } : {}),
      ...(actor.keyName ? { keyName: actor.keyName } : {}),
      calls,
      meshes: stored,
      materials: Object.fromEntries(materials),
      ...(agent.model ? { agent: { model: agent.model, ...(agent.harness ? { harness: agent.harness } : {}) } } : {}),
      ...(reuse ? { reuse } : {}),
    });
    if (!landed.ok && landed.stale) return await runPlan(ctx, actor, plan, mode, { reuse: false });
    if (!landed.ok) return { ok: false, mode, refusals: landed.refusals, meshes };
    kept = true;
    return { ok: true, mode, meshes, objects: objectsSummary, ...(link ? { link } : {}), renderedTriangles: placed.renderedTriangles, event: { id: landed.event, seq: landed.seq, objects: landed.objects } };
  }

  // A dry run: preview pictures, and a draft its maker can draw.
  const draftObjects = [];
  for (const o of placed.objects) {
    const meshId = o.mesh;
    const previewFiles: Record<string, Id<"_storage">> = {};
    const review = inspected.get(o.call);
    const prior = (review || o.motion) ? context.revisions.find(r => r.id === o.object) : undefined;
    if (review) files.push((previewFiles[review.feature.kind] = await store(ctx, review.png, "image/png")));
    if (o.cave) files.push((previewFiles.section = await store(ctx, caveSection(o.cave), "image/png")));
    if (o.motion) files.push((previewFiles.lap = await store(ctx, lapPreview(o.motion), "image/png")));
    if (meshId) {
      // Previews share what is left of the plan's sandbox time; without time left, the draft has no pictures.
      const left = Math.min(law.sandboxTimeMs, deadline - Date.now());
      // A plain grey person stands beside it in the front, right and iso views, for scale (pictures only).
      const e = evaluated.get(meshId)!;
      const m = measured.get(meshId)!;
      const fig = figureFor(m.min, m.max, o.scale, LAW.natural.movement.bodyHeightMeters);
      const colors: Record<string, [number, number, number]> = { [FIGURE_SLOT]: FIGURE_GREY };
      for (const [slot, g] of Object.entries(o.materials ?? {})) colors[slot] = previewColor(g);
      const figure = fig ? { glb: writeGlb(mergeMeshes(e.mesh, fig), meshId, colors), views: FIGURE_VIEWS } : undefined;
      const pics = left >= 200 ? await renderPreviews(glbs[meshId]!, PREVIEW_VIEWS, PREVIEW_SIZE, { timeMs: left, memoryMb: law.sandboxMemoryMb }, figure) : { ok: false as const, error: "no time left" };
      if (pics.ok) for (const [view, png] of Object.entries(pics.pictures)) files.push((previewFiles[view] = await store(ctx, png, "image/png")));
    }
    draftObjects.push({
      ...(addition ? { addition } : {}),
      ...(o.cave ? { cave: o.cave } : {}),
      kind: o.kind,
      object: o.object ?? null,
      name: o.name,
      glb: meshId ? stored[meshId]!.glb : prior?.glb ?? null,
      ...(review ? { feature: review.feature, version: prior?.version ?? null } : {}),
      ...(o.motion ? { motion: o.motion, version: prior?.version ?? null } : {}),
      previewFiles,
      triangles: o.measured.triangles,
      slots: o.measured.slots,
      materials: o.materials,
      position: o.position,
      rotation: o.rotation,
      scale: o.scale,
      instances: o.instances,
      plaque: o.plaque,
      bounds: o.bounds,
    });
  }
  const saved = await ctx.runMutation(internal.builds.saveDraft, {
    ...(repair ? { repair } : {}),
    ...who(actor),
    objects: draftObjects,
    removals: placed.removals,
    files,
    planHash: hash,
    meshes: { reports: keptReports(meshes), stored, loose: Object.fromEntries(looseByMesh) },
  });
  kept = true; // the draft owns its files now, and drops them when it expires
  const view = await ctx.runQuery(internal.builds.draftFor, { id: saved.id, ...(actor.visitorKey ? { visitorKey: actor.visitorKey } : { citizen: actor.citizen }) });
  const previews: Record<string, Record<string, string | null>> = {};
  view?.objects.forEach((o, k) => (previews[`${k}:${o.name}`] = o.previews));
  return {
    ok: true,
    mode,
    meshes,
    objects: objectsSummary,
    renderedTriangles: placed.renderedTriangles,
    draft: { id: saved.id, expiresAt: saved.expiresAt, previews },
  };
  } catch (err) {
    if (err instanceof ConvexError) {
      const d = err.data as { code?: string; message?: string };
      return { ok: false, mode, refusals: [{ call: null, hook: null, code: d.code ?? "REFUSED", message: d.message ?? "The world refused this plan.", law: "LAWS/natural/building.md" }], meshes };
    }
    throw err;
  } finally {
    if (!kept && files.length) await ctx.runMutation(internal.builds.dropFiles, { files }).catch(() => undefined);
  }
}

function who(actor: Actor): { citizen?: Id<"citizens">; key?: Id<"agentKeys">; visitorKey?: Id<"visitorKeys"> } {
  if (actor.visitorKey) return { visitorKey: actor.visitorKey };
  return { citizen: actor.citizen, ...(actor.key ? { key: actor.key } : {}) };
}

/** The one entry point, as an internal action (HTTP routes and the sovereign's CLI call this). */
/** The share card's picture: the iso view on a clear background, big enough for a 1200x630 card. */
const CARD_VIEW = "iso";
const CARD_SIZE = 768;
/** Past this many triangles, use the island rather than a partial drawing. */
const CARD_MOST_TRIANGLES = 400_000;

/**
 * A landed build's share link (LAWS/natural/building.md, "Share links"): draw
 * the first thing it placed (or revised), keep the picture, and answer the
 * link, the card and a line to post. Anything that goes wrong leaves the
 * build as it landed: a card without a picture shows the island, and a link
 * that could not be made is left out of the answer.
 */
async function withShare(ctx: ActionCtx, result: RunResult, plan: unknown, called: string | null): Promise<RunResult> {
  if (!result.ok || result.mode !== "commit") return result;
  try {
    const target: { object?: Id<"objects">; sand?: Id<"sandBuilds"> } | null = result.sand
      ? { sand: result.sand.id as Id<"sandBuilds"> }
      : (() => {
          const placed = result.event?.objects[0];
          if (placed) return { object: placed as Id<"objects"> };
          const calls = (plan as { calls?: { hook?: unknown; object?: unknown }[] }).calls ?? [];
          const revised = calls.find((c) => c?.hook === "object.revise" && typeof c.object === "string")?.object as string | undefined;
          return revised ? { object: revised as Id<"objects"> } : null;
        })();
    if (!target) return result;
    let picture: Id<"_storage"> | undefined;
    try {
      const src = await ctx.runQuery(internal.share.source, target);
      const blob = src && src.triangles * Math.max(1, src.instances.length) <= CARD_MOST_TRIANGLES ? await ctx.storage.get(src.glb) : null;
      if (src && blob) {
        let glb: Uint8Array = new Uint8Array(await blob.arrayBuffer());
        if (src.instances.length > 0) {
          const colors: Record<string, [number, number, number]> = {};
          for (const [slot, g] of Object.entries(src.materials)) colors[slot] = previewColor(g as MaterialGraph);
          glb = writeGlb(withCopies(readGlb(glb), src.instances as Record<string, unknown>[]), "card", colors);
        }
        const law = LAW.natural.building;
        const pics = await renderPreviews(glb, [CARD_VIEW], CARD_SIZE, { timeMs: law.sandboxTimeMs, memoryMb: law.sandboxMemoryMb }, undefined, true);
        const png = pics.ok ? pics.pictures[CARD_VIEW] : undefined;
        if (png) picture = await store(ctx, png, "image/png");
      }
    } catch (e) {
      console.warn("share card picture", e);
    }
    const kept = await ctx.runMutation(internal.share.keep, {
      ...target,
      ...(result.event ? { version: result.event.id as Id<"events"> } : {}),
      ...(picture ? { picture } : {}),
      ...(called && !result.sand ? { called } : {}),
    });
    if (!kept) {
      if (picture) await ctx.runMutation(internal.builds.dropFiles, { files: [picture] });
      return result;
    }
    const path = sharePath(kept.ref);
    const url = `${siteOrigin()}${path}`;
    return {
      ...result,
      share: { url, picture: `${url}/opengraph-image`, text: shareText({ sand: "sand" in kept.ref, name: kept.name, called }, url, LAW.civil.sand.lifetimeHours) },
    };
  } catch (e) {
    console.warn("share link", e);
    return result;
  }
}

export const run = internalAction({
  args: {
    citizen: v.optional(v.id("citizens")),
    key: v.optional(v.id("agentKeys")),
    keyName: v.optional(v.string()),
    visitorKey: v.optional(v.id("visitorKeys")),
    plan: v.any(),
    mode: v.union(v.literal("check"), v.literal("commit")),
    /** What the agent asked to be called, already checked (src/hooks/agent.ts agentName): for the share page's credit. */
    called: v.optional(v.string()),
  },
  handler: async (ctx, { citizen, key, keyName, visitorKey, plan, mode, called }): Promise<RunResult> => {
    await locateSculta();
    if (visitorKey) {
      const result = await runPlan(ctx, { visitorKey }, plan, mode);
      if (result.ok) return await withShare(ctx, result, plan, called ?? null);
      // Every visitor refusal carries, beside its own reasons, what citizenship is for.
      return { ...result, beyondSand: `${LAW.civil.sand.needsCitizenship}.`, refusals: result.refusals.map((r) => ({ ...r, law: r.law ?? "LAWS/civil/sand.md" })) };
    }
    if (!citizen) throw new Error("A plan needs a citizen or a visitor key.");
    if (mode === "check" && key) return await paidCheck(ctx, { citizen, key, ...(keyName ? { keyName } : {}) }, plan);
    return await withShare(ctx, await runPlan(ctx, { citizen, ...(key ? { key } : {}), ...(keyName ? { keyName } : {}) }, plan, mode), plan, called ?? null);
  },
});

/**
 * Runs a citizen's waiting plans now that balance has arrived, oldest first,
 * each only while the balance could pay for the longest a check may run.
 * Scheduled by convex/tokens.ts whenever a balance is raised.
 */
export const runWaiting = internalAction({
  args: { citizen: v.id("citizens") },
  handler: async (ctx, { citizen }): Promise<number> => {
    await locateSculta();
    let ran = 0;
    // Each plan gets its tries, and one dropped plan costs a turn: room for all of them.
    for (let i = 0; i < LAW.civil.agents.maxWaitingChecksPerCitizen * (WAITING_TRIES + 1); i++) {
      const next = await ctx.runMutation(internal.checks.claimNext, { citizen });
      if (!next) break;
      const blob = await ctx.storage.get(next.plan);
      if (!blob) {
        // Its file is gone: it can never run, so it stops holding up the plans behind it.
        await ctx.runMutation(internal.checks.drop, { id: next.id });
        continue;
      }
      try {
        const plan = JSON.parse(await blob.text()) as unknown;
        const started = Date.now();
        const result = await runPlan(ctx, { citizen, key: next.key, keyName: next.keyName }, plan, "check");
        const ms = Date.now() - started;
        const draftEnds = result.ok && result.draft ? result.draft.expiresAt : Date.now() + LAW.natural.building.draftLifetimeMinutes * 60_000;
        const stored = await ctx.storage.store(new Blob([JSON.stringify(result)], { type: "application/json" }));
        await ctx.runMutation(internal.checks.finish, { id: next.id, ms, result: stored, resultUntil: draftEnds });
        ran += 1;
      } catch (e) {
        // A failing plan never blocks the queue: it waits again until its last try, then keeps a plain failed answer.
        console.error(`A waiting plan failed its check (try ${next.attempts}):`, e instanceof Error ? e.message : String(e));
        const failed = await ctx.storage.store(new Blob([JSON.stringify(failedAnswer())], { type: "application/json" }));
        await ctx.runMutation(internal.checks.fail, { id: next.id, failed });
      }
    }
    return ran;
  },
});
