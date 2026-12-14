/**
 * Cloud Lab sky: Lovis Odin's volumetric cloud renderer (public/vendor/cloud-lab,
 * see its CREDITS) drawn on its own offscreen WebGL 2 canvas, then used as the
 * sky behind the island and the sea.
 *
 * Cloud Lab owns its canvas and returns a finished, tone-mapped picture. Holo
 * drives it as a pure function of world time: the caller hands in the world
 * clock, the sun and moon directions and the camera's rotation and field of
 * view. Its camera stays fixed in position (a few hundred metres of ghost travel
 * is nothing against clouds kilometres away), so a still camera keeps
 * accumulating detail and a turning one resets only its history.
 *
 * Cloud Lab's world is left-handed: it looks along +Z with +X to the right.
 * Holo's (three's) camera looks along -Z with +X to the right, so a Holo
 * direction (x, y, z) is (x, y, -z) in Cloud Lab. With Holo's north at -Z, Cloud
 * Lab's +Z is north and its "bearing" is a compass bearing.
 */
import type { Vector3 } from "three";

/** The numeric fields of one Cloud Lab lighting rig. */
export interface CloudRig {
  zenith: [number, number, number];
  horizon: [number, number, number];
  below: [number, number, number];
  direct: [number, number, number];
  sky: [number, number, number];
  bounce: [number, number, number];
  mist: number;
  halo: number;
}

interface CloudLabCamera {
  position: [number, number, number];
  yaw: number;
  pitch: number;
  fov: number;
}

interface CloudLabRenderer {
  draw(
    state: Record<string, unknown>,
    camera: CloudLabCamera,
    seconds: number,
    options?: { quality?: number; accumulate?: boolean; history?: number },
  ): HTMLCanvasElement | OffscreenCanvas;
  dispose(): void;
}

interface CloudLabModule {
  createCloudRenderer(canvas: HTMLCanvasElement | OffscreenCanvas): Promise<CloudLabRenderer>;
  lighting: Record<string, CloudRig & { name: string; bearing: number; elevation: number }>;
  scene(options: Record<string, unknown>): Record<string, unknown>;
}

const RIG_KEY = "holo";
const DEG = 180 / Math.PI;

const clamp01 = (x: number) => Math.min(Math.max(x, 0), 1);
const smooth = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

function mixRig(a: CloudRig, b: CloudRig, t: number, out: CloudRig): CloudRig {
  const v3 = (p: [number, number, number], q: [number, number, number], o: [number, number, number]) => {
    o[0] = p[0] + (q[0] - p[0]) * t;
    o[1] = p[1] + (q[1] - p[1]) * t;
    o[2] = p[2] + (q[2] - p[2]) * t;
  };
  v3(a.zenith, b.zenith, out.zenith);
  v3(a.horizon, b.horizon, out.horizon);
  v3(a.below, b.below, out.below);
  v3(a.direct, b.direct, out.direct);
  v3(a.sky, b.sky, out.sky);
  v3(a.bounce, b.bounce, out.bounce);
  out.mist = a.mist + (b.mist - a.mist) * t;
  out.halo = a.halo + (b.halo - a.halo) * t;
  return out;
}

function copyRig(r: CloudRig): CloudRig {
  return {
    zenith: [...r.zenith],
    horizon: [...r.horizon],
    below: [...r.below],
    direct: [...r.direct],
    sky: [...r.sky],
    bounce: [...r.bounce],
    mist: r.mist,
    halo: r.halo,
  };
}

/** Per-tier Cloud Lab settings. */
export interface CloudSkySettings {
  /** Cloud Lab canvas size as a fraction of the main drawing buffer, per axis. */
  scale: number;
  /** Cloud Lab quality: 0 favours motion, 1 live detail. */
  quality: 0 | 1;
}

/** What the light in the sky is doing at one moment: the blended rig and its direction. */
export interface SkyLight {
  rig: CloudRig;
  /** Unit vector (Holo world space) toward the light Cloud Lab shades with. */
  bearingDeg: number;
  elevationDeg: number;
  /** True when the moon, not the sun, lights the clouds. */
  moonlit: boolean;
  /** Exposure in stops: night is opened up as an eye adapts. */
  exposure: number;
}

/**
 * Blend Cloud Lab's lighting rigs across the day from the sun and moon
 * directions. Pure function of its inputs.
 */
export function skyLightFor(
  rigs: Record<string, CloudRig>,
  sun: Vector3,
  moon: Vector3,
  morning: boolean,
  out: SkyLight,
): SkyLight {
  const sunEl = Math.asin(Math.max(-1, Math.min(1, sun.y))) * DEG;
  const r = out.rig;
  // High sun: alpine. Low sun: gold, softening into dawn pastel in the morning
  // or afterglow ember in the evening. Below the horizon: moonlight.
  const low = morning ? rigs.dawn! : rigs.ember!;
  if (sunEl >= 12) {
    mixRig(rigs.gold!, rigs.alpine!, smooth(12, 40, sunEl), r);
  } else if (sunEl >= 2) {
    mixRig(low, rigs.gold!, smooth(2, 12, sunEl), r);
  } else {
    // Twilight: the low rig fades into moonlight between 2 and -9 degrees.
    mixRig(rigs.moon!, low, smooth(-9, 2, sunEl), r);
  }
  // Twilight sky after the sun is down: no direct beam from the sun.
  const sunBeam = smooth(-4, 0.5, sunEl);
  const moonlit = sunEl < -4;
  const body = moonlit ? moon : sun;
  const el = Math.asin(Math.max(-1, Math.min(1, body.y))) * DEG;
  if (moonlit) {
    // The moon below the horizon lights nothing directly.
    const up = smooth(-3, 6, el);
    for (let i = 0; i < 3; i++) r.direct[i] = rigs.moon!.direct[i]! * (0.08 + 0.92 * up);
    r.halo = rigs.moon!.halo * up;
  } else {
    const k = 0.04 + 0.96 * sunBeam;
    for (let i = 0; i < 3; i++) r.direct[i] = r.direct[i]! * k;
  }
  out.moonlit = moonlit;
  // Compass bearing: from north (Holo -Z) toward east (+X).
  out.bearingDeg = Math.atan2(body.x, -body.z) * DEG;
  out.elevationDeg = Math.max(-35, Math.min(89, el));
  // Open the eye at night, as World's exposure did for the old sky.
  out.exposure = 1.2 * (1 - smooth(-10, 4, sunEl));
  return out;
}

export function newSkyLight(): SkyLight {
  const z = (): [number, number, number] => [0, 0, 0];
  return {
    rig: { zenith: z(), horizon: z(), below: z(), direct: z(), sky: z(), bounce: z(), mist: 0, halo: 0 },
    bearingDeg: 0,
    elevationDeg: 10,
    moonlit: false,
    exposure: 0,
  };
}

/**
 * Where the Cloud Lab camera sits, in kilometres: the cumulus formation stands
 * about 16 km north-east of the island (Cloud Lab +X east, +Z north).
 */
const EYE_KM: [number, number, number] = [-9, -0.3, -13];

export class CloudSky {
  readonly canvas: HTMLCanvasElement;
  readonly light = newSkyLight();
  rigs: Record<string, CloudRig> = {};

  private renderer: CloudLabRenderer | null = null;
  private mod: CloudLabModule | null = null;
  private state: Record<string, unknown> = {};
  private lastTime: number | null = null;
  private settings: CloudSkySettings;
  private gl: WebGL2RenderingContext | null = null;
  private readonly pixel = new Uint8Array(4);

  constructor(
    settings: CloudSkySettings,
    readonly cloud: string,
    readonly seed: number,
  ) {
    this.settings = settings;
    this.canvas = document.createElement("canvas");
    this.canvas.width = 2;
    this.canvas.height = 2;
  }

  async init(): Promise<void> {
    const url = "/vendor/cloud-lab/index.mjs";
    const mod = (await import(/* webpackIgnore: true */ /* turbopackIgnore: true */ url)) as CloudLabModule;
    this.mod = mod;
    for (const [key, rig] of Object.entries(mod.lighting)) {
      if (key !== RIG_KEY) this.rigs[key] = copyRig(rig);
    }
    // Rig values are read by reference each draw; this object is mutated in place.
    mod.lighting[RIG_KEY] = { ...this.light.rig, name: "Holo", bearing: 0, elevation: 10 };
    this.renderer = await mod.createCloudRenderer(this.canvas);
    this.gl = this.canvas.getContext("webgl2");
    this.state = mod.scene({
      cloud: this.cloud,
      lighting: RIG_KEY,
      seed: this.seed,
      density: 0.6,
      erosion: 1.7,
      wind: 1,
      shear: 0.36,
      lift: 0.45,
      swirl: 0.3,
      haze: 0.9,
      rays: 0.7,
      exposure: 0,
    });
  }

  get ready(): boolean {
    return this.renderer !== null;
  }

  setSettings(settings: CloudSkySettings): void {
    this.settings = settings;
  }

  /**
   * Let the weather swell or thin the formation. Quantized: each change clears
   * Cloud Lab's temporal history, so it may only step a few times an hour.
   */
  setWeather(build: number): void {
    const q = (v: number) => Math.round(v * 10) / 10;
    this.state.density = q(0.45 + 0.35 * build);
    this.state.lift = q(0.35 + 0.4 * build);
  }

  /** Size the Cloud Lab canvas for a main drawing buffer of w by h pixels. */
  resize(w: number, h: number): void {
    const cw = Math.max(16, Math.round(w * this.settings.scale));
    const ch = Math.max(16, Math.round(h * this.settings.scale));
    if (this.canvas.width !== cw || this.canvas.height !== ch) {
      this.canvas.width = cw;
      this.canvas.height = ch;
    }
  }

  /** Update the blended rig from the sun and moon. Pure function of its inputs. */
  updateLight(sun: Vector3, moon: Vector3, morning: boolean): SkyLight {
    if (this.rigs.alpine) skyLightFor(this.rigs, sun, moon, morning, this.light);
    return this.light;
  }

  /**
   * Draw the clouds for world time `t` with a camera of the given yaw and pitch
   * (Holo's ghost convention: yaw 0 looks north along -Z) and vertical fov in
   * degrees.
   */
  draw(t: number, yaw: number, pitch: number, fovDeg: number): void {
    if (!this.renderer || !this.mod) return;
    const live = this.mod.lighting[RIG_KEY]!;
    Object.assign(live, this.light.rig);
    // Quantize the light direction: each change re-bakes Cloud Lab's light
    // volume. A quarter degree is under a pixel of shading change.
    const q = (v: number) => Math.round(v * 4) / 4;
    this.state.bearing = q(this.light.bearingDeg);
    this.state.elevation = q(this.light.elevationDeg);
    this.state.exposure = this.light.exposure;
    // A jump in time (seek, reload) clears the temporal history.
    const jump = this.lastTime === null || Math.abs(t - this.lastTime) > 2;
    this.lastTime = t;
    const camera: CloudLabCamera = { position: EYE_KM, yaw: -yaw, pitch, fov: fovDeg };
    this.renderer.draw(this.state, camera, t, { quality: this.settings.quality, accumulate: !jump, history: 0.85 });
  }

  /** Block until Cloud Lab's GPU work is done (bench timing only). */
  finish(): void {
    const gl = this.gl;
    if (gl) gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, this.pixel);
  }

  dispose(): void {
    this.renderer?.dispose();
    this.renderer = null;
  }
}
