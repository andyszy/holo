/**
 * Client runtime: creates the renderer, the world and the walker, and
 * drives them. Holds the clock source: for now the browser's wall clock stands
 * in for the server clock, which arrives in build step 2. Scene code never reads
 * the clock itself; it is handed a time through World.seek().
 *
 * URL parameters:
 *   ?webgl=1     force the WebGL2 backend
 *   ?tier=NAME   lock the quality tier (high, medium, low)
 *   ?t=SECONDS   freeze the world clock at this time, in seconds of world time:
 *                the day is law.time.dayLengthSeconds long and starts at
 *                midnight, so with a 1800 s day 900 is noon (0.42 is midnight).
 *   ?t=NAME      the same, by name: night, morning, noon, sunset
 *   ?bench=1     no render loop; expose window.__holo for scripted frames
 *   ?stats=1     show the backend, quality level, pixel ratio and frame rate
 *                in a corner, to see what a phone or an old laptop is getting
 *
 * Sound starts with the first click or key press, because browsers allow none
 * before that. The bench and build previews stay silent.
 */
import { PerspectiveCamera, Vector2, Vector3 } from "three";
import { WebGPURenderer } from "three/webgpu";

import type { NaturalLaw } from "@/law/types";
import { startClockSync, worldTime as serverWorldTime } from "@/net";
import { dayPhase } from "@/world/clock";
import { IslandSound, type SoundFrame } from "@/world/sound";
import { Walker } from "@/world/walker";
import { QualityController, TIERS, assertTiersMatchLaw, isTierName, pixelRatioFor, startingTier } from "@/world/quality";
import { attachTouch } from "@/world/touch";
import { WORLD_SEED, World } from "@/world/World";
import { attachObjects } from "@/world/objects/hookup"; // objects layer

/** The page's hold on the world's sound. */
export interface HoloSound {
  setMuted(muted: boolean): void;
  /** Calls back now, and again whenever sound starts or stops playing. Returns the way to stop listening. */
  onRunning(callback: (running: boolean) => void): () => void;
}

export interface HoloHandle {
  stop: () => void;
  backend: string;
  bench: boolean;
  /** Null on the bench and in build previews, which make no sound. */
  sound: HoloSound | null;
}

export interface HoloStats {
  backend: string;
  tier: string;
  drawCalls: number;
  triangles: number;
  /** GPU time of the last frame from WebGPU timestamp queries, or null when unavailable. */
  gpuMs: number | null;
  /** Wall time of the last frame: render() until the GPU reports the work done. */
  wallMs: number;
  timestampQueries: boolean;
  /** Cloud Lab's share of the last frame (included in gpuMs and wallMs), or 0 without Cloud Lab. */
  cloudMs: number;
  /** Cloud Lab settings in use, or null when the sky is three's SkyMesh. */
  clouds: { width: number; height: number; quality: number } | null;
  /** Per render pass GPU durations of the last frame, keyed by three's render-context id. */
  gpuPassesMs: Record<string, number> | null;
  pixelRatio: number;
  drawingBuffer: [number, number];
}

export interface HoloBench {
  /** Bench only: hide named parts of the world (comma-separated) to time them. */
  hide(names: string): void;
  /** Stand where every visitor arrives, under the monkeypod. */
  arrive(): void;
  ready: Promise<{ backend: string; tier: string }>;
  seek(t: number): void;
  camera(px: number, py: number, pz: number, tx: number, ty: number, tz: number): void;
  /** Ground height under (x, z), for placing eye-height cameras. */
  ground(x: number, z: number): number;
  /** Render one frame on the next animation frame, then wait for the GPU. */
  frame(): Promise<void>;
  /**
   * Render one frame now, without waiting for an animation frame, then wait for
   * the GPU. For timing loops: frames run back to back, so the display's refresh
   * rate does not cap them and the GPU stays busy. Per-frame (FRAME-type) node
   * updates in three only advance on animation frames, so use frame() for images.
   */
  frameUncapped(): Promise<void>;
  stats(): HoloStats;
}

declare global {
  interface Window {
    __holo?: HoloBench;
  }
}

/** The visitor starts on this beach (bearing in radians from +X toward +Z). */
const START_BEARING = (100 * Math.PI) / 180;

/** Named times for ?t=, as fractions of the day (0 midnight, 0.25 sunrise, 0.5 noon, 0.75 sunset). */
export const NAMED_TIMES = { night: 0.0, morning: 0.33, noon: 0.5, sunset: 0.725 } as const;

/** ?t= as world seconds: a name from NAMED_TIMES, or a number of seconds. */
export function timeParam(value: string, dayLengthSeconds: number): number {
  const named = (NAMED_TIMES as Record<string, number>)[value.trim().toLowerCase()];
  return named !== undefined ? named * dayLengthSeconds : Number(value);
}

const nextAnimationFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

export async function startHolo(
  container: HTMLElement,
  law: NaturalLaw,
  search: string,
  signal: AbortSignal,
  options: { preview?: boolean } = {}, // objects: the /preview route
): Promise<HoloHandle | null> {
  assertTiersMatchLaw(law.performance);
  const params = new URLSearchParams(search);
  const bench = params.get("bench") === "1";
  const forceWebGL = params.get("webgl") === "1";
  const tierParam = params.get("tier");
  const lockedTier = isTierName(tierParam) ? tierParam : null;
  const frozenTime = params.has("t") ? timeParam(params.get("t") ?? "", law.time.dayLengthSeconds) : null;

  const renderer = new WebGPURenderer({ antialias: true, forceWebGL, trackTimestamp: bench });
  await renderer.init();
  if (signal.aborted) {
    renderer.dispose();
    return null;
  }
  const backendName = (renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend ? "WebGPU" : "WebGL2";
  container.appendChild(renderer.domElement);
  renderer.domElement.tabIndex = 0;

  const camera = new PerspectiveCamera(FIELD_OF_VIEW, 1, 0.5, 30000);
  // A finger as the main pointer means a phone or tablet, which starts at the lowest level.
  const handheld = !bench && window.matchMedia("(pointer: coarse)").matches;
  const controller = new QualityController(law.performance, lockedTier ?? startingTier(handheld), lockedTier !== null || bench);
  const pixelRatio = () =>
    pixelRatioFor(TIERS[controller.tier], window.devicePixelRatio, container.clientWidth, container.clientHeight, handheld) *
    controller.scale;
  const cloudParam = params.get("clouds");
  const world = new World({
    renderer,
    law,
    quality: TIERS[controller.tier],
    clouds: cloudParam === "lab" ? "lab" : cloudParam === "mesh" ? "mesh" : "auto",
  });
  world.setQuality(TIERS[controller.tier], pixelRatio());
  await world.initSky();
  if (signal.aborted) {
    world.dispose();
    renderer.dispose();
    return null;
  }

  const walker = new Walker(camera, law.movement, (x, z) => world.groundHeight(x, z));
  // Everyone arrives under the monkeypod; ?start=beach keeps the old beach start.
  // ?start=x,z or ?start=x,z,faceX,faceZ stands at a place, for links to something built.
  const startAt = (params.get("start") ?? "").split(",").map(Number);
  const startOk = (startAt.length === 2 || startAt.length === 4) && startAt.every((n) => Number.isFinite(n) && Math.abs(n) <= law.movement.worldRadiusMeters);
  if (params.get("start") === "beach") walker.standOnBeach(START_BEARING);
  else if (startOk) walker.standAt(startAt[0]!, startAt[1]!, startAt[2] ?? 0, startAt[3] ?? 0);
  else walker.standAtArrival(WORLD_SEED);

  const resize = () => {
    const w = container.clientWidth;
    const h = container.clientHeight;
    // A tier draws a budget of pixels, so the ratio follows the window's size.
    if (!bench) renderer.setPixelRatio(pixelRatio());
    renderer.setSize(w, h, false);
    camera.aspect = w / Math.max(h, 1);
    camera.fov = fieldOfView(camera.aspect);
    camera.updateProjectionMatrix();
  };
  resize();
  window.addEventListener("resize", resize);

  // The server keeps the one clock. The scene follows it through src/net, which
  // estimates this browser's offset and never asks the server per frame. A frozen
  // time (?t=, or the bench's seek) overrides it and needs no network.
  const stopClockSync = frozenTime === null && !bench ? startClockSync() : () => {};
  const worldTime = () => (frozenTime !== null && Number.isFinite(frozenTime) ? frozenTime : serverWorldTime());
  // Objects layer: placed objects, construction sites, drafts (src/world/objects/hookup.ts).
  const objects = attachObjects({ world, camera, params, now: worldTime(), preview: options.preview });

  let stopped = false;
  let benchApi: HoloBench | undefined;
  let stopSound = () => {};
  let stopTouch = () => {};
  let stopStats = () => {};
  const cleanup = () => {
    stopped = true;
    stopSound();
    stopTouch();
    stopStats();
    stopClockSync();
    objects.dispose(); // objects layer
    window.removeEventListener("resize", resize);
    void renderer.setAnimationLoop(null);
    walker.dispose();
    world.dispose();
    renderer.dispose();
    renderer.domElement.remove();
    if (window.__holo === benchApi) delete window.__holo;
  };

  if (bench) {
    benchApi = installBench(renderer, world, camera, walker, backendName, controller.tier);
    return { stop: cleanup, backend: backendName, bench, sound: null };
  }

  if (!objects.preview) {
    walker.attach(renderer.domElement); // objects: preview owns the camera
    stopTouch = attachTouch(container, renderer.domElement, walker);
  }
  const stats = params.get("stats") === "1" ? statsReadout(container) : null;
  if (stats) stopStats = () => stats.element.remove();

  // Sound: built now, started by the first click or key press.
  const sound = objects.preview ? null : new IslandSound({ groundHeight: (x, z) => world.groundHeight(x, z), seed: WORLD_SEED });
  const soundFrame: SoundFrame = { time: 0, dayPhase: 0, x: 0, y: 0, z: 0, yaw: 0, ground: 0, swimming: false, grounded: true, underwater: 0 };
  const soundListeners = new Set<(running: boolean) => void>();
  let soundRunning = false;
  const startSound = () => sound?.start();
  const awaySound = () => sound?.setAway(document.hidden);
  if (sound) {
    // A phone counts the end of a tap as the person's say-so, a computer the press.
    for (const type of SOUND_GESTURES) window.addEventListener(type, startSound);
    document.addEventListener("visibilitychange", awaySound);
    stopSound = () => {
      for (const type of SOUND_GESTURES) window.removeEventListener(type, startSound);
      document.removeEventListener("visibilitychange", awaySound);
      soundListeners.clear();
      sound.dispose();
    };
  }
  const soundHandle: HoloSound | null = sound && {
    setMuted: (muted) => sound.setMuted(muted),
    onRunning: (callback) => {
      soundListeners.add(callback);
      callback(soundRunning);
      return () => soundListeners.delete(callback);
    },
  };

  let last: number | null = null;
  await renderer.setAnimationLoop((now: number) => {
    if (stopped) return;
    const dt = last === null ? 1 / 60 : (now - last) / 1000;
    last = now;
    const scaleWas = controller.scale;
    const changed = controller.sample(dt * 1000, dt);
    if (changed || controller.scale !== scaleWas) world.setQuality(TIERS[controller.tier], pixelRatio());
    stats?.frame(dt, `${backendName} · ${controller.tier} · ${renderer.getPixelRatio().toFixed(2)}x`);
    if (!objects.preview) walker.update(dt); // objects: preview owns the camera
    const t = worldTime();
    world.seek(t);
    world.render(camera);
    if (sound) {
      const f = soundFrame;
      f.time = t;
      f.dayPhase = dayPhase(t, law.time.dayLengthSeconds);
      f.x = camera.position.x;
      f.y = camera.position.y;
      f.z = camera.position.z;
      f.yaw = walker.yaw;
      f.ground = world.groundHeight(f.x, f.z);
      f.swimming = walker.swimming;
      f.grounded = walker.grounded;
      f.underwater = world.underwaterAmount;
      sound.update(f, dt);
      if (sound.running !== soundRunning) {
        soundRunning = sound.running;
        for (const listener of soundListeners) listener(soundRunning);
      }
    }
  });

  return { stop: cleanup, backend: backendName, bench, sound: soundHandle };
}

/** Degrees of view from top to bottom on a screen wider than it is tall. */
const FIELD_OF_VIEW = 55;

/**
 * The vertical field of view for a screen's shape. A wide screen keeps the
 * usual one. A phone held upright would see only a narrow slot of the world
 * through it, so there the view widens to keep the same sweep from side to
 * side, up to 80 degrees, past which things near the edges stretch.
 */
export function fieldOfView(aspect: number): number {
  if (aspect >= 1) return FIELD_OF_VIEW;
  const half = Math.atan(Math.tan((FIELD_OF_VIEW * Math.PI) / 360) / Math.max(aspect, 0.1));
  return Math.min(80, (half * 360) / Math.PI);
}

/** The events a browser takes as leave to start sound. */
const SOUND_GESTURES = ["pointerdown", "pointerup", "touchend", "click", "keydown"] as const;

/** ?stats=1: one line in the top left corner, refreshed twice a second. */
function statsReadout(container: HTMLElement) {
  const element = document.createElement("div");
  Object.assign(element.style, {
    position: "fixed",
    left: "calc(10px + env(safe-area-inset-left, 0px))",
    top: "calc(10px + env(safe-area-inset-top, 0px))",
    padding: "4px 8px",
    borderRadius: "6px",
    background: "rgba(0,0,0,0.55)",
    color: "#fff",
    font: "500 12px/1.4 ui-monospace, Menlo, monospace",
    pointerEvents: "none",
    zIndex: "20",
  });
  container.appendChild(element);
  let seconds = 0;
  let frames = 0;
  let worst = 0;
  return {
    element,
    frame(dt: number, label: string) {
      seconds += dt;
      frames++;
      worst = Math.max(worst, dt);
      if (seconds < 0.5) return;
      element.textContent = `${label} · ${Math.round(frames / seconds)} fps · slowest ${Math.round(worst * 1000)} ms`;
      seconds = 0;
      frames = 0;
      worst = 0;
    },
  };
}

function installBench(
  renderer: WebGPURenderer,
  world: World,
  camera: PerspectiveCamera,
  walker: Walker,
  backend: string,
  tier: string,
): HoloBench {
  const backendAny = renderer.backend as unknown as {
    device?: { queue: { onSubmittedWorkDone(): Promise<unknown> } };
    gl?: WebGL2RenderingContext;
    trackTimestamp?: boolean;
    timestampQueryPool?: { render?: { timestamps?: Map<string, number> } };
  };
  const timestamps = backend === "WebGPU" && backendAny.trackTimestamp === true;
  const pixel = new Uint8Array(4);
  let gpuMs: number | null = null;
  let wallMs = 0;
  let cloudMs = 0;
  // Counters are copied right after render(): three's own animation-frame loop
  // resets renderer.info on every display frame, which can land before stats().
  let drawCalls = 0;
  let triangles = 0;

  const waitForGpu = async () => {
    if (backendAny.device) {
      await backendAny.device.queue.onSubmittedWorkDone();
    } else if (backendAny.gl) {
      const gl = backendAny.gl;
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
    }
  };

  const renderTimed = async () => {
    // Cloud Lab draws on its own WebGL 2 context, outside three's timestamp
    // queries. Its time is the wall clock until its GPU work is done, and it is
    // added into the frame below.
    const t0 = performance.now();
    if (world.renderClouds(camera)) {
      world.finishClouds();
      cloudMs = performance.now() - t0;
    } else {
      cloudMs = 0;
    }
    const before = { calls: renderer.info.render.drawCalls, tris: renderer.info.render.triangles };
    world.renderScene(camera);
    drawCalls = renderer.info.render.drawCalls - before.calls;
    triangles = renderer.info.render.triangles - before.tris;
    await waitForGpu();
    wallMs = performance.now() - t0;
    if (timestamps) {
      const v = await renderer.resolveTimestampsAsync("render");
      const c = await renderer.resolveTimestampsAsync("compute");
      gpuMs = typeof v === "number" ? v + (typeof c === "number" ? c : 0) + cloudMs : null;
    }
  };

  const frame = async () => {
    // One display frame per scripted frame: three's internal loop resets its
    // counters and advances per-frame node updates on each animation frame.
    await nextAnimationFrame();
    await renderTimed();
  };

  // three advances its frame counter (which gates per-frame work such as the
  // shadow map update) only in its own animation-frame loop. A timing loop that
  // skips animation frames must advance it the same way, or it would time
  // frames with the shadow pass left out. `_nodes` is private to three; this is
  // bench-only code.
  const nodeFrame = (renderer as unknown as { _nodes: { nodeFrame: { update(): void; frameId: number } } })._nodes
    .nodeFrame;
  const frameUncapped = async () => {
    renderer.info.reset();
    nodeFrame.update();
    (renderer.info as { frame: number }).frame = nodeFrame.frameId;
    await renderTimed();
  };

  const ready = (async () => {
    world.seek(0);
    // Warm up: build every pipeline before any frame is timed.
    for (let i = 0; i < 10; i++) await frame();
    return { backend, tier };
  })();

  const api: HoloBench = {
    ready,
    seek: (t) => world.seek(t),
    camera: (px, py, pz, tx, ty, tz) => {
      walker.lookAt(new Vector3(px, py, pz), new Vector3(tx, ty, tz));
      camera.updateMatrixWorld();
    },
    ground: (x, z) => world.groundHeight(x, z),
    hide: (names) => world.hideForBench(names),
    arrive: () => {
      walker.standAtArrival(WORLD_SEED);
      camera.updateMatrixWorld();
    },
    frame,
    frameUncapped,
    stats: () => {
      const size = renderer.getDrawingBufferSize(new Vector2());
      return {
        backend,
        tier: world.qualityName,
        drawCalls,
        triangles,
        gpuMs,
        wallMs,
        cloudMs,
        clouds: world.cloudSettings(),
        timestampQueries: timestamps,
        gpuPassesMs: timestamps
          ? Object.fromEntries(backendAny.timestampQueryPool?.render?.timestamps ?? new Map<string, number>())
          : null,
        pixelRatio: renderer.getPixelRatio(),
        drawingBuffer: [size.x, size.y],
      };
    },
  };
  window.__holo = api;
  return api;
}
