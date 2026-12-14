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
  mx_fractal_noise_float,
  mx_noise_float,
  normalViewGeometry,
  normalWorldGeometry,
  positionView,
  positionViewDirection,
  positionWorld,
  smoothstep,
  vec3,
} from "three/tsl";
import { MeshStandardNodeMaterial, type Node, PhysicalLightingModel } from "three/webgpu";

import { Noise2D } from "./prng";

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
    return Math.max(h, SEA_FLOOR);
  }
}

/** Bake heights, normals, ambient occlusion and crease into one geometry. */
function buildGeometry(shape: IslandShape, segments: number): BufferGeometry {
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
  geometry.setIndex(new BufferAttribute(indices, 1));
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
  const clumps = mx_noise_float(p.mul(1.9)).mul(resolve(0.52));
  const tufts = mx_noise_float(p.mul(vec3(9, 3, 6))).mul(resolve(0.11));
  const grit = mx_noise_float(p.xz.mul(56)).mul(resolve(0.018));

  // A ragged high-water boundary, with exposed ribs and fractured summit rock.
  const breakup = mottling.mul(0.65).add(clumps.mul(0.43)).add(tufts.mul(0.18));
  const line = patch.mul(0.72).add(breakup).add(1.48).max(0.88);
  const fringe = pixel.mul(0.42).clamp(0.055, 0.32);
  const vegetation = smoothstep(line.sub(fringe), line.add(fringe), h);
  const exposure = normalWorldGeometry.y.oneMinus().add(crest.mul(0.115))
    .add(patch.mul(0.085)).add(breakup.mul(0.36));
  const cliffs = smoothstep(0.17, 0.33, exposure);
  const summit = smoothstep(10.5, 12.5, h.add(patch.mul(2.2)).add(breakup.mul(1.8)));
  const rockMask = cliffs.max(summit).mul(smoothstep(0.65, 1.55, h));

  // Trade winds from the east. Drainage channels stay green even in dry grass.
  const west = smoothstep(-32, 26, p.x).oneMinus();
  const dry = west.mul(0.54).add(crest.mul(0.43)).add(smoothstep(1.5, 11, h).mul(0.36))
    .sub(gully.mul(0.64)).add(patch.mul(0.52)).add(breakup.mul(0.42));
  const green = mix(color(0x245039), color(0x777b46), smoothstep(0.04, 0.73, dry));
  const grass = mix(green, color(0xb39260), smoothstep(0.68, 1.22, dry));
  const tips = clumps.mul(0.46).add(tufts.mul(0.48)).add(grit.mul(0.24));
  const veg = grass.mul(tips.add(1).max(0.32));

  // Warped wind ripples on coral sand, subdued in the wet swash zone.
  const wet = smoothstep(-0.3, -0.04, h).mul(smoothstep(0.06, 0.7, h.add(mottling.mul(0.1))).oneMinus());
  const phase = p.x.mul(15).add(p.z.mul(8)).add(mottling.mul(5)).add(clumps.mul(1.6));
  const ripple = phase.sin().mul(resolve(0.36)).mul(wet.mul(0.65).oneMinus());
  const sand = mix(color(0xd8c4a4), color(0xf1e4cd), patch.add(0.5).saturate());
  const beach = mix(sand, color(0x927d65), wet);
  const ground = mix(color(0xd5c9ac), beach, smoothstep(-0.75, -0.25, h))
    .mul(mottling.mul(0.1).add(ripple.mul(0.065)).add(grit.mul(0.36)).add(1));

  // Tilted lava beds cut by narrow joints along warped noise contours.
  const beds = h.mul(8).add(p.x.mul(0.54)).add(mottling.mul(3)).add(clumps).sin().mul(resolve(0.75));
  const joint = mx_noise_float(p.mul(vec3(0.84, 0.39, 0.84))).add(clumps.mul(0.17));
  const crack = smoothstep(0.008, 0.06, joint.abs()).oneMinus().mul(resolve(0.095));
  const basalt = mix(color(0x303136), color(0x69584b), patch.add(mottling).add(0.42).saturate());
  const rocks = basalt.mul(beds.mul(0.16).add(tufts.mul(0.42)).sub(crack.mul(0.18)).add(1).max(0.2));

  const sandHeight = ripple.mul(0.004).add(grit.mul(0.0014));
  const grassHeight = clumps.mul(0.065).add(tufts.mul(0.016)).add(grit.mul(0.002));
  const rockHeight = beds.mul(0.022).add(clumps.mul(0.055)).add(tufts.mul(0.014)).sub(crack.mul(0.018));
  material.normalNode = bumpNormal(mix(mix(sandHeight, grassHeight, vegetation), rockHeight, rockMask));

  const albedo = mix(mix(ground, veg, vegetation), rocks, rockMask);
  material.colorNode = albedo.mul(gully.mul(0.23).oneMinus());
  material.aoNode = mix(float(0.32), float(1), ao.mul(ao)).mul(gully.mul(0.16).oneMinus());
  material.roughnessNode = mix(mix(float(0.94), float(0.39), wet), float(0.81), rockMask);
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

  setSegments(segments: number): void {
    if (segments === this.segments) return;
    this.segments = segments;
    const old = this.mesh.geometry;
    this.mesh.geometry = buildGeometry(this.shape, segments);
    old.dispose();
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as MeshStandardNodeMaterial).dispose();
  }
}
