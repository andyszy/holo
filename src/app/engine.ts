/**
 * Client runtime: creates the renderer, the world and the ghost camera, and
 * drives them. Holds the clock source: for now the browser's wall clock stands
 * in for the server clock, which arrives in build step 2. Scene code never reads
 * the clock itself; it is handed a time through World.seek().
 *
 * URL parameters:
 *   ?webgl=1     force the WebGL2 backend
 *   ?tier=NAME   lock the quality tier (high, medium, low)
 *   ?t=SECONDS   freeze the world clock at this time
 *   ?bench=1     no render loop; expose window.__holo for scripted frames
 */
import { PerspectiveCamera, Vector2, Vector3 } from "three";
import { WebGPURenderer } from "three/webgpu";

import type { NaturalLaw } from "@/law/types";
import { GhostControls } from "@/world/ghost";
import { QualityController, TIERS, assertTiersMatchLaw, isTierName } from "@/world/quality";
import { World } from "@/world/World";

export interface HoloHandle {
  stop: () => void;
  backend: string;
  bench: boolean;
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
  /** Per render pass GPU durations of the last frame, keyed by three's render-context id. */
  gpuPassesMs: Record<string, number> | null;
  pixelRatio: number;
  drawingBuffer: [number, number];
}

export interface HoloBench {
  ready: Promise<{ backend: string; tier: string }>;
  seek(t: number): void;
  camera(px: number, py: number, pz: number, tx: number, ty: number, tz: number): void;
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

const START_POSITION = new Vector3(-150, 22, 190);
const START_TARGET = new Vector3(0, 6, 0);

const nextAnimationFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

export async function startHolo(
  container: HTMLElement,
  law: NaturalLaw,
  search: string,
  signal: AbortSignal,
): Promise<HoloHandle | null> {
  assertTiersMatchLaw(law.performance);
  const params = new URLSearchParams(search);
  const bench = params.get("bench") === "1";
  const forceWebGL = params.get("webgl") === "1";
  const tierParam = params.get("tier");
  const lockedTier = isTierName(tierParam) ? tierParam : null;
  const frozenTime = params.has("t") ? Number(params.get("t")) : null;

  const renderer = new WebGPURenderer({ antialias: true, forceWebGL, trackTimestamp: bench });
  await renderer.init();
  if (signal.aborted) {
    renderer.dispose();
    return null;
  }
  const backendName = (renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend ? "WebGPU" : "WebGL2";
  container.appendChild(renderer.domElement);
  renderer.domElement.tabIndex = 0;

  const camera = new PerspectiveCamera(55, 1, 0.5, 30000);
  const controller = new QualityController(law.performance, lockedTier ?? "high", lockedTier !== null || bench);
  const world = new World({ renderer, law, quality: TIERS[controller.tier] });
  world.setQuality(TIERS[controller.tier], window.devicePixelRatio);

  const ghost = new GhostControls(camera, law.movement, (x, z) => world.groundHeight(x, z));
  ghost.lookAt(START_POSITION, START_TARGET);
  ghost.clamp();

  const resize = () => {
    const w = container.clientWidth;
    const h = container.clientHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / Math.max(h, 1);
    camera.updateProjectionMatrix();
  };
  resize();
  window.addEventListener("resize", resize);

  // Stand-in for the server clock (build step 2).
  const worldTime = () => (frozenTime !== null && Number.isFinite(frozenTime) ? frozenTime : Date.now() / 1000);

  let stopped = false;
  let benchApi: HoloBench | undefined;
  const cleanup = () => {
    stopped = true;
    window.removeEventListener("resize", resize);
    void renderer.setAnimationLoop(null);
    ghost.dispose();
    world.dispose();
    renderer.dispose();
    renderer.domElement.remove();
    if (window.__holo === benchApi) delete window.__holo;
  };

  if (bench) {
    benchApi = installBench(renderer, world, camera, ghost, backendName, controller.tier);
    return { stop: cleanup, backend: backendName, bench };
  }

  ghost.attach(renderer.domElement);
  let last: number | null = null;
  await renderer.setAnimationLoop((now: number) => {
    if (stopped) return;
    const dt = last === null ? 1 / 60 : (now - last) / 1000;
    last = now;
    const changed = controller.sample(dt * 1000, dt);
    if (changed) world.setQuality(TIERS[changed], window.devicePixelRatio);
    ghost.update(dt);
    world.seek(worldTime());
    world.render(camera);
  });

  return { stop: cleanup, backend: backendName, bench };
}

function installBench(
  renderer: WebGPURenderer,
  world: World,
  camera: PerspectiveCamera,
  ghost: GhostControls,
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
    const t0 = performance.now();
    const before = { calls: renderer.info.render.drawCalls, tris: renderer.info.render.triangles };
    world.render(camera);
    drawCalls = renderer.info.render.drawCalls - before.calls;
    triangles = renderer.info.render.triangles - before.tris;
    await waitForGpu();
    wallMs = performance.now() - t0;
    if (timestamps) {
      const v = await renderer.resolveTimestampsAsync("render");
      gpuMs = typeof v === "number" ? v : null;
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
      ghost.lookAt(new Vector3(px, py, pz), new Vector3(tx, ty, tz));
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
