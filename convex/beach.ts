/** Choosing a sand site inside the claim transaction. */
import type { Doc } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { LAW } from "./law";
import { buildEnvelope, lowestGround, type Site } from "../src/hooks/placement";
import { type Vec3, worldBounds } from "../src/hooks/plan";
import { boxMeetsCircle } from "../src/hooks/sand";
import { groundHeight } from "../src/hooks/terrain";

const sand = LAW.civil.sand;
const BEARINGS = 97;
const BEARING_STRIDE = 37;
const INNER_METERS = 30;
const OUTER_METERS = 90;
const STEP_METERS = 0.5;
const MAX_TERRAIN_SAMPLES = 16_384;
const MAX_OBJECT_READS = 1024;
const MAX_OBJECT_BYTES = 6 * 1024 * 1024;
const MAX_SAND_READS = sand.maxSandBuilds + 1;
const OBJECT_GAP_METERS = 4;

export function inWorld({ x, z, radius }: Site) {
  return Math.hypot(x, z) + radius <= LAW.natural.movement.worldRadiusMeters;
}

export function protectedOverlap({ x, z, radius }: Site, keeperFor?: (typeof LAW.civil.protected)[number]) {
  return LAW.civil.protected.find((p) => p !== keeperFor && Math.hypot(x - p.center[0], z - p.center[1]) < radius + p.keepClearMeters);
}

export function siteOverlap({ x, z, radius }: Site, sites: Doc<"sites">[]) {
  return sites.find((s) => Math.hypot(x - s.x, z - s.z) < radius + s.radius);
}

function onBeach(low: number, high: number) {
  return low >= sand.waterlineMeters && high <= sand.beachHighestMeters;
}

function flatBeach(low: number, high: number) {
  return onBeach(low, high) && high - low <= sand.restToleranceMeters;
}

/** The visitor claim's centre and two rings. Hand-picked sites may slope. */
export function siteGround({ x, z, radius }: Site, groundAt = groundHeight) {
  let low = groundAt(x, z);
  let high = low;
  for (const ring of [0.5, 1]) {
    for (let k = 0; k < 16; k++) {
      const y = groundAt(x + Math.cos((k * Math.PI) / 8) * radius * ring, z + Math.sin((k * Math.PI) / 8) * radius * ring);
      low = Math.min(low, y);
      high = Math.max(high, y);
    }
  }
  return { low, high, beach: onBeach(low, high) };
}

export function obstacle(o: Doc<"objects">) {
  const mesh = o.mesh;
  if (!mesh) return bounds(o);
  return buildEnvelope({ ...mesh, min: mesh.min as Vec3, max: mesh.max as Vec3 }, {
    position: [o.position.x, o.position.y, o.position.z],
    rotation: o.rotation as Vec3 | undefined, scale: o.scale, instances: o.instances,
  }, o.plaque ?? null, o.materials ?? {}).bounds;
}

export function bounds(o: Doc<"objects"> | Doc<"sandBuilds">) {
  const position: Vec3 = [o.position.x, o.position.y, o.position.z];
  if (!o.mesh) return { position, min: position, max: position };
  const box = worldBounds(o.mesh.min as Vec3, o.mesh.max as Vec3, {
    position,
    rotation: o.rotation as Vec3 | undefined,
    scale: o.scale,
    instances: "instances" in o ? o.instances : undefined,
  });
  return { position, ...box };
}

async function standing(ctx: MutationCtx, now: number) {
  // There is no spatial index. An incomplete view cannot prove a spot is clear.
  const objects = await ctx.db.query("objects").withIndex("by_reality", (q) => q.eq("reality", "main"))
    .paginate({ cursor: null, numItems: MAX_OBJECT_READS, maximumRowsRead: MAX_OBJECT_READS, maximumBytesRead: MAX_OBJECT_BYTES });
  if (!objects.isDone) return null;
  const builds = await ctx.db.query("sandBuilds").withIndex("by_reality", (q) => q.eq("reality", "main")).take(MAX_SAND_READS);
  if (builds.length === MAX_SAND_READS) return null;
  return [
    ...objects.page.filter((o) => !o.hiddenBy && !o.removedBy && o.visibility === "public").map(bounds),
    ...builds.filter((o) => o.expiresAt > now).map(bounds),
  ];
}

export async function findBeach(ctx: MutationCtx, live: Doc<"sites">[], now: number, radiusAt: (x: number, z: number) => number) {
  const objects = await standing(ctx, now);
  if (!objects) return null;
  let samples = 0;
  const sample = (x: number, z: number) => {
    if (samples >= MAX_TERRAIN_SAMPLES) return NaN;
    samples++;
    return groundHeight(x, z);
  };

  // Start on a different spoke each millisecond. The stride visits every bearing once.
  for (let i = 0; i < BEARINGS; i++) {
    const angle = (((now + i * BEARING_STRIDE) % BEARINGS) * 2 * Math.PI) / BEARINGS;
    const dx = Math.cos(angle), dz = Math.sin(angle);
    for (let d = OUTER_METERS; d >= INNER_METERS; d -= STEP_METERS) {
      if (samples >= MAX_TERRAIN_SAMPLES) return null;
      const x = dx * d, z = dz * d;
      const y = sample(x, z);
      if (!onBeach(y, y)) continue;
      const radius = radiusAt(x, z);
      const site = { x, z, radius };
      if (!inWorld(site) || protectedOverlap(site) || siteOverlap(site, live)) continue;

      // Sand is measured on a world-aligned box. Its corners can reach past the site's circle.
      const half = Math.min(radius, sand.maxAcrossMeters / 2);
      const min: Vec3 = [x - half, 0, z - half], max: Vec3 = [x + half, 0, z + half];
      if (live.some((s) => boxMeetsCircle(min, max, s))) continue;
      if (LAW.civil.protected.some((p) => boxMeetsCircle(min, max, { x: p.center[0], z: p.center[1], radius: p.keepClearMeters }))) continue;
      const clearance = { x, z, radius: Math.max(radius, Math.SQRT2 * half) + OBJECT_GAP_METERS };
      // /objects measures from the origin, which an offset mesh can leave outside its box.
      if (objects.some((o) => boxMeetsCircle(o.min, o.max, clearance) || boxMeetsCircle(o.position, o.position, clearance))) continue;

      // Reject steep ground at the grid corners before spending samples on the rings and full grid.
      const corners = [sample(min[0], min[2]), sample(max[0], max[2]), sample(min[0], max[2]), sample(max[0], min[2])];
      if (!flatBeach(Math.min(...corners), Math.max(...corners))) continue;
      // The whole site must be on the beach. Only the build's footprint must be flat.
      if (!siteGround(site, sample).beach) continue;
      let high = -Infinity;
      const groundY = lowestGround((a, b) => {
        const h = sample(a, b);
        high = Math.max(high, h);
        return h;
      }, min, max);
      if (flatBeach(groundY, high)) return { ...site, groundY };
    }
  }
  return null;
}
