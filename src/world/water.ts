import {
  Color,
  DataTexture,
  DoubleSide,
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
  frontFacing,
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
  sin,
  smoothstep,
  texture,
  uniform,
  varying,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import { NodeMaterial, type Node, type WebGPURenderer } from "three/webgpu";

import { SEA_FLOOR, TERRAIN_HALF_SIZE } from "./island";
import { TIERS } from "./quality";
import { meshHeight, shoreField, wetBeach } from "./ocean/shoreField";
import { swashLevel } from "./ocean/swash";
import { swashNode, wetting } from "./ocean/swashNode";
import { fftSurface, gerstnerSurface, oceanGrid, rest, restUV, type Tier } from "./ocean/surface";
import { mulberry32, Noise2D } from "./prng";
import { torchLight } from "./flashlight";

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
  // Bake warped periodic Voronoi edges in spare alpha. Mips integrate the
  // filaments into soft coverage when viewed obliquely or from the air.
  const rand = mulberry32(seed ^ 0xa16c);
  const cells = 10;
  const points = Array.from({ length: cells * cells }, () => ({
    x: 0.12 + rand() * 0.76, y: 0.12 + rand() * 0.76,
  }));
  function edge(x: number, y: number) {
    let first = Infinity;
    let second = Infinity;
    for (let j = Math.floor(y) - 1; j <= Math.floor(y) + 1; j++) {
      for (let i = Math.floor(x) - 1; i <= Math.floor(x) + 1; i++) {
        const p = points[((j + cells) % cells) * cells + ((i + cells) % cells)]!;
        const d = (i + p.x - x) ** 2 + (j + p.y - y) ** 2;
        second = Math.min(second, Math.max(first, d));
        first = Math.min(first, d);
      }
    }
    const t = Math.min(1, (Math.sqrt(second) - Math.sqrt(first)) * 5);
    return 1 - t * t * (3 - 2 * t);
  }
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
      const x = i * cells / size + height[j * size + i]! * 0.45;
      const y = j * cells / size + height[i * size + j]! * 0.45;
      // Fine bubbles gather in clumps between larger, torn openings.
      // Bake both scales so the sheet needs just one filtered lookup.
      const bubbles = edge(y * 3 + 1.7, x * 3 + 0.6);
      const froth = Math.min(1, Math.max(0, 0.45 + 2.4 * height[i * size + j]!));
      data[k + 3] = Math.round(255 * Math.max(edge(x, y) * (0.55 + 0.45 * froth), bubbles * froth));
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

/** Rotate a world-plane coordinate by `angle` radians. */
function rotatedUV(p: Node<"vec2">, angle: number) {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return vec2(p.x.mul(c).sub(p.y.mul(s)), p.x.mul(s).add(p.y.mul(c)));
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
  private film!: Mesh<ReturnType<typeof wetBeach>, NodeMaterial>;
  private readonly normals: DataTexture;
  private shore: DataTexture;
  private mirror?: ReturnType<typeof reflector>;
  private surface: ReturnType<typeof fftSurface | typeof gerstnerSurface>;
  private step: number;
  private seconds = 0;

  private readonly options: WaterOptions;

  constructor(options: WaterOptions) {
    this.options = { ...options };
    this.normals = makeWaveNormals(options.seed);
    this.shore = this.makeShore();
    const grid = oceanGrid(options.tier);
    this.step = grid.step;
    this.surface = this.makeSurface();
    this.mesh = new Mesh(grid.geometry, new NodeMaterial());
    this.mesh.name = "Water";
    this.mesh.frustumCulled = false;
    this.shade();
  }

  // Depth as the island mesh of this tier draws it, so foam meets the sand.
  private makeShore() {
    const { heightAt, tier, seed } = this.options;
    const ground = meshHeight(heightAt, TERRAIN_HALF_SIZE, TIERS[tier].islandSegments);
    return shoreField(ground, TERRAIN_HALF_SIZE, 384, seed);
  }

  private makeSurface() {
    const { seed, compute, tier } = this.options;
    return compute && tier !== "low" ? fftSurface(seed, tier) : gerstnerSurface(seed);
  }

  private shade() {
    const material = this.mesh.material as NodeMaterial;
    material.name = "Water";
    material.side = DoubleSide;
    const { displacement, slope } = this.surface;
    const coastAt = (p: Node<"vec2">) => {
      const outside = max(p.x.abs(), p.y.abs()).greaterThan(TERRAIN_HALF_SIZE);
      const uv = p.div(TERRAIN_HALF_SIZE * 2).add(0.5);
      return outside.select(vec4(-SEA_FLOOR, 500, 25, 0), texture(this.shore, uv).level(float(0)));
    };
    const bottom = coastAt(rest).x;
    // Let a little swell heave across the wading-depth reef flat, easing to
    // the full sea by 4 m. Keep surfaceHeight in step.
    // Hold the edge itself still so the wet sand and the sound stay with it.
    const damping = pow(smoothstep(0, 4, bottom), 0.75).mul(0.95).add(smoothstep(0, 0.5, bottom).mul(0.05));
    const wave = swashNode(rest);
    const runup = wave.level.mul(smoothstep(0.08, 0.85, bottom).oneMinus()).mul(smoothstep(-2, -1, bottom));
    material.positionNode = positionGeometry.add(displacement.mul(damping)).add(vec3(0, runup, 0));
    // Sample the coast per pixel as well. Interpolating across the sparse
    // outer grid would move the surf line when the camera snaps.
    const coast = coastAt(restUV);
    const depth = coast.x;
    const distanceToLand = coast.y;
    // Ease reflected wave contrast across the shelf too. Geometry retains
    // the actual depth damping used by the swim query.
    // The shallows heave a little now, so let their facets tilt with it.
    const waveStrength = smoothstep(3, 36, distanceToLand).mul(0.96).add(0.04)
      .max(pow(smoothstep(0, 4, depth), 0.75).mul(0.8));
    const eye = cameraPosition.sub(positionWorld);
    const distance = length(eye);
    const view = normalize(eye);
    const low = this.options.tier === "low";
    // Rotate the sampled gradients back into the same world basis. Retain
    // the original texels for the surf so its noise costs no extra reads.
    const ripple = (angle: number, scale: number, drift: Node<"vec2">) => {
      const u = vec2(Math.cos(angle), Math.sin(angle));
      const v = vec2(-Math.sin(angle), Math.cos(angle));
      const uv = vec2(dot(restUV, u), dot(restUV, v)).div(scale).add(drift);
      const texel = texture(this.normals, uv);
      const n = texel.xy.sub(0.5);
      return { texel, tilt: u.mul(n.x).add(v.mul(n.y)) };
    };
    const { texel: a, tilt: broad } = ripple(0.31, 6.7, this.drift);
    const { texel: b, tilt: cross } = ripple(-0.83, 6.7 / Math.sqrt(5), this.crossDrift);
    const fine = ripple(1.17, 6.7 / (3 * Math.PI), this.drift.yx).tilt;
    // A grazing pixel covers a longer strip of water. Retire the shortest
    // wavelengths first, before the projected pattern starts to shimmer.
    const grazing = smoothstep(0.015, 0.34, view.y.abs()).oneMinus();
    const range = distance.mul(grazing.mul(1.6).add(1));
    const ripples = broad.mul(smoothstep(30, 225, range).oneMinus())
      .add(cross.mul(smoothstep(18, 155, range).oneMinus()))
      .add(fine.mul(smoothstep(4, 42, range).oneMinus().mul(1.35)))
      .mul(low ? 0.34 : 0.26);
    const far = smoothstep(65, 340, distance);
    // Break the FFT tile's repetition: a very broad, slowly drifting variation
    // in how steep the swell and ripples are (gusts and slicks on the sea).
    const gustA = texture(this.normals, rotatedUV(restUV, 0.53).div(211).add(this.washDrift.mul(0.5))).z;
    // Below high, one lookup: the second only adds aperiodicity at long range.
    const gust = this.options.tier === "high"
      ? gustA.mul(texture(this.normals, rotatedUV(restUV, -1.21).div(137).sub(this.washDrift.yx)).z).mul(2.2).add(0.35)
      : gustA.mul(1.1).add(0.35);
    const swell = waveStrength.mul(mix(low ? 1.3 : 1, 0.32, far)).mul(gust);
    const gradient = ripples.mul(gust.mul(0.6).add(0.4)).sub(slope.mul(swell));
    const normal = normalize(vec3(gradient.x, 1, gradient.y));
    const ray = reflect(view.negate(), normal);
    // Water to air. Outside the critical cone the refracted vector is
    // zero, so keep the sky lookup finite even under total reflection.
    const exit = refract(view.negate(), normal.negate(), float(1.333));
    const skyRay = frontFacing.select(ray, exit);
    const sky = this.options.skyColor(normalize(vec3(skyRay.x, max(skyRay.y, 0.015), skyRay.z)));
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
      // SkyMesh (no compute) is far brighter than the sea's own sky model.
      reflection = mix(sky, mirror.rgb.mul(this.options.compute ? 0.58 : 0.3), island);
    }

    const facing = dot(view, normal).clamp(0, 1);
    // Without the darker island reflection, keep more body colour at
    // intermediate angles and reserve the bright sky for grazing facets.
    const fresnel = pow(facing.oneMinus(), low ? 7 : 5).mul(0.98).add(0.02);
    // Approximate the refracted ray's intersection with the local shelf.
    // Keep the sand pattern anchored to the bottom as waves pass over it.
    const column = max(0, depth.add(positionWorld.y));
    // Follow the real bottom at the waterline, then replace the abrupt
    // drop with a continuous descent to the open sea floor over ~60 m.
    const offshoreMetres = distanceToLand.clamp(0, 60);
    const shelf = mix(offshoreMetres.mul(0.055), -SEA_FLOOR, smoothstep(7, 60, offshoreMetres));
    const opticalDepth = mix(column, shelf, smoothstep(1, 7, offshoreMetres));
    const transmitted = refract(view.negate(), normal, float(1 / 1.333));
    const path = opticalDepth.div(max(0.5, transmitted.y.negate()));
    const bed = positionWorld.xz.add(transmitted.xz.mul(path));
    const sandNoise = texture(this.normals, bed.div(9.3)).z.sub(0.5);
    const folds = texture(this.normals, bed.div(9.7).add(this.washDrift));
    const rotated = vec2(dot(bed, vec2(0.8, 0.6)), dot(bed, vec2(-0.6, 0.8)));
    const crossing = texture(this.normals, rotated.mul(Math.SQRT2 / 9.7).sub(this.washDrift.mul(2)));
    // Patch-to-patch brightness from the sand texel already fetched (its height channel).
    const lightPatch = sandNoise.add(0.5);
    const fold = folds.a.mul(crossing.a).mul(smoothstep(0.32, 0.66, lightPatch).mul(2).add(0.35));
    const caustic = fold.mul(smoothstep(0.04, 0.4, opticalDepth))
      .mul(smoothstep(1, 5, opticalDepth).oneMinus()).mul(smoothstep(20, 90, distance).oneMinus());
    const sun = this.sunColor.rgb.mul(max(0, this.sunDirection.y)).mul(1 / Math.PI);
    const sand = mix(color(0x927d65), color(0xd9caa0), smoothstep(0, 0.46, opticalDepth))
      .mul(sandNoise.mul(0.32).add(1))
      .mul(sun.mul(caustic.mul(1.45).add(1)).add(this.fogColor.rgb.mul(0.18)));
    // The eased shelf is only ~10–50 cm deep. Account for both incident
    // and outgoing paths, losing warm sand tones first, then reef light.
    const optical = path.add(opticalDepth);
    const absorption = exp(vec3(-3.8, -1.15, -0.85).mul(optical));
    const reef = exp(optical.mul(-0.18));
    const volume = this.waterColor.rgb.mul(mix(vec3(0.16, 0.32, 1.05), vec3(0.52, 3.6, 3.15), reef));
    const body = mix(volume, sand, absorption);
    const backlight = pow(max(0, dot(view.negate(), this.sunDirection)), 4);
    const crest = smoothstep(0.04, 0.54, positionWorld.y);
    const scatter = this.sunColor.rgb.mul(vec3(0.035, 0.41, 0.32)).mul(backlight).mul(crest);
    const glint = dot(ray, this.sunDirection).clamp(0, 1);
    const moon = smoothstep(0.025, 0.075, this.waterColor.g).oneMinus();
    const sharpness = mix(moon.mul(2900).add(1800), 175, far);
    const glitter = pow(glint, sharpness).mul(mix(moon.mul(58).add(32), 1.6, far))
      .add(pow(glint, 120).mul(moon.mul(-0.49).add(0.65)))
      .mul(this.sunColor).mul(fresnel.mul(5).add(0.6));
    const water = mix(body.add(scatter), reflection, fresnel).add(glitter);

    // Convert the displaced water column to metres behind the front.
    // Keep the breaker in shore coordinates so it rolls in before run-up.
    const behind = column.mul(coast.z).max(distanceToLand.sub(4));
    const ebb = varying(sin(wave.phase));
    const surge = varying(cos(wave.phase));
    const patch = coast.w.add(a.z.sub(0.5));
    const ragged = b.z.sub(0.5);
    const front = smoothstep(0.12, 1.06, behind.sub(patch.mul(0.85)).sub(ragged.mul(1.5))).oneMinus();
    const roll = distanceToLand.sub(4).sub(ebb.mul(2.8)).add(patch.mul(1.6)).add(ragged);
    const breaker = smoothstep(0.04, 0.98, roll.abs()).oneMinus()
      .mul(smoothstep(-0.05, 0.85, surge.negate()));
    // Compress offshore texture coordinates on the ebb, stretching the
    // drifting filaments down the beach. Warp with the larger ripple layer.
    const offshore = varying(rest.div(length(rest).max(1)));
    const pull = positionWorld.y.mul(9).sub(distanceToLand.clamp(-3, 5).mul(ebb.mul(0.21).add(0.25)));
    const flow = restUV.add(offshore.mul(pull)).mul(0.29).add(this.washDrift).add(a.xy.mul(0.063));
    const sheet = texture(this.normals, flow);
    const detail = smoothstep(6, 32, distance).oneMinus();
    const lace = sheet.a.mul(detail);
    const islands = smoothstep(-0.23, 0.16, patch.add(ragged));
    // 1 through the rush and the first moments of the drain; 0 to 1 as the
    // drain runs on, so the lace it leaves thins out down the beach.
    const pi = Math.PI;
    const rushing = varying(wave.phase.greaterThan(pi)
      .select(smoothstep(pi, pi + 0.5, wave.phase), smoothstep(1.3, 0.1, wave.phase)));
    const draining = varying(wave.phase.greaterThan(pi)
      .select(smoothstep(pi + 0.9, pi, wave.phase), smoothstep(0.3, pi, wave.phase)));
    const thin = draining.mul(0.16);
    const trail = smoothstep(thin.add(0.07), thin.add(0.27), sheet.z.sub(0.5).add(ragged.mul(0.6)))
      .mul(smoothstep(0.6, 3.8, behind).oneMinus()).mul(lace);
    const ridge = front.mul(ebb.mul(-0.26).add(0.72)).add(breaker.mul(0.55));
    // A thin bright lip leads the rush right at the water's edge.
    const lip = smoothstep(0.02, 0.07, behind).mul(smoothstep(0.45, 0.14, behind.sub(ragged.mul(0.24))))
      .mul(rushing).mul(lace.mul(0.45).add(0.62));
    const coverage = ridge.mul(lace.mul(0.7).add(0.67)).add(trail.mul(0.77))
      .mul(islands).mul(smoothstep(0, 0.12, behind)).max(lip).saturate();
    // The key also drives specular moonlight. Diffuse foam receives only
    // a small fraction of that radiance and the night sky fill.
    const white = this.sunColor.rgb.mul(0.52).add(this.fogColor.rgb.mul(0.48))
      .mul(mix(1, 0.055, moon))
      .mul(vec3(0.87, 0.96, 1));
    const haze = exp(distance.sub(45).max(0).mul(-0.00115)).oneMinus();
    // Fade to the sky's own colour at the horizon in this direction, so the sea
    // meets the sky without a seam.
    const horizon = this.options.skyColor(normalize(vec3(view.x.negate(), 0.004, view.z.negate())));
    const above = mix(mix(water, white, coverage), horizon, haze);
    const cosIn = dot(view.negate(), normal).saturate();
    const critical = Math.sqrt(1 - 1 / 1.333 ** 2);
    const window = smoothstep(critical, critical + 0.032, cosIn);
    // Above the critical angle the underside reflects the submerged shelf.
    // Estimate one bottom intersection, then attenuate its return through water.
    const bouncePath = column.div(ray.y.negate().max(0.08)).min(30);
    const bounce = positionWorld.xz.add(ray.xz.mul(bouncePath));
    const floorDepth = coastAt(bounce).x.max(0);
    const floorLight = texture(this.normals, bounce.div(9.3)).z.mul(0.32).add(0.84);
    const reflectedSand = color(0xd9caa0).mul(floorLight).mul(sun.add(this.fogColor.rgb.mul(0.18)));
    const internal = mix(this.waterColor.rgb.mul(vec3(0.32, 1.38, 1.24)), reflectedSand,
      exp(vec3(-1.3, -0.42, -0.33).mul(floorDepth.add(bouncePath))));
    const below = mix(internal, sky.mul(vec3(0.7, 1.06, 1.15)).add(internal.mul(0.25)), window);
    // The same water sheet extends under the island. Only excavations expose
    // this part; still at sea level, with ripples but no reflected sky.
    const poolNormal = normalize(vec3(ripples.x, 0.62, ripples.y));
    const incidence = dot(poolNormal, view).abs();
    const pool = mix(vec3(0.004, 0.074, 0.09), vec3(0.002, 0.005, 0.014), incidence.oneMinus().pow(4))
      .add(vec3(0.08, 0.23, 0.28).mul(smoothstep(0.073, 0.17, ripples.length())));
    const gleam = incidence.pow(12).mul(1.8).add(incidence.mul(0.65)).add(0.08);
    material.colorNode = depth.lessThan(-1.5).select(pool.add(torchLight().mul(gleam).mul(vec3(0.06, 0.41, 0.57))), frontFacing.select(above, below));

    const film = new NodeMaterial();
    film.transparent = true;
    film.depthWrite = false;
    film.polygonOffset = true;
    film.polygonOffsetFactor = -1;
    film.polygonOffsetUnits = -1;
    // Sand the drain has just uncovered stays glazed for a second or two.
    const wash = wetting(positionWorld.y, swashNode(positionWorld.xz));
    const inland = coastAt(positionWorld.xz).y.negate();
    const sheen = wash.fresh(0.9).mul(wash.reach).mul(smoothstep(5, 7, inland).oneMinus()).mul(0.7);
    const reflected = vec3(view.x.negate(), view.y.abs(), view.z.negate());
    // Leave the island's wet albedo visible through a grazing sky reflection.
    const shine = dot(reflected, this.sunDirection).saturate().pow(420);
    film.colorNode = this.options.skyColor(reflected).add(this.sunColor.rgb.mul(shine));
    film.opacityNode = sheen.mul(view.y.abs().oneMinus().pow(4).mul(0.58).add(0.045));
    const segments = TIERS[this.options.tier].islandSegments;
    this.film = new Mesh(wetBeach(this.options.heightAt, TERRAIN_HALF_SIZE, segments), film);
    this.mesh.add(this.film);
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
    this.shore.dispose();
    this.shore = this.makeShore();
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
  }

  /** Approximate surface at the eye, omitting horizontal chop and short FFT waves. */
  surfaceHeight(x: number, z: number) {
    const depth = -this.options.heightAt(x, z);
    if (depth <= -2) return 0;
    const smooth = (v: number) => {
      const f = Math.max(0, Math.min(1, v));
      return f * f * (3 - 2 * f);
    };
    const runup = swashLevel(x, z, this.seconds) * (1 - smooth((depth - 0.08) / 0.77)) * smooth(depth + 2);
    return runup + (0.05 * smooth(depth / 0.5) + 0.95 * Math.pow(smooth(depth / 4), 0.75)) * this.surface.heightAt(x, z);
  }

  update(renderer: WebGPURenderer, camera: Camera): void {
    camera.getWorldPosition(this.mesh.position);
    this.mesh.position.y = 0;
    this.mesh.position.divideScalar(this.step).round().multiplyScalar(this.step);
    this.film.position.copy(this.mesh.position).negate();
    if (this.surface.passes.length) renderer.compute(this.surface.passes);
  }

  private releaseSurface() {
    this.mesh.remove(this.film);
    this.film.geometry.dispose();
    this.film.material.dispose();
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
