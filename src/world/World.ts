/**
 * The world scene. Everything visible is a pure function of world-clock time:
 * the owner calls `seek(t)` with a clock value it got from outside, then
 * `render(camera)`. Nothing in here reads the wall clock or unseeded randomness.
 */
import { BufferGeometry, Float32BufferAttribute, Mesh, PCFShadowMap, Scene, Vector3, type PerspectiveCamera } from "three";
import { caveMaterial } from "./caveMaterial";
import { Flashlight } from "./flashlight";
import { Surfaces } from "./surfaces";
import { type Cave, type Tile, CELL, atCell, capHeight, capTiles, caveTriangles, key, tiles } from "../hooks/caves";
import type { WebGPURenderer } from "three/webgpu";

import type { NaturalLaw } from "@/law/types";
import { dayPhase, moonDirection, sunDirection } from "./clock";
import { Glass } from "./glass";
import { Grass } from "./grass";
import { covered, mount } from "./hanok/village";
import { Ground, Scatter } from "./scatter";
import { Island, TERRAIN_HALF_SIZE } from "./island";
import type { QualitySettings } from "./quality";
import { setShaderSun, setShaderTime } from "./shaderTime";
import type { Sky } from "./sky";
import { SkyDirector, type CloudMode } from "./skyDirector";
import { Underwater } from "./underwater";
import { Water } from "./water";

export const WORLD_SEED = 0x401011;
/** Layer for small ground cover, drawn by the eye but not by the sea's reflection. */
const DETAIL_LAYER = 1;

export interface WorldOptions {
  renderer: WebGPURenderer;
  law: NaturalLaw;
  quality: QualitySettings;
  seed?: number;
  /** "auto": Cloud Lab on WebGPU at tiers that allow it; "lab" forces it; "mesh" forces SkyMesh. */
  clouds?: CloudMode;
}

export class World {
  readonly scene = new Scene();
  readonly flashlight = new Flashlight();
  readonly village: ReturnType<typeof mount>;
  readonly island: Island;
  readonly grass: Grass;
  readonly scatter: Scatter;
  private readonly ground: Ground;
  readonly passages = new Map<string, Tile>();
  readonly surfaces = new Surfaces();
  private cuts = "[]";
  private rock?: Mesh<BufferGeometry, ReturnType<typeof caveMaterial>>;
  readonly water: Water;
  private readonly immersion = new Underwater();
  readonly director: SkyDirector;
  readonly sky: Sky;
  /** Liquid glass under the interface's chrome (src/world/glass.ts); off until the owner turns it on. */
  readonly glass = new Glass();

  private readonly renderer: WebGPURenderer;
  private readonly law: NaturalLaw;
  private quality: QualitySettings;
  private readonly sun = new Vector3();
  private readonly moon = new Vector3();
  private time = 0;
  /** How far the eye was under the sea in the last frame drawn, 0 (above) to 1 (under). The sound follows it. */
  underwaterAmount = 0;
  /** Objects layer hook (src/world/objects): called before each scene render with the camera. */
  readonly beforeRender: ((camera: PerspectiveCamera) => void)[] = [];

  constructor(options: WorldOptions) {
    const { renderer, law, quality } = options;
    const seed = options.seed ?? WORLD_SEED;
    this.renderer = renderer;
    this.law = law;
    this.quality = quality;

    this.director = new SkyDirector(renderer, quality, options.clouds ?? "auto", seed);
    this.sky = this.director.sky;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = PCFShadowMap;

    this.island = new Island(seed, quality.islandSegments);
    this.ground = new Ground(this.island.mesh.geometry);
    this.ground.covered = covered;
    this.village = mount(this.scene, (x, z) => this.ground.sample(x, z));
    this.grass = new Grass(seed, this.island.shape, this.ground, quality.name);
    this.scatter = new Scatter(seed, this.island.shape, this.ground, quality.name);
    this.scene.add(this.grass.group, this.scatter.group);
    // Ground cover is too small to see in the sea's mirror: keep it on layer 1,
    // which the reflection camera does not draw.
    for (const g of [this.grass.group, this.scatter.group]) g.traverse((o) => o.layers.set(DETAIL_LAYER));
    this.water = new Water({
      seed: seed + 1,
      tier: quality.name,
      compute: !!(renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend,
      resolutionScale: quality.waterResolutionScale,
      heightAt: (x, z) => this.island.shape.heightAt(x, z),
      skyColor: this.director.skyColor,
    });

    const sky = this.sky;
    const sunLight = sky.sunLight;
    const shadow = sunLight.shadow;
    shadow.camera.left = -95;
    shadow.camera.right = 95;
    shadow.camera.top = 95;
    shadow.camera.bottom = -95;
    shadow.camera.near = 10;
    shadow.camera.far = 700;
    shadow.bias = -0.0004;
    shadow.normalBias = 0.06;
    shadow.mapSize.set(quality.shadowMapSize, quality.shadowMapSize);

    this.scene.fogNode = this.immersion.fogNode;
    this.scene.add(this.director.mesh, this.island.mesh, this.water.mesh, this.flashlight.mesh);
    this.scene.add(sunLight, sunLight.target, sky.moonLight, sky.moonLight.target, sky.ambient);
  }

  private readonly caps = new Map<string, ReturnType<typeof capTiles>[number]>();

  setCaves(caves: Cave[]) {
    const signature = JSON.stringify(caves);
    if (signature === this.cuts) return;
    this.cuts = signature;
    const previous = new Map(this.passages);
    this.passages.clear();
    this.ground.holes.clear();
    this.caps.clear();
    const positions: number[] = [];
    const shading: number[] = [];
    for (const cave of caves) {
      const list = tiles(cave);
      const old = previous.get(key(list[0]!.i, list[0]!.j))?.cave;
      const same = old && JSON.stringify(old) === JSON.stringify(cave);
      for (const cap of capTiles(cave)) {
        const id = key(cap.i, cap.j);
        this.ground.holes.add(id);
        this.caps.set(id, cap);
      }
      for (const t of list) {
        const id = key(t.i, t.j);
        this.passages.set(id, same ? previous.get(id)! : t);
      }
      for (const value of caveTriangles(cave, shading)) positions.push(value);
    }
    if (this.rock) {
      this.scene.remove(this.rock);
      this.rock.geometry.dispose();
      this.rock.material.dispose();
      this.rock = undefined;
    }
    if (positions.length) {
      const geometry = new BufferGeometry();
      geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
      geometry.setAttribute("stone", new Float32BufferAttribute(shading, 3));
      geometry.computeVertexNormals();
      this.rock = new Mesh(geometry, caveMaterial());
      this.rock.castShadow = true;
      this.scene.add(this.rock);
    }
    const segments = caves.length ? 2 * TERRAIN_HALF_SIZE / CELL : this.quality.islandSegments;
    this.island.setSegments(segments, this.ground.holes);
    this.ground.setGeometry(this.island.mesh.geometry);
    this.village.fit();
    this.grass.setTier(this.quality.name);
    this.scatter.setTier(this.quality.name);
    this.shadowFresh = false;
  }

  /** Ground height under (x, z), never below the sea floor. */
  groundHeight(x: number, z: number): number {
    const paving = this.village.height(x, z);
    if (paving !== undefined) return paving;
    if (this.passages.size && Math.abs(x) < TERRAIN_HALF_SIZE && Math.abs(z) < TERRAIN_HALF_SIZE) {
      const cap = this.caps.get(atCell(x, z));
      return cap ? capHeight(cap, x, z) : this.ground.sample(x, z);
    }
    return this.island.shape.heightAt(x, z);
  }

  get canvas() {
    return this.renderer.domElement;
  }

  /** Set every time-dependent part of the scene to world time `t` (seconds). */
  private readonly shadowDir = new Vector3();
  private readonly shadowLast = new Vector3();
  private shadowFresh = false;

  /**
   * `t` places the sun, moon and sky. `motion` drives everything that moves on
   * its own (sea, grass, clouds); it is `t` unless the time of day is being
   * held while the world keeps moving.
   */
  seek(t: number, motion: number = t): void {
    this.time = motion;
    const day = this.law.time.dayLengthSeconds;
    const phase = dayPhase(t, day);
    sunDirection(t, day, this.sun);
    moonDirection(t, day, this.moon);

    setShaderTime(motion);
    setShaderSun(this.sun.y);
    this.director.setMotion(motion);
    this.director.update(this.sun, this.moon, phase);
    // Keep the lights a fixed distance from the island, pointing at its middle.
    if (!this.director.lab) {
      this.sky.sunLight.position.copy(this.sun).multiplyScalar(400);
      this.sky.moonLight.position.copy(this.moon).multiplyScalar(400);
    }

    this.grass.seek(this.sky);

    // The island and boulders are static, so the shadow map
    // is redrawn only when the key light has turned by more than a tenth of a
    // degree: an invisible lag that saves a full shadow pass on most frames.
    const key = this.sky.sunLight;
    const shadow = key.shadow;
    shadow.autoUpdate = false;
    const dir = this.shadowDir.copy(key.position).normalize();
    if (this.shadowFresh === false || dir.dot(this.shadowLast) < 0.9999985) {
      this.shadowLast.copy(dir);
      shadow.needsUpdate = true;
      this.shadowFresh = true;
    }

    // Water takes its highlight from whichever light is up.
    const sea = this.director.seaLight;
    this.water.sunDirection.value.copy(sea.direction);
    this.water.sunColor.value.setRGB(...sea.color);
    const daylight = sea.daylight;
    // Body colour follows the skylight that enters the water.
    const body = this.director.lab ? Math.min(1.2, this.director.skyLum * 2.2) : 0.03 + 0.97 * daylight;
    this.water.waterColor.value.setRGB(0.02, 0.1, 0.12).multiplyScalar(body);
    this.water.fogColor.value.copy(this.sky.ambient.color);
    this.water.seek(motion);
  }

  /** Bench only: hide named parts ("grass", "scatter", "island", "water", "sky") to time what they cost. */
  hideForBench(names: string): void {
    const parts: Record<string, { visible: boolean }> = {
      grass: this.grass.group,
      scatter: this.scatter.group,
      island: this.island.mesh,
      water: this.water.mesh,
      sky: this.director.mesh,
    };
    for (const n of names.split(",")) if (parts[n]) parts[n].visible = false;
  }

  get currentTime(): number {
    return this.time;
  }

  /** `pixelRatio` is the ratio to draw at (see pixelRatioFor in quality.ts), already capped for this screen. */
  setQuality(quality: QualitySettings, pixelRatio: number): void {
    const changed = this.quality.name !== quality.name || this.quality.islandSegments !== quality.islandSegments;
    this.quality = quality;
    this.renderer.setPixelRatio(pixelRatio);
    this.sky.sunLight.shadow.mapSize.set(quality.shadowMapSize, quality.shadowMapSize);
    this.water.setTier(quality.name);
    this.director.setQuality(quality);
    this.water.resolutionScale = quality.waterResolutionScale;
    if (!this.passages.size) this.island.setSegments(quality.islandSegments);
    if (changed) {
      this.ground.setGeometry(this.island.mesh.geometry);
      this.village.fit();
      this.grass.setTier(quality.name);
      this.scatter.setTier(quality.name);
    }
    this.shadowFresh = false;
  }

  get qualityName(): QualitySettings["name"] {
    return this.quality.name;
  }

  /** Load the sky's assets (Cloud Lab's shaders and noise). */
  async initSky(): Promise<void> {
    await this.director.init();
  }

  /** Draw the clouds for this camera. False when the sky has no Cloud Lab. */
  renderClouds(camera: PerspectiveCamera): boolean {
    return this.director.renderClouds(camera, this.time);
  }

  /** Wait for Cloud Lab's GPU work (bench timing only). */
  finishClouds(): void {
    this.director.finishClouds();
  }

  cloudSettings() {
    return this.director.settings;
  }

  /** Draw the scene (water simulation, then everything) for this camera. */
  renderScene(camera: PerspectiveCamera): void {
    camera.layers.enable(DETAIL_LAYER);
    this.grass.update(camera);
    for (const hook of this.beforeRender) hook(camera); // objects layer (src/world/objects)
    const { underwater } = this.immersion.update(camera, this.water);
    this.underwaterAmount = underwater;
    this.water.update(this.renderer, camera);
    // Below the surface the water above takes most of the light before it
    // reaches the sand, or the sunlit seabed glows through the veil.
    const key = this.sky.sunLight;
    const fill = this.sky.ambient;
    const keyI = key.intensity;
    const fillI = fill.intensity;
    key.intensity = keyI * (1 - 0.7 * underwater);
    fill.intensity = fillI * (1 - 0.55 * underwater);
    // The glass draws in the renderer's output pass, not in the scene.
    if (this.glass.isEnabled) this.glass.attach(this.renderer);
    this.renderer.render(this.scene, camera);
    key.intensity = keyI;
    fill.intensity = fillI;
  }

  render(camera: PerspectiveCamera): void {
    this.renderClouds(camera);
    this.renderScene(camera);
  }

  dispose(): void {
    this.village.dispose();
    this.flashlight.dispose();
    this.rock?.geometry.dispose();
    this.rock?.material.dispose();
    this.grass.dispose();
    this.scatter.dispose();
    this.island.dispose();
    this.water.dispose();
    this.director.dispose();
    this.glass.dispose();
  }
}
