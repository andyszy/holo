/**
 * The Genesis island: an eroded volcanic island from seeded noise. Its outline
 * wanders into bays and headlands, radial ridges and gullies run down from the
 * peak, a reef shelf keeps the water shallow and turquoise near the shore, and
 * a beach eases into the sea.
 *
 * Shading is baked per vertex on the CPU from the height grid (ambient occlusion
 * from the horizon in eight directions, and how much a point sits in a gully or
 * on a crest), then read by a TSL material that mixes sand, wet sand, grass,
 * scrub and rock by height, slope and those baked terms.
 */
import { BufferAttribute, BufferGeometry, Mesh } from "three";
import {
  attribute,
  color,
  float,
  mix,
  mx_cell_noise_float,
  mx_fractal_noise_float,
  mx_noise_float,
  normalViewGeometry,
  normalWorldGeometry,
  positionView,
  positionViewDirection,
  positionWorld,
  smoothstep,
  step,
  vec2,
  vec3,
} from "three/tsl";
import { MeshStandardNodeMaterial, type Node, PhysicalLightingModel } from "three/webgpu";

import { swashNode, wetting } from "./ocean/swashNode";
import { Noise2D } from "./prng";
import { key } from "../hooks/caves";

/** Half the width of the terrain patch, in meters. */
export const TERRAIN_HALF_SIZE = 140;
/** Depth of the open sea floor, in meters below sea level. */
export const SEA_FLOOR = -16;
/**
 * The island is small, at human scale: about 140 m across at its widest and
 * 14 m high. The shape is designed on a larger plan (radius 125 "plan units")
 * and scaled: SCALE turns plan units into metres across, LIFT turns plan heights
 * into metres up.
 */
const ISLAND_RADIUS = 125;
const PEAK_HEIGHT = 46;
const SCALE = 0.47;
const LIFT = 0.41;

/**
 * The world's centre: the site of the great monkeypod tree (built later through
 * the building hooks). A near-level grassy terrace 4.6 m above the sea on the
 * south flank, about 20 m back from the swash, with the sea in view to the south.
 * Everyone arrives under its canopy.
 */
export const MONKEYPOD_SITE = { x: 8, z: 37, groundY: 4.7, canopyRadius: 17.5 } as const;
/** Height the terrace is levelled toward; the ground keeps a little roll, so the trunk stands at groundY. */
const TERRACE_LEVEL = 4.6;
/** Radius of the level part of the terrace, and of its feathered edge. */
const TERRACE_FLAT = 19;
const TERRACE_EDGE = 30;

const sstep = (a: number, b: number, x: number) => {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
};

export class IslandShape {
  private readonly noise: Noise2D;
  private readonly warp: Noise2D;
  private readonly coast: Noise2D;

  constructor(seed: number) {
    this.noise = new Noise2D(seed);
    this.warp = new Noise2D(seed ^ 0x9e3779b9);
    this.coast = new Noise2D(seed ^ 0x51ed270b);
  }

  /** Ground height in meters at world (x, z). Sea level is 0. */
  heightAt(xm: number, zm: number): number {
    // Work on the plan, in plan units.
    const x = xm / SCALE;
    const z = zm / SCALE;
    // Warp the plane so ridges and the coastline wander.
    const wx = x + this.warp.fbm(x * 0.007 + 3.1, z * 0.007 - 7.7, 3) * 34;
    const wz = z + this.warp.fbm(x * 0.007 - 4.2, z * 0.007 + 1.3, 3) * 34;
    const r = Math.hypot(wx, wz);
    const theta = Math.atan2(wz, wx);
    // Bays and headlands: the radius of the coast changes with direction.
    const ca = Math.cos(theta);
    const sa = Math.sin(theta);
    const lobes = this.coast.fbm(ca * 1.3 + 5, sa * 1.3 - 2, 4) * 0.34 + 0.06 * Math.sin(theta * 3 + 1.2);
    const radius = ISLAND_RADIUS * (1 + lobes);
    const d = r / radius;

    // Volcanic profile: concave flanks rising to a summit a little off centre.
    const core = Math.max(0, 1 - d);
    const cone = Math.pow(core, 1.45) - 0.3 * Math.pow(core, 5);
    // Radial ridges and gullies, as rain cuts a volcano.
    const ridgeWarp = this.noise.fbm(x * 0.02 + 9, z * 0.02 - 4, 3) * 1.6;
    const rib = Math.abs(Math.sin(theta * 7 + ridgeWarp + r * 0.012));
    const ribs = (rib - 0.62) * sstep(0.05, 0.35, core) * sstep(1.0, 0.55, core);
    // Ridged detail and scree.
    const ridged = 1 - Math.abs(this.noise.fbm(x * 0.018, z * 0.018, 4));
    const fine = this.noise.fbm(x * 0.07 + 17, z * 0.07 - 5, 3);
    let h = PEAK_HEIGHT * cone * (0.82 + 0.18 * ridged * ridged) + ribs * 7.5 * (0.6 + 0.4 * ridged);
    h += fine * 1.65 * sstep(0.05, 0.25, core);
    h = h * LIFT + 0.5; // the land meets the sea with a little height to spare

    // Reef shelf: wading-depth water out to ~15 m, then the drop-off.
    const out = Math.max(0, d - 1) * radius * SCALE; // metres beyond the coast
    const shelf = -0.25 - out * 0.07 - this.noise.fbm(x * 0.03, z * 0.03, 2) * 0.4;
    const drop = SEA_FLOOR * sstep(14, 46, out + this.coast.fbm(x * 0.01, z * 0.01, 2) * 10);
    const sea = Math.min(shelf, 0) + drop * 0.85;
    // Blend across the waterline so the beach slopes gently into the shelf.
    const blend = sstep(0.93, 1.05, d);
    h = (1 - blend) * h + blend * sea;

    // Keep the shallow shelf and zero crossing, but steepen the upper beach.
    const easing = 0.7 - 0.34 * sstep(0, 1.6, h);
    h -= easing * h * Math.exp(-(h * h) / 6);

    // Level the monkeypod terrace, keeping a little of the ground's own roll,
    // and leave the beach below it alone (a grassy bank drops to the sand).
    const site = MONKEYPOD_SITE;
    const ds = Math.hypot(xm - site.x, zm - site.z);
    if (ds < TERRACE_EDGE) {
      const w = sstep(TERRACE_EDGE, TERRACE_FLAT, ds) * Math.max(sstep(TERRACE_FLAT + 4, TERRACE_FLAT - 6, ds), sstep(0.9, 2.6, h));
      const level = TERRACE_LEVEL + (h - TERRACE_LEVEL) * 0.1 + fine * 0.12;
      h += (level - h) * w;
    }
    return Math.max(h, SEA_FLOOR);
  }
}

/** Bake heights, normals, ambient occlusion and crease into one geometry. */
function buildGeometry(shape: IslandShape, segments: number, holes?: Set<string>): BufferGeometry {
  const verts = segments + 1;
  const size = TERRAIN_HALF_SIZE * 2;
  const cell = size / segments;
  const heights = new Float32Array(verts * verts);
  for (let j = 0; j < verts; j++) {
    for (let i = 0; i < verts; i++) {
      heights[j * verts + i] = shape.heightAt(-TERRAIN_HALF_SIZE + i * cell, -TERRAIN_HALF_SIZE + j * cell);
    }
  }
  const H = (i: number, j: number) =>
    heights[Math.min(verts - 1, Math.max(0, j)) * verts + Math.min(verts - 1, Math.max(0, i))]!;

  const positions = new Float32Array(verts * verts * 3);
  const ao = new Float32Array(verts * verts);
  const crease = new Float32Array(verts * verts);
  const dirs = Array.from({ length: 8 }, (_, k) => [Math.cos((k * Math.PI) / 4), Math.sin((k * Math.PI) / 4)] as const);
  const steps = [1, 2, 4, 7, 11, 17];
  for (let j = 0; j < verts; j++) {
    for (let i = 0; i < verts; i++) {
      const k = j * verts + i;
      const h0 = heights[k]!;
      positions[k * 3] = -TERRAIN_HALF_SIZE + i * cell;
      positions[k * 3 + 1] = h0;
      positions[k * 3 + 2] = -TERRAIN_HALF_SIZE + j * cell;
      // Horizon-based occlusion: how much sky each direction leaves open.
      let open = 0;
      for (const [dx, dz] of dirs) {
        let maxSlope = 0;
        for (const s of steps) {
          const hs = H(Math.round(i + dx * s), Math.round(j + dz * s));
          maxSlope = Math.max(maxSlope, (Math.max(hs, 0) - Math.max(h0, 0)) / (s * cell));
        }
        open += 1 - Math.sin(Math.atan(maxSlope));
      }
      ao[k] = open / dirs.length;
      // Laplacian over a few cells: positive in gullies, negative on crests.
      const r = 3;
      const lap = (H(i - r, j) + H(i + r, j) + H(i, j - r) + H(i, j + r)) / 4 - h0;
      crease[k] = Math.max(-1, Math.min(1, lap / (0.35 * r * cell)));
    }
  }

  const indices = new Uint32Array(segments * segments * 6);
  let n = 0;
  for (let j = 0; j < segments; j++) {
    for (let i = 0; i < segments; i++) {
      const a = j * verts + i;
      if (holes?.size && holes.has(key(i - segments / 2, j - segments / 2))) continue;
      const b = a + 1;
      const c = a + verts;
      const d = c + 1;
      indices[n++] = a;
      indices[n++] = c;
      indices[n++] = b;
      indices[n++] = b;
      indices[n++] = c;
      indices[n++] = d;
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(positions, 3));
  geometry.setAttribute("ao", new BufferAttribute(ao, 1));
  geometry.setAttribute("crease", new BufferAttribute(crease, 1));
  geometry.setIndex(new BufferAttribute(indices.subarray(0, n), 1));
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}

// Tint only direct radiance, so the rim follows the light and its shadows.
class IslandLighting extends PhysicalLightingModel {
  override direct(...[input, builder]: Parameters<PhysicalLightingModel["direct"]>) {
    const edge = normalViewGeometry.dot(positionViewDirection).saturate().oneMinus().pow(3);
    const tint = vec3(0.14, 0.055, 0.005).mul(edge).add(1);
    super.direct({ ...input, lightColor: (input.lightColor as Node<"vec3">).mul(tint) }, builder);
  }
}

// Surface gradient in view space. Both relief and position are in metres,
// so retain the pixel lengths when converting screen derivatives to slopes.
function bumpNormal(relief: Node<"float">) {
  const dx = positionView.dFdx();
  const dy = positionView.dFdy();
  const n = normalViewGeometry;
  const u = dy.cross(n);
  const v = n.cross(dx);
  const det = dx.dot(u);
  const grad = u.mul(relief.dFdx()).add(v.mul(relief.dFdy())).mul(det.sign());
  return n.mul(det.abs().max(1e-10)).sub(grad).normalize();
}

function buildMaterial(): MeshStandardNodeMaterial {
  const material = new MeshStandardNodeMaterial();
  material.name = "Island";
  material.setupLightingModel = () => new IslandLighting();

  const p = positionWorld;
  const h = p.y;
  const ao = attribute<"float">("ao", "float");
  const crease = attribute<"float">("crease", "float");
  const gully = smoothstep(0.015, 0.38, crease);
  const crest = smoothstep(0.025, 0.32, crease.negate());

  // Metres per pixel also catches foreshortening along the beach.
  const pixel = positionView.dFdx().length().max(positionView.dFdy().length());
  const resolve = (size: number) => smoothstep(size * 0.16, size * 0.46, pixel).oneMinus();
  const patch = mx_fractal_noise_float(p.mul(0.042), 3, 2, 0.5, 1);
  const mottling = mx_noise_float(p.mul(0.32)).mul(resolve(3));
  // Share the same ground-space octaves between albedo, relief and coverage.
  // Use 2D noise for the fine scales on this single-valued heightfield.
  const along = p.xz.dot(vec2(-0.924, 0.383));
  const across = p.xz.dot(vec2(0.383, 0.924));
  const clumps = mx_noise_float(p.xz.mul(1.9)).mul(resolve(0.52));
  const tufts = mx_noise_float(vec2(along.mul(2.7), across.mul(8))).mul(resolve(0.125));
  const clods = mx_noise_float(p.xz.mul(21)).mul(resolve(0.048));
  const grit = mx_noise_float(p.xz.mul(69)).mul(resolve(0.0145));
  const grain = mx_noise_float(p.xz.mul(218)).mul(resolve(0.0046));
  const fines = grit.mul(0.31).add(grain.mul(0.55));

  // One displaced ellipse per selected 16 cm cell. Keep its entire feather
  // inside the cell so a single hash suffices, even at cell boundaries.
  const cell = vec2(along, across).mul(6.25);
  const id = mx_cell_noise_float(cell);
  const offset = id.mul(vec2(47, 113)).fract().mul(0.54).add(0.23);
  const local = cell.fract().sub(offset);
  const radius = id.mul(23).fract().mul(0.09).add(0.055);
  const distance = vec2(local.x, local.y.mul(id.mul(37).fract().add(1))).length()
    .add(grit.mul(0.023));
  const feather = pixel.mul(5).clamp(0.014, 0.055);
  const fleck = smoothstep(radius.sub(feather), radius.add(feather), distance)
    .oneMinus().mul(resolve(0.022));
  // Grit-sized flecks only: the real stones and shells are 3D (scatter.ts).
  const stone = fleck.mul(step(id, 0.07)).mul(0.6);
  const shell = fleck.mul(step(0.95, id)).mul(0.5);

  // The upper swash line follows local hollows. Sand the swash has just left
  // is dark and glossy, then drains toward damp; a fainter tide mark lingers
  // above the reach, and all of it fades back to pale sand under the water.
  const shore = h.add(mottling.mul(0.17)).add(clumps.mul(0.062)).add(tufts.mul(0.026));
  const wash = wetting(h.add(mottling.mul(0.05)).add(clumps.mul(0.016)), swashNode(p.xz), h.add(0.006));
  const submerged = smoothstep(-0.39, -0.24, h);
  const wet = submerged.mul(wash.reach.mul(wash.fresh(3.4).mul(0.62).add(0.38)).max(wash.sets.mul(0.32)));
  const damp = wet.max(smoothstep(0.2, 0.55, shore).oneMinus().mul(0.22).mul(smoothstep(-0.4, 0, h)));
  const drySand = submerged.mul(wash.sets).mul(0.88).oneMinus();

  // A shallow windward ramp and steep lee face. Filter the second harmonic
  // separately so the fundamental survives at intermediate viewing angles.
  const dune = along.mul(4.6).add(mottling.mul(4)).add(clumps.mul(0.8)).sin().mul(resolve(1.25));
  const phase = along.mul(55).add(mottling.mul(9)).add(clumps.mul(2.4)).add(tufts.mul(0.36));
  const phaseWidth = phase.fwidth();
  const ripple = phase.sin().mul(smoothstep(0.9, 2.7, phaseWidth).oneMinus())
    .sub(phase.mul(2).sin().mul(0.29).mul(smoothstep(0.45, 1.35, phaseWidth).oneMinus()))
    .mul(clumps.mul(0.56).add(0.78).saturate()).mul(drySand);
  const sand = mix(color(0xdac5a3), color(0xf7e9cd), patch.add(0.5).saturate());
  // Water still standing in the sand just after the drain darkens it further.
  const soaked = submerged.mul(wash.reach).mul(wash.fresh(2.2)).mul(0.3).oneMinus();
  const beach = mix(sand, color(0x8f8170), damp).mul(soaked);
  const sandTone = mottling.mul(0.11).add(dune.mul(0.058)).add(ripple.mul(0.082))
    .add(tufts.mul(0.08)).add(clods.mul(0.15)).add(fines).add(1).max(0.32);
  const base = mix(color(0xd5c9ac), beach, smoothstep(-0.75, -0.25, h)).mul(sandTone);
  const shellColor = mix(color(0xf6ecdc), color(0xd9b3a0), smoothstep(0.965, 0.985, id));
  const grit2 = mix(color(0x6a645c), color(0x9a8f80), id.mul(53).fract());
  const ground = mix(mix(base, grit2, stone), shellColor, shell);
  const sandHeight = dune.mul(0.013).add(ripple.mul(0.0021))
    .add(clods.mul(0.0009).add(grit.mul(0.00048)).add(grain.mul(0.00013)).mul(drySand))
    .add(stone.add(shell).mul(0.0018));

  // Dark root mat in sheltered gullies, drier earth on the western ribs.
  const west = smoothstep(-32, 26, p.x).oneMinus();
  const dry = west.mul(0.54).add(crest.mul(0.43)).add(smoothstep(1.5, 11, h).mul(0.36))
    .sub(gully.mul(0.64)).add(patch.mul(0.52)).add(mottling.mul(0.3));
  const roots = tufts.mul(0.65).add(clods.mul(0.48)).add(grit.mul(0.22));
  const soil = mix(color(0x392b22), color(0x82603e), dry.add(clumps.mul(0.42)).saturate());
  const moss = mix(color(0x25412a), color(0x777339), dry.saturate());
  const mat = mix(soil, moss, smoothstep(-0.7, 0.2, roots.add(clumps).sub(dry.mul(0.25))));
  const litter = fleck.mul(step(0.78, id));
  const leaves = mix(color(0x6f5d3f), color(0xa38c5e), id.mul(17).fract());
  const nearVeg = mix(mix(mat, leaves, litter), color(0x81776c), stone)
    .mul(roots.add(fines).add(1).max(0.23));
  // Beyond the grass blades' reach the ground itself is the sward's colour:
  // green in the gullies, olive and straw on the dry windward ribs.
  const swardGreen = mix(color(0x2c5532), color(0x77793f), smoothstep(0.04, 0.73, dry));
  const sward = mix(swardGreen, color(0xab9560), smoothstep(0.7, 1.25, dry))
    .mul(clumps.mul(0.3).add(mottling.mul(0.2)).add(1));
  const veg = mix(nearVeg, sward, smoothstep(10, 30, positionView.length()));
  const soilHeight = clumps.mul(0.035).add(tufts.mul(0.009)).add(clods.mul(0.005))
    .add(grit.mul(0.001)).add(stone.mul(0.005)).add(litter.mul(0.001));

  // Two intersecting sets of weathered joints cut tilted volcanic beds.
  const beds = h.mul(13).add(p.x.mul(0.87)).add(mottling.mul(3)).add(clumps).sin().mul(resolve(0.46));
  const joint = mx_noise_float(p.mul(vec3(0.84, 0.39, 0.84))).add(clumps.mul(0.17));
  const seams = joint.abs().min(clumps.add(tufts.mul(0.12)).abs().mul(1.6));
  const crack = smoothstep(0.006, 0.062, seams).oneMinus().mul(resolve(0.045));
  const lichen = smoothstep(0.38, 0.61, roots.add(mottling.mul(0.63))).mul(resolve(0.13));
  const basalt = mix(color(0x303136), color(0x69584b), patch.add(mottling).add(0.42).saturate());
  const rocks = mix(basalt, color(0x979356), lichen)
    .mul(beds.mul(0.21).add(roots.mul(0.68)).add(fines).sub(crack.mul(0.56)).add(1).max(0.15));
  const rockHeight = beds.mul(0.012).add(clumps.mul(0.045)).add(tufts.mul(0.011))
    .add(clods.mul(0.003)).add(grit.mul(0.001)).sub(crack.mul(0.009));

  // Compete by local relief within the transition. Wind-stretched tufts
  // break the sand line into fingers, with a wider blend in distant pixels.
  const slope = normalWorldGeometry.y.oneMinus();
  const line = patch.mul(0.72).add(mottling.mul(0.58)).add(1.48).sub(slope.mul(0.85)).max(0.95);
  const fringe = pixel.mul(1.6).clamp(0.11, 0.42);
  const edge = h.sub(line).add(soilHeight.sub(sandHeight).mul(11))
    .add(tufts.mul(0.45)).add(roots.mul(0.22));
  const vegetation = smoothstep(fringe.negate(), fringe, edge).mul(smoothstep(0.62, 1, h));
  const looseHeight = mix(sandHeight, soilHeight, vegetation);
  const outcrop = rockHeight.sub(looseHeight).mul(3.5).add(roots.mul(0.075));
  const exposure = slope.add(crest.mul(0.115)).add(patch.mul(0.085))
    .add(mottling.mul(0.19)).add(outcrop);
  const cliffs = smoothstep(0.16, 0.35, exposure);
  const summit = smoothstep(10.5, 12.5, h.add(patch.mul(2.2)).add(outcrop.mul(6)));
  const rockMask = cliffs.max(summit).mul(smoothstep(0.65, 1.55, h));

  material.normalNode = bumpNormal(mix(looseHeight, rockHeight, rockMask));
  const albedo = mix(mix(ground, veg, vegetation), rocks, rockMask);
  material.colorNode = albedo.mul(gully.mul(0.23).oneMinus());
  material.aoNode = mix(float(0.32), float(1), ao.mul(ao)).mul(gully.mul(0.16).oneMinus());
  const glaze = mix(float(0.74), float(0.46), wash.fresh(1.4));
  material.roughnessNode = mix(mix(float(0.94), glaze, wet), float(0.81), rockMask);
  material.metalnessNode = float(0);
  return material;
}

export class Island {
  readonly shape: IslandShape;
  readonly mesh: Mesh;
  private segments: number;

  constructor(seed: number, segments: number) {
    this.shape = new IslandShape(seed);
    this.segments = segments;
    this.mesh = new Mesh(buildGeometry(this.shape, segments), buildMaterial());
    this.mesh.name = "Island";
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
  }

  setSegments(segments: number, holes?: Set<string>): void {
    if (!holes && segments === this.segments) return;
    this.segments = segments;
    const old = this.mesh.geometry;
    this.mesh.geometry = buildGeometry(this.shape, segments, holes);
    old.dispose();
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as MeshStandardNodeMaterial).dispose();
  }
}
