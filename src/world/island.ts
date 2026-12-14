/**
 * The Genesis island: a heightfield from seeded noise with a radial falloff,
 * a beach band at the waterline, and TSL shading by height and slope.
 */
import { BufferAttribute, BufferGeometry, Mesh } from "three";
import {
  color,
  float,
  mix,
  mx_fractal_noise_float,
  normalWorld,
  positionWorld,
  smoothstep,
} from "three/tsl";
import { MeshStandardNodeMaterial } from "three/webgpu";

import { Noise2D } from "./prng";

/** Half the width of the terrain patch, in meters. */
export const TERRAIN_HALF_SIZE = 260;
/** Depth of the open sea floor, in meters below sea level. */
export const SEA_FLOOR = -16;
/** Rough radius of the island at the waterline, in meters. */
const ISLAND_RADIUS = 130;

export class IslandShape {
  private readonly noise: Noise2D;
  private readonly warp: Noise2D;

  constructor(seed: number) {
    this.noise = new Noise2D(seed);
    this.warp = new Noise2D(seed ^ 0x9e3779b9);
  }

  /** Ground height in meters at world (x, z). Sea level is 0. */
  heightAt(x: number, z: number): number {
    // Warp the distance so the coastline wanders.
    const wx = x + this.warp.fbm(x * 0.006 + 3.1, z * 0.006 - 7.7, 3) * 55;
    const wz = z + this.warp.fbm(x * 0.006 - 4.2, z * 0.006 + 1.3, 3) * 55;
    const d = Math.sqrt(wx * wx + wz * wz) / ISLAND_RADIUS;
    const t = Math.min(Math.max(d, 0), 1.25) / 1.25;
    const falloff = 1 - t * t * (3 - 2 * t);

    const shelf = SEA_FLOOR + 21 * falloff;
    const ridges = 1 - Math.abs(this.noise.fbm(x * 0.011, z * 0.011, 5));
    const hills = Math.pow(falloff, 1.5) * (0.3 + 0.7 * ridges * ridges) * 24;
    const detail = this.noise.fbm(x * 0.06 + 17, z * 0.06 - 5, 3) * 0.6 * falloff;
    let h = shelf + hills + detail;

    // Ease the slope around the waterline into a beach.
    h -= 0.65 * h * Math.exp(-(h * h) / 5);
    return Math.max(h, SEA_FLOOR);
  }
}

function buildGeometry(shape: IslandShape, segments: number): BufferGeometry {
  const verts = segments + 1;
  const positions = new Float32Array(verts * verts * 3);
  const size = TERRAIN_HALF_SIZE * 2;
  for (let j = 0; j < verts; j++) {
    for (let i = 0; i < verts; i++) {
      const x = -TERRAIN_HALF_SIZE + (i / segments) * size;
      const z = -TERRAIN_HALF_SIZE + (j / segments) * size;
      const k = (j * verts + i) * 3;
      positions[k] = x;
      positions[k + 1] = shape.heightAt(x, z);
      positions[k + 2] = z;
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
  geometry.setIndex(new BufferAttribute(indices, 1));
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}

function buildMaterial(): MeshStandardNodeMaterial {
  const material = new MeshStandardNodeMaterial();
  material.name = "Island";

  const h = positionWorld.y;
  const flatness = normalWorld.y;
  const grain = mx_fractal_noise_float(positionWorld.mul(0.35), 3, 2.0, 0.5, 1.0);
  const patch = mx_fractal_noise_float(positionWorld.mul(0.045), 3, 2.0, 0.5, 1.0);

  const sand = color(0xd9c49b);
  const wetSand = color(0x9c8460);
  const seabed = color(0xb8a27a);
  const grassA = color(0x55822f);
  const grassB = color(0x3b6424);
  const rock = color(0x7d7468);
  const rockDark = color(0x5a544c);

  const sandLine = float(1.4).add(patch.mul(1.2));
  const grassMask = smoothstep(sandLine, sandLine.add(1.4), h).mul(smoothstep(0.6, 0.78, flatness));
  const rockMask = smoothstep(0.68, 0.5, flatness).max(smoothstep(24, 30, h.add(patch.mul(4))));
  const wetMask = smoothstep(0.5, -0.2, h);

  const grass = mix(grassA, grassB, patch.mul(0.5).add(0.5).add(grain.mul(0.25)).clamp());
  const rocks = mix(rock, rockDark, grain.mul(0.5).add(0.5));
  const beach = mix(sand, wetSand, wetMask);
  const ground = mix(beach, seabed, smoothstep(-0.5, -4, h));

  let albedo = mix(ground, grass, grassMask);
  albedo = mix(albedo, rocks, rockMask);
  material.colorNode = albedo.mul(grain.mul(0.08).add(1));

  const roughness = mix(mix(float(0.92), float(0.45), wetMask), float(0.8), grassMask.max(rockMask));
  material.roughnessNode = roughness;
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
