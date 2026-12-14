/**
 * The world scene. Everything visible is a pure function of world-clock time:
 * the owner calls `seek(t)` with a clock value it got from outside, then
 * `render(camera)`. Nothing in here reads the wall clock or unseeded randomness.
 */
import { PCFShadowMap, Scene, Vector3, type PerspectiveCamera } from "three";
import { AgXToneMapping, type WebGPURenderer } from "three/webgpu";

import type { NaturalLaw } from "@/law/types";
import { dayPhase, moonDirection, sunDirection } from "./clock";
import { Island } from "./island";
import type { QualitySettings } from "./quality";
import { setShaderTime } from "./shaderTime";
import { Sky } from "./sky";
import { Water } from "./water";

export const WORLD_SEED = 0x401011;

const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
};

export interface WorldOptions {
  renderer: WebGPURenderer;
  law: NaturalLaw;
  quality: QualitySettings;
  seed?: number;
}

export class World {
  readonly scene = new Scene();
  readonly island: Island;
  readonly water: Water;
  readonly sky = new Sky();

  private readonly renderer: WebGPURenderer;
  private readonly law: NaturalLaw;
  private quality: QualitySettings;
  private readonly sun = new Vector3();
  private readonly moon = new Vector3();
  private time = 0;

  constructor(options: WorldOptions) {
    const { renderer, law, quality } = options;
    const seed = options.seed ?? WORLD_SEED;
    this.renderer = renderer;
    this.law = law;
    this.quality = quality;

    renderer.toneMapping = AgXToneMapping;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = PCFShadowMap;

    this.island = new Island(seed, quality.islandSegments);
    this.water = new Water(seed + 1, quality.waterResolutionScale);

    const sky = this.sky;
    const sunLight = sky.sunLight;
    const shadow = sunLight.shadow;
    shadow.camera.left = -170;
    shadow.camera.right = 170;
    shadow.camera.top = 170;
    shadow.camera.bottom = -170;
    shadow.camera.near = 10;
    shadow.camera.far = 700;
    shadow.bias = -0.0004;
    shadow.normalBias = 0.06;
    shadow.mapSize.set(quality.shadowMapSize, quality.shadowMapSize);

    this.scene.add(sky.mesh, this.island.mesh, this.water.mesh);
    this.scene.add(sunLight, sunLight.target, sky.moonLight, sky.moonLight.target, sky.ambient);
  }

  /** Ground height under (x, z), never below the sea floor. */
  groundHeight(x: number, z: number): number {
    return this.island.shape.heightAt(x, z);
  }

  /** Set every time-dependent part of the scene to world time `t` (seconds). */
  seek(t: number): void {
    this.time = t;
    const day = this.law.time.dayLengthSeconds;
    const phase = dayPhase(t, day);
    sunDirection(t, day, this.sun);
    moonDirection(t, day, this.moon);

    setShaderTime(t);
    this.sky.update(this.sun, this.moon, phase);
    // Keep the lights a fixed distance from the island, pointing at its middle.
    this.sky.sunLight.position.copy(this.sun).multiplyScalar(400);
    this.sky.moonLight.position.copy(this.moon).multiplyScalar(400);

    // Exposure follows the sun, as an eye adapts: brighter at night.
    const daylight = smoothstep(-0.14, 0.12, this.sun.y);
    this.renderer.toneMappingExposure = 0.55 + 0.75 * (1 - daylight);

    // Water takes its highlight from whichever of sun and moon is up.
    const sunUp = smoothstep(-0.04, 0.08, this.sun.y);
    const moonUp = smoothstep(-0.04, 0.1, this.moon.y) * (1 - sunUp);
    const warm = smoothstep(0.0, 0.35, this.sun.y);
    if (sunUp >= moonUp) {
      this.water.sunDirection.value.copy(this.sun);
      this.water.sunColor.value.setRGB(1.0, 0.55 + 0.4 * warm, 0.3 + 0.62 * warm).multiplyScalar(sunUp);
    } else {
      this.water.sunDirection.value.copy(this.moon);
      this.water.sunColor.value.setRGB(0.6, 0.7, 0.9).multiplyScalar(0.25 * moonUp);
    }
    this.water.waterColor.value.setRGB(0.02, 0.1, 0.12).multiplyScalar(0.04 + 0.96 * daylight);
    this.water.seek(t);
  }

  get currentTime(): number {
    return this.time;
  }

  setQuality(quality: QualitySettings, devicePixelRatio: number): void {
    this.quality = quality;
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, quality.maxPixelRatio));
    this.sky.sunLight.shadow.mapSize.set(quality.shadowMapSize, quality.shadowMapSize);
    this.water.resolutionScale = quality.waterResolutionScale;
    this.island.setSegments(quality.islandSegments);
  }

  get qualityName(): string {
    return this.quality.name;
  }

  render(camera: PerspectiveCamera): void {
    this.renderer.render(this.scene, camera);
  }

  dispose(): void {
    this.island.dispose();
    this.water.dispose();
    this.sky.dispose();
  }
}
