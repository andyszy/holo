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
import { writeGlb, readGlb } from "../src/server/glb";
import { runJsRecipe } from "../src/server/jsRecipe";
import { renderPreviews, runScultaRecipe, setScultaLocation } from "../src/server/sculta";
import { type MeshData, meshProblem, meshStats } from "../src/hooks/mesh";
import { plainError } from "../src/server/plainError";
import { type MaterialGraph, previewColor } from "../src/hooks/materials";
import { type MeasuredMesh, checkPlacements } from "../src/hooks/placement";
import { type HookCall, type Refusal, type Vec3, checkPlanShape, lawKey } from "../src/hooks/plan";
import { checkSandCalls, checkSandObjects } from "../src/hooks/sand";
import { groundHeight } from "../src/hooks/terrain";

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

export type RunResult =
  | {
      ok: true;
      mode: "check" | "commit";
      meshes: MeshReport[];
      objects: { call: number; name: string; triangles: number; renderedTriangles: number; bounds: { min: Vec3; max: Vec3 } }[];
      renderedTriangles: number;
      draft?: { id: string; expiresAt: number; previews: Record<string, Record<string, string | null>> };
      event?: { id: string; seq: number; objects: string[] };
      /** A sand build: not an event; it washes away at expiresAt. */
      sand?: { id: string; expiresAt: number };
    }
  | { ok: false; mode: "check" | "commit"; refusals: Refusal[]; meshes: MeshReport[]; /** For a visitor: what citizenship is for. */ beyondSand?: string };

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

export async function runPlan(ctx: ActionCtx, actor: Actor, plan: unknown, mode: "check" | "commit"): Promise<RunResult> {
  const law = LAW.natural.building;
  const visitor = actor.visitorKey !== undefined;
  // Visitors build only sand; a citizen builds sand by saying so ({"sand": true, "calls": [...]}).
  const sand = visitor || (plan !== null && typeof plan === "object" && (plan as { sand?: unknown }).sand === true);
  const shape = checkPlanShape(plan, law);
  const meshes: MeshReport[] = [];
  if (shape.refusals.length) return { ok: false, mode, refusals: shape.refusals, meshes };
  const calls = (plan as { calls: HookCall[] }).calls;
  if (sand) {
    const pre = checkSandCalls(calls, LAW.civil.sand, visitor);
    if (pre.length) return { ok: false, mode, refusals: pre, meshes };
  }

  // Evaluate every recipe from source, in its sandbox.
  const refusals: Refusal[] = [];
  const evaluated = new Map<string, { mesh: MeshData; language: "sculta" | "js"; source: string }>();
  const measured = new Map<string, MeasuredMesh>();
  // One time budget for all of a plan's recipes together (LAWS/natural/building.md#plan_sandbox_time_ms).
  const deadline = Date.now() + law.planSandboxTimeMs;
  for (const [id, recipe] of shape.recipes) {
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
    if (stats.triangles === 0) refusals.push({ call: recipe.call, hook: "mesh.fromRecipe", code: "EMPTY_MESH", message: `Mesh "${id}" has no triangles.` });
    if (stats.triangles > law.maxTrianglesPerObject) {
      refusals.push({
        call: recipe.call,
        hook: "mesh.fromRecipe",
        code: "TOO_MANY_TRIANGLES",
        message: `Mesh "${id}" has ${stats.triangles} triangles; the law allows ${law.maxTrianglesPerObject} per mesh (repeat it with instances instead).`,
        law: lawKey("max_triangles_per_object"),
        details: { triangles: stats.triangles, limit: law.maxTrianglesPerObject },
      });
    }
    if (glb.byteLength > law.maxMeshBytes) {
      refusals.push({
        call: recipe.call,
        hook: "mesh.fromRecipe",
        code: "MESH_TOO_BIG",
        message: `Mesh "${id}" is ${glb.byteLength} bytes stored; the law allows ${law.maxMeshBytes}.`,
        law: lawKey("max_mesh_bytes"),
        details: { bytes: glb.byteLength, limit: law.maxMeshBytes },
      });
    }
    evaluated.set(id, { mesh: r.mesh, language: recipe.language, source: recipe.source });
    measured.set(id, { triangles: stats.triangles, bytes: glb.byteLength, min: stats.min, max: stats.max, slots: report.slots! });
  }

  // Check every placement against the law and the world as it is.
  const objectIds = calls.flatMap((c) => (c.hook === "object.revise" || c.hook === "object.remove" ? [c.object] : []));
  const context = actor.citizen && !sand
    ? await ctx.runQuery(internal.builds.context, { citizen: actor.citizen, ...(actor.key ? { key: actor.key } : {}), objectIds })
    : { authorName: "", site: null, existing: [], handlesTaken: [] };
  const materials = new Map<string, MaterialGraph>([...shape.materials].map(([id, m]) => [id, m.graph]));
  const placed = checkPlacements({
    calls,
    meshes: measured,
    materials,
    authorName: context.authorName,
    site: context.site,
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
    refusals.push(...checkSandObjects(placed.objects, groundHeight, sandContext.otherSites, LAW.civil.sand, visitor));
  }
  if (refusals.length) return { ok: false, mode, refusals, meshes };

  // Store each used mesh as a GLB beside its recipe source.
  const used = new Set(placed.objects.flatMap((o) => (o.mesh ? [o.mesh] : [])));
  const files: Id<"_storage">[] = [];
  const stored: Record<string, ObjectMesh> = {};
  const glbs: Record<string, Uint8Array> = {};
  // From here on, any failure (a refusal thrown inside appendEvent, a document over the size limit, a crash)
  // drops every file this plan stored before it rethrows or refuses.
  let kept = false;
  try {
    for (const id of used) {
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

  const objectsSummary = placed.objects.map((o) => ({
    call: o.call,
    name: o.name,
    triangles: o.measured.triangles,
    renderedTriangles: o.renderedTriangles,
    bounds: o.bounds,
  }));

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
    });
    if (!landed.ok) {
      return { ok: false, mode, refusals: [{ call: o.call, hook: "object.place", code: "IN_SITE", message: landed.message, law: "LAWS/civil/sand.md" }], meshes };
    }
    kept = true;
    return { ok: true, mode, meshes, objects: objectsSummary, renderedTriangles: placed.renderedTriangles, sand: { id: landed.id, expiresAt: landed.expiresAt } };
  }

  if (mode === "commit" && actor.citizen) {
    const landed = await ctx.runMutation(internal.builds.land, {
      citizen: actor.citizen,
      ...(actor.key ? { key: actor.key } : {}),
      ...(actor.keyName ? { keyName: actor.keyName } : {}),
      calls,
      meshes: stored,
      materials: Object.fromEntries(materials),
    });
    if (!landed.ok) return { ok: false, mode, refusals: landed.refusals, meshes };
    kept = true;
    return { ok: true, mode, meshes, objects: objectsSummary, renderedTriangles: placed.renderedTriangles, event: { id: landed.event, seq: landed.seq, objects: landed.objects } };
  }

  // A dry run: preview pictures, and a draft its maker can draw.
  const draftObjects = [];
  for (const o of placed.objects) {
    const meshId = o.mesh;
    const previewFiles: Record<string, Id<"_storage">> = {};
    if (meshId) {
      // Previews share what is left of the plan's sandbox time; without time left, the draft has no pictures.
      const left = Math.min(law.sandboxTimeMs, deadline - Date.now());
      const pics = left >= 200 ? await renderPreviews(glbs[meshId]!, PREVIEW_VIEWS, 384, { timeMs: left, memoryMb: law.sandboxMemoryMb }) : { ok: false as const, error: "no time left" };
      if (pics.ok) for (const [view, png] of Object.entries(pics.pictures)) files.push((previewFiles[view] = await store(ctx, png, "image/png")));
    }
    draftObjects.push({
      kind: o.kind,
      object: o.object ?? null,
      name: o.name,
      glb: meshId ? stored[meshId]!.glb : null,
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
    ...who(actor),
    objects: draftObjects,
    removals: placed.removals,
    files,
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
export const run = internalAction({
  args: {
    citizen: v.optional(v.id("citizens")),
    key: v.optional(v.id("agentKeys")),
    keyName: v.optional(v.string()),
    visitorKey: v.optional(v.id("visitorKeys")),
    plan: v.any(),
    mode: v.union(v.literal("check"), v.literal("commit")),
  },
  handler: async (ctx, { citizen, key, keyName, visitorKey, plan, mode }): Promise<RunResult> => {
    await locateSculta();
    if (visitorKey) {
      const result = await runPlan(ctx, { visitorKey }, plan, mode);
      if (result.ok) return result;
      // Every visitor refusal carries, beside its own reasons, what citizenship is for.
      return { ...result, beyondSand: `${LAW.civil.sand.needsCitizenship}.`, refusals: result.refusals.map((r) => ({ ...r, law: r.law ?? "LAWS/civil/sand.md" })) };
    }
    if (!citizen) throw new Error("A plan needs a citizen or a visitor key.");
    return await runPlan(ctx, { citizen, ...(key ? { key } : {}), ...(keyName ? { keyName } : {}) }, plan, mode);
  },
});
