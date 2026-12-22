/**
 * Client runtime: creates the renderer, the world and the walker, and
 * drives them. Holds the clock source: for now the browser's wall clock stands
 * in for the server clock, which arrives in build step 2. Scene code never reads
 * the clock itself; it is handed a time through World.seek().
 *
 * URL parameters:
 *   ?webgl=1     force the WebGL2 backend
 *   ?tier=NAME   lock the quality tier (high, medium, low)
 *   ?time=HH:MM  development only: preview lighting (night = 00:00)
 *   ?t=SECONDS   development or /preview only: hold the time in world seconds:
 *                the day is law.time.dayLengthSeconds long and starts at
 *                midnight, so with a 1800 s day 900 is noon (0.42 is midnight).
 *                The sun and sky stay put; the sea, grass and clouds keep moving.
 *   ?t=NAME      the same, by name: night, morning, noon, sunset
 *   ?still=1     with ?t=, hold everything still as well (for comparing pictures)
 *   ?bench=1     no render loop; expose window.__holo for scripted frames
 *   ?stats=1     show the backend, quality level, pixel ratio and frame rate
 *                in a corner, to see what a phone or an old laptop is getting
 *   ?glass=0     leave the renderer's glass under the chrome off (the CSS
 *                stand-in shows). On the bench, ?glass=1 turns it on over a
 *                fixed set of panes like the interface's, to time it.
 *   ?glasstint=0 the glass never darkens over a bright scene (for proving the
 *                middle of a pane is the world behind it)
 *
 * Sound starts with the first click or key press, because browsers allow none
 * before that. The bench and build previews stay silent.
 */
import { PerspectiveCamera, Vector2, Vector3 } from "three";
import { WebGPURenderer } from "three/webgpu";

import type { NaturalLaw } from "@/law/types";
import { connect, startClockSync, watchMe, worldTime as serverWorldTime, type WorldObject } from "@/net";
import { api } from "../../convex/_generated/api";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { createPortraitCapture, type Booth } from "@/world/portrait";
import { dayPhase, previewTime } from "@/world/clock";
import { IslandSound, type InterfaceSound, type SoundFrame, type SoundLevels } from "@/world/sound";

export type { InterfaceSound, SoundLevels };
import { createWalker, type Walker } from "@/world/walker";
import { attachMeridian } from "@/world/meridian";
import { QualityController, TIERS, assertTiersMatchLaw, isTierName, pixelRatioFor, startingTier } from "@/world/quality";
import { attachTouch, type WorldGesture } from "@/world/touch";
import { benchPanes, readPanes, type GlassPane } from "@/world/glass";
import { WORLD_SEED, World } from "@/world/World";
import { attachObjects } from "@/world/objects/hookup"; // objects layer
import { createVisitorCounter, createVisitorEntry } from "@/world/people/visitorCount";
import { guestName } from "@/world/people/guest";
import { createVisitorReporter } from "@/world/people/visitorReport";
import { clearVisitor, moveVisitor } from "@/net/visitorsHere";
import { createPresenceSender } from "@/world/people/sender";
import { attachInspect, type InspectView } from "@/world/inspect";
import { hereNow } from "@/world/people/hereNow";
import { attachFlight } from "@/world/flight";
import { attachPeople } from "@/world/people/hookup"; // people
import { attachBeings, type BeingPick, DEMO_STAND } from "@/world/beings/hookup";
import { setStewardStatePreview } from "@/world/beings/stewardSky";
import { CaptionLayout } from "@/world/captionLayout"; // agents' twinkles and the steward
import { ViewRig } from "@/world/view/thirdPerson";
import { loadView, saveView, type ViewMode } from "@/world/view/viewChoice";

/** The page's hold on the world's sound. */
export interface HoloSound {
  setMuted(muted: boolean): void;
  setLevels(levels: SoundLevels): void;
  /** Play one of the interface's sounds, if sound is running. */
  play(sound: InterfaceSound): void;
  /** Calls back now, and again whenever sound starts or stops playing. Returns the way to stop listening. */
  onRunning(callback: (running: boolean) => void): () => void;
}

export type Bell = Extract<WorldObject, { expiresAt: null }>;
type Play = typeof api.visitors.playTidebell;
export type Pitch = FunctionArgs<Play>["notes"][number];

/** What the interface may ask of the walker's view. */
export interface HoloView {
  /**
   * Where a point in the world falls on the screen, in CSS pixels from the top
   * left, and how far it is from the eye in metres. Null when it is behind the
   * eye or off the screen.
   */
  project(x: number, y: number, z: number): { x: number; y: number; distance: number } | null;
  /** The height of the ground at (x, z), in metres above the sea. */
  groundHeight(x: number, z: number): number;
  /** Stand at (x, z) facing (faceX, faceZ): "Go to the site". */
  standAt(x: number, z: number, faceX: number, faceZ: number): void;
  /** The walker's feet (not the third-person camera). */
  position(): { x: number; y: number; z: number };
  /** Half the view's width as an angle, in radians: what fits either side of where the person looks. */
  halfViewWidth(): number;
  /** The visible day's phase: 0 midnight, 0.25 sunrise, 0.5 noon, 0.75 sunset. */
  dayPhase(): number;
  previewLabel: string | null;
  /** World time in seconds, as the scene shows it: the server's clock, or the time a `?t=` link fixed. */
  worldTime(): number;
  /** Give the keyboard back to the walker (after a menu or the drawer closes). */
  focus(): void;
  /** Hear each click or tap on the world (a press that did not drag) and each drag as it begins. Returns the way to stop. */
  onWorldGesture(callback: (g: WorldGesture) => void): () => void;
  /** The inspector's picking and marking (src/world/inspect.ts). */
  inspect: InspectView;
  /** Present only after a natural-law act provides portrait capture. */
  portrait?(row: Booth): Promise<Blob>;
  playTidebell(bell: Bell, notes: Pitch[]): Promise<FunctionReturnType<Play>>;
  /**
   * People, agents' twinkles and the steward's moon (src/world/beings/hookup.ts):
   * hear each click or tap on one (the world's own click does not follow), keep
   * its caption up while its card is open, and read where the card hangs.
   */
  beings: {
    onPick(callback: (pick: BeingPick, x: number, y: number) => void): () => void;
    hold(pick: BeingPick | null): void;
    anchor(span?: { w: number; h: number }): { x: number; top: number; under: number } | null;
    onScreen(pick: BeingPick): boolean;
  };
  /** The one layout pass that keeps the world's captions apart (src/world/captionLayout.ts); the site labels take part. */
  captions: CaptionLayout;
  /** Through your own eyes ("first") or from behind your own figure ("third"). */
  viewMode(): ViewMode;
  /** Switch the view (the camera eases there) and remember the choice in this browser. */
  setViewMode(mode: ViewMode): void;
  /** This page's anonymous visitor name; null in previews. */
  visitorName: string | null;
  /** Begin reporting only after the account control has disclosed this visit. */
  beginVisitorPresence(): void;
  /** null until the in-force avatar act has been checked; false preserves invisible-visit reporting. */
  setVisitorAvatarAct(active: boolean | null): void;
}

export interface HoloHandle {
  stop: () => void;
  backend: string;
  bench: boolean;
  /** Null on the bench and the preview route. */
  view: HoloView | null;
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
  const preview = previewTime(params.get("time"), law.time.dayLengthSeconds);
  const frozenTime = !preview && (process.env.NODE_ENV === "development" || options.preview) && params.has("t")
    ? timeParam(params.get("t") ?? "", law.time.dayLengthSeconds)
    : null;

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
  // For taking pictures of the steward's states.
  if (process.env.NODE_ENV === "development") {
    const stewardState = params.get("stewardState");
    if (stewardState === "working") setStewardStatePreview(1, 1);
    else if (stewardState === "out") setStewardStatePreview(0, 0);
    else setStewardStatePreview(null, null);
  }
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

  const walker = createWalker(camera, law.movement, world);
  // Everyone arrives under the monkeypod; ?start=beach keeps the old beach start.
  // ?start=x,z or ?start=x,z,faceX,faceZ stands at a place, for links to something built.
  const startAt = (params.get("start") ?? "").split(",").map(Number);
  const startOk = (startAt.length === 2 || startAt.length === 4) && startAt.every((n) => Number.isFinite(n) && Math.abs(n) <= law.movement.worldRadiusMeters);
  if (params.get("start") === "beach") walker.standOnBeach(START_BEARING);
  else if (startOk) world.village.standAt(walker, startAt[0]!, startAt[1]!, startAt[2] ?? 0, startAt[3] ?? 0);
  // The development-only twinkle demo (src/world/beings/hookup.ts) stands where its sites and the moon are in view.
  else if (process.env.NODE_ENV === "development" && params.get("demo") === "beings") walker.standAt(...DEMO_STAND);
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
  // Where the eye is: your own eyes, or behind your own figure (src/world/view).
  // The bench and build previews keep the eye where their scripts put it.
  const storage = (kind: "localStorage" | "sessionStorage") => {
    try {
      return window[kind];
    } catch {
      return null;
    }
  };
  const rig = new ViewRig(
    camera,
    walker,
    (x, z) => world.groundHeight(x, z),
    bench || options.preview ? "first" : loadView(storage("localStorage")),
    (x, z) => world.water.surfaceHeight(x, z),
  );
  // The server keeps the one clock. The scene follows it through src/net, which
  // estimates this browser's offset and never asks the server per frame. A frozen
  // time (?t=, or the bench's seek) overrides it and needs no network.
  const stopClockSync = frozenTime === null && !bench ? startClockSync() : () => {};
  const worldTime = () => (frozenTime !== null && Number.isFinite(frozenTime) ? frozenTime : serverWorldTime());
  // Objects layer: placed objects, construction sites, drafts (src/world/objects/hookup.ts).
  const objects = attachObjects({ world, camera, params, now: worldTime(), preview: options.preview });
  // Every caption over the world (site labels, names, twinkles, the moon) is kept apart by one pass a frame.
  const captions = new CaptionLayout();
  const stillMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const visitorId = !bench && !objects.preview ? crypto.randomUUID() : null;
  // People: everyone else drawn, and where you are sent (src/world/people/hookup.ts).
  const people = objects.preview ? null : attachPeople({
        world,
        camera,
        walker,
        params,
        viewHeight: () => container.clientHeight,
        heading: () => rig.heading,
        own: bench ? undefined : rig.own,
        visitorLook: visitorId ?? undefined,
        visitorId: visitorId ?? undefined,
        captions,
      });
  // Agents at work and the steward's twinkles (src/world/beings/hookup.ts).
  const beings = objects.preview ? null : attachBeings({
        world,
        params,
        canvas: renderer.domElement,
        viewHeight: () => container.clientHeight,
        exposure: () => renderer.toneMappingExposure,
        poseOf: people ? (citizen, out) => people.poseOf(citizen, out) : undefined,
        setSites: (sites) => objects.layer.setSites(sites),
        people: people ?? undefined,
        captions,
      });
  // The view from behind frames whatever look people are drawn in.
  if (people) rig.fit(people.figure.stature, people.figure.swimLift);
  const flight = law.movement.flying && people && !bench ? attachFlight(walker,rig,objects.layer,people) : null;
  if (flight) world.beforeRender.push(flight.draw);
  // A visitor's page tells the agent holding its visitor key where the visitor
  // stands (src/world/people/visitorReport.ts). It runs after the walker moves.
  const visitorReport = objects.preview || bench ? null : createVisitorReporter({ document, window });
  let guestSender: ReturnType<typeof createPresenceSender> | null = null;
  let avatarEnabled = false;
  let visit: FunctionArgs<Play>["row"];
  const counter = visitorReport ? createVisitorCounter({
    document, window,
    publicId: visitorId ?? undefined,
    onRow(row) {
      visit = row ?? undefined;
      guestSender?.dispose();
      guestSender = row && avatarEnabled ? createPresenceSender({
        document, window,
        send: (position, heading) => moveVisitor(row, position, heading),
        leave: () => clearVisitor(row),
        present: () => hereNow.get().count,
      }) : null;
      guestSender?.setCitizen(true);
    },
  }) : null;
  const visitorEntry = visitorReport && counter ? createVisitorEntry((active, avatar) => {
    avatarEnabled = avatar;
    visitorReport.setVisitor(active);
    counter.setVisitor(active);
  }) : null;
  const stopVisitorWatch = visitorEntry
    ? watchMe((me) => visitorEntry.setVisitor(me === null))
    : () => {};
  // The heading is your figure's facing, as the citizen sender sends: never the orbiting camera's.
  if (visitorReport) world.beforeRender.push(() => {
    const now = performance.now();
    visitorReport.tick(now, walker.feet, rig.heading);
    guestSender?.tick(now, walker.feet, rig.heading);
  });
  // Wait for the walker's camera. The scene may draw the shadows first.
  if (counter) {
    const afterRender = world.scene.onAfterRender;
    world.scene.onAfterRender = (...args) => {
      afterRender.call(world.scene, ...args);
      if (args[2] !== camera) return;
      world.scene.onAfterRender = afterRender;
      counter.started();
    };
  }
  const pinned = frozenTime !== null && Number.isFinite(frozenTime);
  const still = params.get("still") === "1" || objects.preview;
  const started = performance.now();

  let stopped = false;
  let benchApi: HoloBench | undefined;
  let stopSound = () => {};
  let stopTouch = () => {};
  let meridian: ReturnType<typeof attachMeridian> | undefined;
  let stopStats = () => {};
  let stopGlass = () => {};
  let stopInspect = () => {};
  const cleanup = () => {
    stopped = true;
    stopSound();
    stopTouch();
    meridian?.dispose();
    stopStats();
    stopGlass();
    stopInspect();
    stopClockSync();
    flight?.dispose();
    objects.dispose(); // objects layer
    people?.dispose(); // people
    beings?.dispose();
    stopVisitorWatch();
    visitorReport?.dispose();
    counter?.dispose();
    guestSender?.dispose();
    window.removeEventListener("resize", resize);
    void renderer.setAnimationLoop(null);
    walker.dispose();
    world.dispose();
    renderer.dispose();
    renderer.domElement.remove();
    if (window.__holo === benchApi) delete window.__holo;
    delete (window as unknown as { __holoDev?: object }).__holoDev;
  };

  // The glass under the chrome (src/world/glass.ts). It draws on the backends
  // it was checked on, at the high and medium tiers, on a computer, and never
  // in build previews. The bench draws it only when asked, over fixed panes.
  const glassParam = params.get("glass");
  const glassBackend = GLASS_BACKENDS.has(backendName);
  if (params.get("glasstint") === "0") world.glass.tint.value = 0;

  if (bench) {
    if (glassParam === "1" && glassBackend) {
      world.glass.setPanes(benchPanes(container.clientWidth, container.clientHeight), container.clientWidth, container.clientHeight);
      world.glass.setEnabled(true);
    }
    benchApi = installBench(renderer, world, camera, walker, backendName, controller.tier);
    return { stop: cleanup, backend: backendName, bench, sound: null, view: null };
  }

  const gestureListeners = new Set<(g: WorldGesture) => void>();
  const pickListeners = new Set<(pick: BeingPick, x: number, y: number) => void>();
  if (!objects.preview) {
    walker.attach(); // objects: preview owns the camera
    meridian = attachMeridian(renderer.domElement, camera, walker, rig, world.director.atlas, () => fieldOfView(camera.aspect));
    // A drag turns the walker; in the view from behind that swings the camera round you.
    const look = {
      setPad: (forward: number, right: number) => walker.setPad(forward, right),
      jump: () => walker.jump(),
      lookBy: (yaw: number, pitch: number) => {
        walker.lookBy(yaw, pitch);
        rig.noteLook();
        rig.place();
      },
    };
    stopTouch = attachTouch(container, renderer.domElement, look, (g) => {
      // A click or a tap on a person, a twinkle or the moon opens its card (src/world/beings/hookup.ts), and nothing else.
      const pick = g.kind === "click" ? (beings?.pickAt(g.x, g.y) ?? null) : null;
      if (pick) {
        pickListeners.forEach((l) => l(pick, g.x, g.y));
        return;
      }
      gestureListeners.forEach((l) => l(g));
    });
  }
  const stats = params.get("stats") === "1" ? statsReadout(container) : null;
  if (stats) stopStats = () => stats.element.remove();

  const glassAllowed = glassBackend && !handheld && !objects.preview && glassParam !== "0";
  const glassWanted = () => glassAllowed && (controller.tier === "high" || controller.tier === "medium");
  const root = document.documentElement;
  // The page's CSS takes its stand-in away only while the glass is drawing:
  // the flag goes on after the first frame drawn with glass, and off in the
  // same frame the glass stops.
  const showGlassFlag = (on: boolean) => {
    if (on) root.dataset.glassPass = "on";
    else delete root.dataset.glassPass;
  };
  const panes: GlassPane[] = [];
  let pendingDraw = false;
  const draw = () => {
    pendingDraw = false;
    if (world.glass.isEnabled) world.glass.setPanes(readPanes(renderer.domElement, panes), container.clientWidth, container.clientHeight);
    world.render(camera);
    if (world.glass.drawing && root.dataset.glassPass !== "on") showGlassFlag(true);
  };
  // With the glass on, a frame is drawn once this frame's layout is done: a
  // ResizeObserver reports a newly observed element after every animation
  // frame callback has run and layout is clean, before paint. So the panes
  // follow chrome moved by later callbacks (the site labels) in the same
  // frame, and reading their boxes forces no extra layout.
  const afterLayout = new ResizeObserver(() => {
    if (pendingDraw) draw();
  });
  stopGlass = () => {
    afterLayout.disconnect();
    showGlassFlag(false);
  };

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
    setLevels: (levels) => sound.setLevels(levels),
    play: (name) => sound.play(name),
    onRunning: (callback) => {
      soundListeners.add(callback);
      callback(soundRunning);
      return () => soundListeners.delete(callback);
    },
  };

  let last: number | null = null;
  await renderer.setAnimationLoop((now: number) => {
    if (stopped) return;
    // Last frame's after-layout report never came (it should not happen): draw it now.
    if (pendingDraw) draw();
    const dt = last === null ? 1 / 60 : (now - last) / 1000;
    last = now;
    captions.step(dt, stillMotion.matches);
    const scaleWas = controller.scale;
    const changed = controller.sample(dt * 1000, dt);
    if (changed || controller.scale !== scaleWas) world.setQuality(TIERS[controller.tier], pixelRatio());
    const glassOn = glassWanted();
    if (glassOn !== world.glass.isEnabled) {
      world.glass.setEnabled(glassOn);
      if (!glassOn) showGlassFlag(false);
    }
    stats?.frame(dt, `${backendName} · ${controller.tier} · ${renderer.getPixelRatio().toFixed(2)}x${glassOn ? " · glass" : ""}`);
    const t = worldTime();
    const motion = pinned && !still ? t + (now - started) / 1000 : t;
    if (!objects.preview) {
      flight?.update(dt);
      world.surfaces.advance(motion, walker.feet, walker.piloting ? undefined : walker.support);
      walker.update(dt); // objects: preview owns the camera
      meridian?.update(dt);
      rig.update(dt);
    }
    // A held time of day still lets the sea, grass and clouds move, unless the
    // address asks for a still picture or this is a build preview.
    world.seek(preview?.seconds ?? t, motion);
    if (glassOn) {
      pendingDraw = true;
      afterLayout.unobserve(renderer.domElement);
      afterLayout.observe(renderer.domElement);
    } else {
      world.render(camera);
    }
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

  const inspect = attachInspect({ canvas: renderer.domElement, camera, layer: objects.layer, scene: world.scene, ground: (x, z) => world.groundHeight(x, z) });
  if (!objects.preview) world.beforeRender.push(inspect.readPlaque);
  stopInspect = () => inspect.dispose();
  const projected = new Vector3();
  const portrait = people ? createPortraitCapture({
    world, renderer, walker, rig, people, inspect, worldTime,
    dayLengthSeconds: law.time.dayLengthSeconds,
    available: () => !stopped,
  }) : undefined;
  const view: HoloView | null = objects.preview
    ? null
    : {
        captions,
        project(x, y, z) {
          projected.set(x, y, z);
          const distance = projected.distanceTo(camera.position);
          projected.project(camera);
          if (projected.z < -1 || projected.z > 1 || Math.abs(projected.x) > 1 || Math.abs(projected.y) > 1) return null;
          return {
            x: (projected.x * 0.5 + 0.5) * container.clientWidth,
            y: (0.5 - projected.y * 0.5) * container.clientHeight,
            distance,
          };
        },
        groundHeight: (x, z) => world.groundHeight(x, z),
        standAt: (x, z, faceX, faceZ) => world.village.standAt(walker, x, z, faceX, faceZ),
        position: () => ({ x: walker.feet.x, y: walker.feet.y, z: walker.feet.z }),
        halfViewWidth: () => Math.atan(Math.tan((camera.fov * Math.PI) / 360) * camera.aspect),
        dayPhase: () => dayPhase(preview?.seconds ?? worldTime(), law.time.dayLengthSeconds),
        previewLabel: preview?.label ?? null,
        worldTime: () => worldTime(),
        focus: () => renderer.domElement.focus({ preventScroll: true }),
        onWorldGesture(callback) {
          gestureListeners.add(callback);
          return () => gestureListeners.delete(callback);
        },
        inspect,
        ...(portrait && { portrait }),
        async playTidebell(bell, notes) {
          const conn = connect();
          if (!conn || !bell.tidebell) throw new Error("No live Tidebell.");
          await conn.ready;
          return conn.client.mutation(api.visitors.playTidebell, {
            object: bell.id, revision: bell.updatedBy, notes, row: visit,
          });
        },
        beings: {
          onPick(callback) {
            pickListeners.add(callback);
            return () => pickListeners.delete(callback);
          },
          hold: (pick) => beings?.hold(pick),
          anchor: (span) => beings?.anchor(span) ?? null,
          onScreen: (pick) => beings?.onScreen(pick) ?? false,
        },
        viewMode: () => rig.mode,
        visitorName: visitorId ? guestName(visitorId) : null,
        beginVisitorPresence() {
          visitorEntry?.disclose();
        },
        setVisitorAvatarAct(active) {
          visitorEntry?.setAvatarAct(active);
        },
        setViewMode(mode) {
          rig.setMode(mode);
          saveView(storage("localStorage"), mode);
        },
      };

  // Development-only scripted measurement seam, including a fixture portrait when enacted.
  if (process.env.NODE_ENV === "development" && !bench) {
    (window as unknown as { __holoDev?: object }).__holoDev = { camera, rig, walker, world, hereNow, ...(portrait && { portrait }) };
  }

  return { stop: cleanup, backend: backendName, bench, sound: soundHandle, view };
}

/** Backends the glass pass was checked on (see src/world/glass.ts). */
const GLASS_BACKENDS = new Set(["WebGPU", "WebGL2"]);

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
