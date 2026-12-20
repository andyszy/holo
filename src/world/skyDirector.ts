/**
 * Chooses and drives the sky: Cloud Lab's volumetric clouds (cloudSky.ts and
 * labSky.ts) on WebGPU at the high and medium tiers, three's SkyMesh (sky.ts)
 * on the low tier and on WebGL2. Whichever is in use also sets the sun, moon and
 * sky-fill lights, the exposure and the sea's light, so the island, the water
 * and the sky agree.
 */
import { Euler, Vector2, Vector3, type PerspectiveCamera } from "three";
import { AgXToneMapping, type Node, type WebGPURenderer } from "three/webgpu";
import { mix, smoothstep, vec3 } from "three/tsl";

import { CloudSky } from "./cloudSky";
import { daylightFromSun } from "./clock";
import { LabSky, installFilmToneMapping, nightVision } from "./labSky";
import type { QualitySettings } from "./quality";
import { Sky } from "./sky";
import { StarAtlas } from "./starAtlas";
import { StewardSky } from "./beings/stewardSky";
import { WeatherClock, newWeather } from "./weather";

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
};

/** How much wider than the camera Cloud Lab draws, as a ratio of tan(fov/2). */
const FOV_MARGIN = 1.22;
/** Cloud Lab redraws at least this often in world seconds (20 Hz)... */
const REDRAW_SECONDS = 0.05;
/** ...or when the view has turned this far since its last picture (radians, inside the margin). */
const REDRAW_TURN = (4 * Math.PI) / 180;
/** Cloud deck resolution relative to Cloud Lab's (the tier's cloud scale), per axis. */
const DECK_SCALE = 0.95;

export type CloudMode = "auto" | "lab" | "mesh";

/** The steward's radiance scale: by night in the sky's own units, by day as a share of the horizon's brightness. */
const STEWARD_NIGHT_GAIN = 0.85;
const STEWARD_DAY_GAIN = 1.6;

/** Light the sea should use: direction and colour of its highlight. */
export interface SeaLight {
  direction: Vector3;
  color: [number, number, number];
  /** 0..1, how much daylight there is (water body colour). */
  daylight: number;
}

export class SkyDirector {
  /** The steward on the pole, drawn inside whichever sky is in use (src/world/beings/stewardSky.ts). */
  readonly steward = new StewardSky();
  /** three's SkyMesh sky; its lights are used in both modes. */
  readonly atlas = new StarAtlas();
  readonly sky = new Sky(this.steward, this.atlas);
  readonly lab: LabSky | null = null;
  readonly clouds: CloudSky | null = null;
  readonly seaLight: SeaLight = { direction: new Vector3(0, 1, 0), color: [1, 1, 1], daylight: 1 };

  private readonly euler = new Euler(0, 0, 0, "YXZ");
  private readonly lightDir = new Vector3();
  private sunY = 1;
  /** Luminance of the rig's skylight, for the water body colour. */
  skyLum = 0.5;
  private readonly size = new Vector2();
  private cloudSettings: QualitySettings["clouds"];
  private readonly weatherClock: WeatherClock;
  readonly weather = newWeather();
  private drawn = false;
  private drewThisFrame = false;
  private drawnTime = 0;
  private drawnYaw = 0;
  private drawnPitch = 0;
  private drawnFov = 0;
  private drawnAspect = 0;
  private drawnWidth = 0;

  constructor(
    private readonly renderer: WebGPURenderer,
    quality: QualitySettings,
    mode: CloudMode,
    seed: number,
  ) {
    const webgpu = (renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend === true;
    this.weatherClock = new WeatherClock(seed);
    this.cloudSettings = quality.clouds ?? (mode === "lab" ? { scale: 0.2, quality: 0 } : null);
    const useLab = mode === "lab" || (mode === "auto" && webgpu && quality.clouds !== null);
    if (useLab) {
      this.clouds = new CloudSky(this.cloudSettings ?? { scale: 0.2, quality: 0 }, "cumulus", seed);
      this.lab = new LabSky(this.clouds.canvas, this.steward, this.atlas);
      installFilmToneMapping(renderer);
    } else {
      renderer.toneMapping = AgXToneMapping;
    }
  }

  /** The object to add to the scene as the sky. */
  get mesh() {
    return this.lab ? this.lab.mesh : this.sky.mesh;
  }

  async init(): Promise<void> {
    if (this.clouds) await this.clouds.init();
  }

  /** Sky radiance for a world direction, in scene units, for reflections and fog. */
  skyColor = (dir: Node<"vec3">): Node<"vec3"> => {
    if (this.lab) return this.lab.reflectedRadiance(dir);
    // SkyMesh path: a simple gradient that follows the day.
    const day = this.sky.daylightUniform;
    // Pale at the very horizon (where the sea's haze meets SkyMesh), a clear
    // saturated blue a few degrees up, which is what most of the sea reflects.
    const horizon = mix(vec3(0.004, 0.006, 0.012), vec3(0.95, 1.15, 1.45), day);
    const low = mix(vec3(0.002, 0.003, 0.008), vec3(0.22, 0.44, 0.86), day);
    const zenith = mix(vec3(0.001, 0.0015, 0.004), vec3(0.08, 0.2, 0.6), day);
    const y = dir.y.max(0);
    // The sea's haze probes the sky just above the horizon (y < 0.01; its
    // reflections never look below 0.015): there SkyMesh is near white, far
    // brighter than this model, so match it or the sea ends in a grey band.
    const haze = smoothstep(0.012, 0.005, y).mul(1.7).add(1);
    return mix(mix(horizon.mul(haze), low, smoothstep(0.0, 0.08, y)), zenith, smoothstep(0.06, 0.6, y));
  };

  setQuality(quality: QualitySettings): void {
    if (this.clouds && quality.clouds) {
      this.cloudSettings = quality.clouds;
      this.clouds.setSettings(quality.clouds);
    }
  }

  get settings(): { width: number; height: number; quality: number } | null {
    if (!this.clouds || !this.cloudSettings) return null;
    return { width: this.clouds.canvas.width, height: this.clouds.canvas.height, quality: this.cloudSettings.quality };
  }

  /** Set everything for sun and moon directions and the day phase. */
  update(sun: Vector3, moon: Vector3, phase: number): void {
    this.atlas.turn(phase);
    this.sunY = sun.y;
    const sky = this.sky;
    sky.update(sun, moon);
    const daylight = daylightFromSun(sun.y);

    if (!this.clouds || !this.lab) {
      // SkyMesh path: as before.
      this.renderer.toneMappingExposure = 0.55 + 0.75 * (1 - daylight);
      const sunUp = smooth(-0.04, 0.08, sun.y);
      const moonUp = smooth(-0.04, 0.1, moon.y) * (1 - sunUp);
      const warm = smooth(0.0, 0.35, sun.y);
      if (sunUp >= moonUp) {
        this.seaLight.direction.copy(sun);
        this.seaLight.color = [sunUp, (0.55 + 0.4 * warm) * sunUp, (0.3 + 0.62 * warm) * sunUp];
      } else {
        this.seaLight.direction.copy(moon);
        this.seaLight.color = [0.15 * moonUp, 0.175 * moonUp, 0.225 * moonUp];
      }
      this.seaLight.daylight = daylight;
      this.steward.update(sun, 1 - daylight, 0.9 + 2.6 * daylight, this.motion, this.motionDt);
      return;
    }

    const light = this.clouds.updateLight(sun, moon, phase < 0.5);
    const r = light.rig;
    const body = light.moonlit ? moon : sun;
    this.lightDir.copy(body);
    this.renderer.toneMappingExposure = Math.pow(2, light.exposure);

    // The key light is Cloud Lab's direct beam: same colour, same units.
    const up = smooth(-0.03, 0.06, body.y);
    const key = sky.sunLight;
    key.color.setRGB(r.direct[0], r.direct[1], r.direct[2]);
    key.intensity = Math.PI * (light.moonlit ? 0.35 : 0.62) * up;
    key.position.copy(body).multiplyScalar(400);
    sky.moonLight.intensity = 0;
    // Sky fill from the rig's scattered skylight and ground bounce.
    sky.ambient.color.setRGB(r.sky[0], r.sky[1], r.sky[2]);
    sky.ambient.groundColor.setRGB(r.bounce[0] * 1.6, r.bounce[1] * 1.5, r.bounce[2] * 1.3);
    sky.ambient.intensity = Math.PI * (light.moonlit ? 0.4 : 0.55);
    this.lab.night.value = smooth(-2, -12, (Math.asin(Math.max(-1, Math.min(1, sun.y))) * 180) / Math.PI);
    nightVision.value = this.lab.night.value;
    this.skyLum = 0.2126 * r.sky[0] + 0.7152 * r.sky[1] + 0.0722 * r.sky[2];

    this.seaLight.direction.copy(body);
    this.seaLight.color = [r.direct[0] * up, r.direct[1] * up, r.direct[2] * up];
    this.seaLight.daylight = daylight;
    // The steward is as bright as the sky round it by day, and lights itself at night.
    const horizonLum = 0.2126 * r.horizon[0] + 0.7152 * r.horizon[1] + 0.0722 * r.horizon[2];
    const night = this.lab.night.value;
    this.steward.update(sun, night, STEWARD_NIGHT_GAIN * night + horizonLum * STEWARD_DAY_GAIN * (1 - night), this.motion, this.motionDt);
  }

  private motion = 0;
  private motionDt = 0;

  /** World time that drives things moving on their own (World.seek's `motion`), for the steward's slow turning. */
  setMotion(t: number): void {
    const dt = t - this.motion;
    this.motionDt = dt > 0 && dt < 1 ? dt : 0;
    this.motion = t;
  }

  /**
   * Draw Cloud Lab for this camera and hand the picture to three. Returns false
   * when the sky has no Cloud Lab.
   */
  renderClouds(camera: PerspectiveCamera, t: number): boolean {
    const clouds = this.clouds;
    const lab = this.lab;
    if (!clouds || !lab || !clouds.ready) return false;
    const size = this.renderer.getDrawingBufferSize(this.size);
    clouds.resize(size.x, size.y);
    this.euler.setFromQuaternion(camera.quaternion, "YXZ");
    const yaw = this.euler.y;
    const pitch = this.euler.x;
    // Cloud Lab draws a slightly wider view than the camera's, so the frame's
    // edges sit inside its picture and its own edge fade is never on screen.
    const fov = (2 * Math.atan(Math.tan((camera.fov * Math.PI) / 360) * FOV_MARGIN) * 180) / Math.PI;
    const w = this.weatherClock.at(t, this.weather);
    lab.setWeather(w.cover, w.cirrus, w.build, w.driftX, w.driftZ);
    lab.renderDeck(this.renderer, camera, size.x, size.y, DECK_SCALE * (this.cloudSettings?.scale ?? 0.18));

    // Cloud Lab is the costliest thing in the frame. Its picture carries the
    // camera it was drawn with, and the sky shader maps every direction back
    // into it, so an older picture stays correct while the view has turned
    // less than the picture's margin. Redraw at 20 Hz of world time, or at once
    // when the view turns further, the lens changes or time jumps.
    const turned = Math.abs(Math.atan2(Math.sin(yaw - this.drawnYaw), Math.cos(yaw - this.drawnYaw)));
    const dt = t - this.drawnTime;
    const stale =
      !this.drawn ||
      dt < 0 ||
      dt >= REDRAW_SECONDS ||
      turned > REDRAW_TURN ||
      Math.abs(pitch - this.drawnPitch) > REDRAW_TURN * 0.7 ||
      fov !== this.drawnFov ||
      camera.aspect !== this.drawnAspect ||
      clouds.canvas.width !== this.drawnWidth;
    this.drewThisFrame = stale;
    if (!stale) return true;
    lab.update(clouds.light, this.lightDir, yaw, pitch, fov, camera.aspect);
    clouds.setWeather(w.build);
    clouds.draw(t, yaw, pitch, fov);
    lab.pictureUpdated();
    this.drawn = true;
    this.drawnTime = t;
    this.drawnYaw = yaw;
    this.drawnPitch = pitch;
    this.drawnFov = fov;
    this.drawnAspect = camera.aspect;
    this.drawnWidth = clouds.canvas.width;
    return true;
  }

  finishClouds(): void {
    if (this.drewThisFrame) this.clouds?.finish();
  }

  dispose(): void {
    this.atlas.dispose();
    this.sky.dispose();
    this.lab?.dispose();
    this.clouds?.dispose();
  }
}
