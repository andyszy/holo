import {
  Color,
  DataTexture,
  LinearMipmapLinearFilter,
  LinearFilter,
  Mesh,
  type Camera,
  RepeatWrapping,
  RGBAFormat,
  UnsignedByteType,
  Vector2,
  Vector3,
} from "three";
import {
  cameraPosition,
  color,
  cos,
  dot,
  exp,
  float,
  length,
  max,
  mix,
  normalize,
  positionGeometry,
  positionWorld,
  pow,
  reflect,
  reflector,
  refract,
  smoothstep,
  texture,
  uniform,
  varying,
  vec2,
  vec3,
} from "three/tsl";
import { NodeMaterial, type Node, type WebGPURenderer } from "three/webgpu";

import { SEA_FLOOR, TERRAIN_HALF_SIZE } from "./island";
import { shoreField } from "./ocean/shoreField";
import { fftSurface, gerstnerSurface, oceanGrid, rest, restUV, type Tier } from "./ocean/surface";
import { Noise2D } from "./prng";

/** A tiling normal map of small waves, built from seeded noise. */
function makeWaveNormals(seed: number, size = 256): DataTexture {
  const noise = new Noise2D(seed);
  const period = 8;
  const height = new Float32Array(size * size);
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const u = (i / size) * period;
      const v = (j / size) * period;
      height[j * size + i] = noise.fbm(u, v, 4, period);
    }
  }
  const data = new Uint8Array(size * size * 4);
  const strength = 2.2;
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const l = height[j * size + ((i - 1 + size) % size)]!;
      const r = height[j * size + ((i + 1) % size)]!;
      const d = height[((j - 1 + size) % size) * size + i]!;
      const u = height[((j + 1) % size) * size + i]!;
      const nx = (l - r) * strength;
      const ny = (d - u) * strength;
      const nz = 1;
      const len = Math.hypot(nx, ny, nz);
      const k = (j * size + i) * 4;
      data[k] = Math.round((nx / len) * 127.5 + 127.5);
      data[k + 1] = Math.round((ny / len) * 127.5 + 127.5);
      data[k + 2] = Math.round((height[j * size + i]! + 1) * 127.5);
      data[k + 3] = 255;
    }
  }
  const tex = new DataTexture(data, size, size, RGBAFormat, UnsignedByteType);
  tex.wrapS = RepeatWrapping;
  tex.wrapT = RepeatWrapping;
  tex.magFilter = LinearFilter;
  tex.minFilter = LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

interface WaterOptions {
  seed: number;
  tier: Tier;
  compute: boolean;
  resolutionScale: number;
  skyColor: (dir: Node<"vec3">) => Node<"vec3">;
  heightAt: (x: number, z: number) => number;
}

export class Water {
  readonly mesh: Mesh;
  readonly sunDirection = uniform(new Vector3(0, 1, 0));
  readonly sunColor = uniform(new Color(1, 1, 1));
  readonly waterColor = uniform(new Color(0x0b3a4a));
  readonly fogColor = uniform(new Color(0.65, 0.85, 1));
  private readonly drift = uniform(new Vector2());
  private readonly crossDrift = uniform(new Vector2());
  private readonly washDrift = uniform(new Vector2());
  private readonly surf = uniform(0);
  private readonly normals: DataTexture;
  private readonly shore: DataTexture;
  private mirror?: ReturnType<typeof reflector>;
  private surface: ReturnType<typeof fftSurface | typeof gerstnerSurface>;
  private step: number;
  private seconds = 0;

  private readonly options: WaterOptions;

  constructor(options: WaterOptions) {
    this.options = { ...options };
    this.normals = makeWaveNormals(options.seed);
    this.shore = shoreField(options.heightAt, TERRAIN_HALF_SIZE, 384);
    const grid = oceanGrid(options.tier);
    this.step = grid.step;
    this.surface = this.makeSurface();
    this.mesh = new Mesh(grid.geometry, new NodeMaterial());
    this.mesh.name = "Water";
    this.mesh.frustumCulled = false;
    this.shade();
  }

  private makeSurface() {
    const { seed, compute, tier } = this.options;
    return compute && tier !== "low" ? fftSurface(seed, tier) : gerstnerSurface(seed);
  }

  private shade() {
    const material = this.mesh.material as NodeMaterial;
    material.name = "Water";
    const { displacement, slope, foam } = this.surface;
    const coastAt = (p: Node<"vec2">) => {
      const outside = max(p.x.abs(), p.y.abs()).greaterThan(TERRAIN_HALF_SIZE);
      const uv = p.div(TERRAIN_HALF_SIZE * 2).add(0.5);
      return outside.select(vec2(-SEA_FLOOR, 500), texture(this.shore, uv).level(float(0)).rg);
    };
    const damping = smoothstep(0, 4, coastAt(rest).x).mul(0.9).add(0.1);
    material.positionNode = positionGeometry.add(displacement.mul(damping));
    // Sample the coast per pixel as well. Interpolating across the sparse
    // outer grid would move the surf line when the camera snaps.
    const coast = coastAt(restUV);
    const depth = coast.x;
    const distanceToLand = coast.y;
    const waveStrength = varying(damping);
    const eye = cameraPosition.sub(positionWorld);
    const distance = length(eye);
    const view = normalize(eye);
    const a = texture(this.normals, restUV.div(6.7).add(this.drift));
    const b = texture(this.normals, restUV.yx.div(2.9).add(this.crossDrift));
    const ripples = a.xy.add(b.yx).sub(1).mul(0.24);
    // Rotate each capillary layer back into world space after sampling.
    const fineRipple = (c: number, s: number, scale: number, drift: Node<"vec2">) => {
      const u = vec2(c, s);
      const v = vec2(-s, c);
      const uv = vec2(dot(restUV, u), dot(restUV, v)).div(scale).add(drift);
      const n = texture(this.normals, uv).xy.sub(0.5);
      return u.mul(n.x).add(v.mul(n.y));
    };
    const fine = fineRipple(0.8, 0.6, 1.13, this.drift)
      .add(fineRipple(0.6, -0.8, 0.47, this.crossDrift));
    const capillary = fine.mul(smoothstep(3, 32, distance).oneMinus().mul(0.32));
    const gradient = ripples.add(capillary).sub(slope.mul(waveStrength));
    const normal = normalize(vec3(gradient.x, 1, gradient.y));
    const ray = reflect(view.negate(), normal);
    const sky = this.options.skyColor(normalize(vec3(ray.x, max(ray.y, 0.015), ray.z)));
    let reflection = sky;
    if (this.options.tier === "high") {
      const mirror = reflector({ resolutionScale: this.options.resolutionScale });
      mirror.target.rotation.x = -Math.PI / 2;
      this.mesh.add(mirror.target);
      this.mirror = mirror;
      // Reflector UVs are horizontally flipped. Project the wave tilt
      // across and along the sight line so distortion follows camera yaw.
      const tilt = vec2(dot(normal.xz, vec2(view.z, view.x.negate())), dot(normal.xz, view.xz));
      const uv = mirror.uvNode as Node<"vec2">;
      mirror.uvNode = uv.add(tilt.mul(vec2(-0.12, 0.24))).clamp(0.001, 0.999);
      const island = smoothstep(10, 95, distanceToLand).oneMinus()
        .mul(smoothstep(0.24, 0.85, view.y).oneMinus());
      reflection = mix(sky, mirror.rgb.mul(0.58), island);
    }

    const facing = dot(view, normal).clamp(0, 1);
    const fresnel = pow(facing.oneMinus(), 5).mul(0.98).add(0.02);
    // Approximate the refracted ray's intersection with the local shelf.
    // Keep the sand pattern anchored to the bottom as waves pass over it.
    const column = max(0, depth.add(positionWorld.y));
    const transmitted = refract(view.negate(), normal, float(1 / 1.333));
    const path = column.div(max(0.5, transmitted.y.negate()));
    const bed = positionWorld.xz.add(transmitted.xz.mul(path));
    const sandNoise = texture(this.normals, bed.div(9.3)).z.sub(0.5);
    const fold = texture(this.normals, bed.div(3.7).add(this.drift)).z
      .add(texture(this.normals, bed.yx.div(2.3).add(this.crossDrift)).z).sub(1);
    const caustic = smoothstep(0, 0.065, fold.abs()).oneMinus()
      .mul(smoothstep(0, 0.45, column)).mul(smoothstep(12, 65, distance).oneMinus());
    const sun = this.sunColor.rgb.mul(max(0, this.sunDirection.y)).mul(1 / Math.PI);
    const sand = color(0xd9caa0).mul(sandNoise.mul(0.32).add(1))
      .mul(sun.mul(caustic.mul(0.24).add(1)).add(this.fogColor.rgb.mul(0.18)));
    const absorption = exp(vec3(-0.45, -0.09, -0.06).mul(path));
    const reef = smoothstep(5, 14, depth).oneMinus();
    const volume = this.waterColor.rgb.mul(mix(vec3(0.16, 0.4, 0.98), vec3(0.48, 2.35, 2.45), reef));
    const visibility = smoothstep(0, 5.5, path).oneMinus();
    const body = mix(volume, sand.mul(absorption), visibility);
    const backlight = pow(max(0, dot(view.negate(), this.sunDirection)), 4);
    const crest = smoothstep(0.04, 0.54, positionWorld.y);
    const scatter = this.sunColor.rgb.mul(vec3(0.035, 0.41, 0.32)).mul(backlight).mul(crest);
    const glint = dot(ray, this.sunDirection).clamp(0, 1);
    const glitter = pow(glint, 1800).mul(32).add(pow(glint, 120).mul(0.65))
      .mul(this.sunColor).mul(fresnel.mul(5).add(0.6));
    const water = mix(body.add(scatter), reflection, fresnel).add(glitter);

    // Stretch and advect the foam texture along the WSW trade wind.
    const windUV = vec2(dot(restUV, vec2(-0.924, 0.383)), dot(restUV, vec2(0.383, 0.924)));
    const streak = texture(this.normals, windUV.div(vec2(17, 2.4)).sub(this.drift)).z;
    const caps = foam.mul(smoothstep(0.3, 0.67, streak)).mul(waveStrength).mul(0.64);

    // A single run-up zone, wider on the east coast. Vary arrival time
    // along shore and carry the broken wash inland as the phase advances.
    const windward = smoothstep(-40, 50, restUV.x);
    // Human scale: a run-up a few metres wide that a person can wade through.
    const width = windward.mul(2.6).add(2.2);
    const offshore = distanceToLand.div(width);
    const patch = texture(this.normals, restUV.div(17).add(this.washDrift)).z.sub(0.5);
    // Foam texture at the scale of real bubbles and lace, seen from 1.65 m.
    const bubbles = texture(this.normals, restUV.div(1.15).add(this.washDrift)).z
      .add(texture(this.normals, restUV.yx.div(0.47).sub(this.washDrift)).z).sub(1);
    const pulse = cos(this.surf.add(offshore.mul(3.2)).add(patch.mul(6)));
    const reach = offshore.sub(patch.mul(1.65)).sub(bubbles.mul(0.55))
      .sub(positionWorld.y.mul(2.5));
    const wash = smoothstep(0.05, 1.2, reach).oneMinus();
    const churn = pulse.mul(0.26).add(patch).add(bubbles.mul(0.78)).add(0.36);
    const breaker = smoothstep(0.08, 0.8, churn).mul(wash);
    const lace = smoothstep(0.015, 0.095, bubbles.abs()).oneMinus();
    const residue = smoothstep(0, 1.55, reach).oneMinus().mul(lace).mul(0.24);
    const coverage = caps.add(breaker.mul(0.78)).add(residue).clamp(0, 1);
    const white = this.sunColor.mul(0.85).add(this.fogColor.mul(0.65));
    const haze = smoothstep(140, 4750, distance);
    // Fade to the sky's own colour at the horizon in this direction, so the sea
    // meets the sky without a seam.
    const horizon = this.options.skyColor(normalize(vec3(view.x.negate(), 0.004, view.z.negate())));
    material.colorNode = mix(mix(water, white, coverage), horizon, haze);
  }

  set resolutionScale(v: number) {
    this.options.resolutionScale = v;
    if (this.mirror) this.mirror.reflector.resolutionScale = v;
  }

  setTier(tier: Tier) {
    if (tier === this.options.tier) return;
    this.releaseSurface();
    this.options.tier = tier;
    const grid = oceanGrid(tier);
    this.step = grid.step;
    this.mesh.geometry = grid.geometry;
    this.mesh.material = new NodeMaterial();
    this.surface = this.makeSurface();
    this.surface.seek(this.seconds);
    this.shade();
  }

  seek(t: number): void {
    this.seconds = t;
    this.surface.seek(t);
    this.drift.value.set((t / 11) % 1, (-t / 28) % 1);
    this.crossDrift.value.set((-t / 13) % 1, (t / 7) % 1);
    this.washDrift.value.set((t / 84) % 1, (-t / 197) % 1);
    this.surf.value = (t % 6) * (Math.PI / 3);
  }

  update(renderer: WebGPURenderer, camera: Camera): void {
    camera.getWorldPosition(this.mesh.position);
    this.mesh.position.y = 0;
    this.mesh.position.divideScalar(this.step).round().multiplyScalar(this.step);
    if (this.surface.passes.length) renderer.compute(this.surface.passes);
  }

  private releaseSurface() {
    this.mesh.geometry.dispose();
    (this.mesh.material as NodeMaterial).dispose();
    this.surface.dispose();
    if (this.mirror) {
      this.mesh.remove(this.mirror.target);
      this.mirror.dispose();
      this.mirror = undefined;
    }
  }

  dispose(): void {
    this.releaseSurface();
    this.normals.dispose();
    this.shore.dispose();
  }
}
