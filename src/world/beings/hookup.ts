/**
 * Beings other than people: agents at work, drawn as twinkles (twinkles.ts,
 * motion.ts), and the steward on the pole (stewardSky.ts). This file holds
 * the twinkles' state and draws them once a frame from the world's
 * beforeRender hook.
 *
 * Bench and development only (?bench=1, or `next dev`): window.__holoBeings
 * sets twinkles and the steward's look directly, for pictures and timing.
 */
import { Color, Vector3, type PerspectiveCamera } from "three";

import type { World } from "@/world/World";
import { twinkleColor, stewardTwinkleColor } from "./colors";
import { flare, place, type Anchor, type Flight, type P3 } from "./motion";
import { TRAIL, TRAIL_STEP, TwinkleDrawer } from "./twinkles";

/** The layer the sea's reflection leaves out (World.ts DETAIL_LAYER): twinkles are too small to mirror. */
const DETAIL_LAYER = 1;
/** Seconds to appear, and to fade once it is let go. */
const APPEAR_SECONDS = 0.8;
const FADE_SECONDS = 3;

/** What the bench and the live feed say about one twinkle. */
export interface BeingSpec {
  id: string;
  /** Whose: a citizen's name, or "" for a visitor's agent or the steward's. */
  name: string;
  steward?: boolean;
  anchor: Anchor;
  /** Where it was when this anchor began, and when (the hookup's clock, seconds). */
  from?: P3;
  since?: number;
  landedAt?: number;
  /** 0 to let it fade. */
  shown?: number;
}

interface Being {
  id: string;
  color: Color;
  flight: Flight;
  bright: number;
  want: number;
}

export interface BeingsHookup {
  dispose(): void;
}

declare global {
  interface Window {
    __holoBeings?: {
      set(list: BeingSpec[]): void;
      /** Hold the twinkles' clock at `seconds` (null lets it run). */
      clock(seconds: number | null): void;
      steward(look: { inOffice?: number; working?: number; ringed?: number; sinceRuling?: number }): void;
      drawn(): number;
    };
  }
}

function seedOf(id: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h % 100000;
}

export function attachBeings(opts: { world: World; params: URLSearchParams; viewHeight: () => number; exposure: () => number }): BeingsHookup {
  const { world, params } = opts;
  const bench = params.get("bench") === "1";
  const dev = process.env.NODE_ENV === "development";
  const drawer = new TwinkleDrawer(world.scene, DETAIL_LAYER);
  const steward = world.director.steward;
  const beings = new Map<string, Being>();
  let pinned: number | null = null;
  const started = performance.now();
  const clock = () => (pinned !== null ? pinned : (performance.now() - started) / 1000);
  let lastClock = clock();

  const pos = new Vector3();
  const back = new Vector3();
  const vel = new Vector3();
  const p3: P3 = { x: 0, y: 0, z: 0 };
  const q3: P3 = { x: 0, y: 0, z: 0 };

  const set = (list: BeingSpec[]) => {
    const now = clock();
    const seen = new Set<string>();
    for (const s of list) {
      seen.add(s.id);
      let b = beings.get(s.id);
      if (!b) {
        const color = s.steward ? stewardTwinkleColor() : twinkleColor(s.name || "visitor");
        b = {
          id: s.id,
          color,
          flight: { seed: seedOf(s.id), anchor: s.anchor, from: s.from ?? { x: 0, y: 0, z: 0 }, since: s.since ?? now, landedAt: s.landedAt ?? -Infinity },
          bright: pinned !== null ? 1 : 0,
          want: 1,
        };
        beings.set(s.id, b);
      }
      b.flight.anchor = s.anchor;
      if (s.from) b.flight.from = s.from;
      if (s.since !== undefined) b.flight.since = s.since;
      b.flight.landedAt = s.landedAt ?? -Infinity;
      b.want = s.shown ?? 1;
      if (pinned !== null) b.bright = b.want;
    }
    for (const [id, b] of beings) if (!seen.has(id)) b.want = 0;
  };

  const hook = (camera: PerspectiveCamera) => {
    const now = clock();
    const dt = Math.min(0.25, Math.max(0, now - lastClock));
    lastClock = now;
    const daylight = world.director.seaLight.daylight;
    drawer.begin(camera, opts.viewHeight(), now, daylight, opts.exposure());
    for (const [id, b] of beings) {
      b.bright += Math.sign(b.want - b.bright) * Math.min(Math.abs(b.want - b.bright), dt / (b.want > b.bright ? APPEAR_SECONDS : FADE_SECONDS));
      if (b.want === 0 && b.bright <= 0) {
        beings.delete(id);
        continue;
      }
      const f = b.flight;
      place(f, now, p3);
      place(f, now - 1 / 30, q3);
      pos.set(p3.x, p3.y, p3.z);
      vel.set((p3.x - q3.x) * 30, (p3.y - q3.y) * 30, (p3.z - q3.z) * 30);
      const fl = flare(f, now);
      drawer.add(pos, vel, b.color, b.bright, true, f.seed % 97, fl);
      for (let k = 1; k <= TRAIL; k++) {
        place(f, now - k * TRAIL_STEP, q3);
        back.set(q3.x, q3.y, q3.z);
        // A piece of trail shows only while it is moving: at rest it would sit under the twinkle.
        const gap = back.distanceTo(pos);
        const a = b.bright * (1 - k / (TRAIL + 1)) * Math.min(1, gap / (0.06 * k));
        drawer.add(back, vel, b.color, a * 0.75, false, f.seed % 97, 0, k);
      }
    }
    drawer.end();
  };
  world.beforeRender.push(hook);

  const stops: (() => void)[] = [];
  if (bench || dev) {
    window.__holoBeings = {
      set,
      clock: (seconds) => {
        pinned = seconds;
      },
      steward: (look) => {
        const w = steward.wanted;
        if (look.inOffice !== undefined) w.inOffice = look.inOffice;
        if (look.working !== undefined) w.working = look.working;
        if (look.ringed !== undefined) w.ringed = look.ringed;
        Object.assign(steward.look, w);
        steward.update(steward.sunWorld.value, steward.night.value, steward.gain.value, steward.time.value, 0);
        if (look.sinceRuling !== undefined) steward.setSinceRuling(look.sinceRuling);
      },
      drawn: () => drawer.drawn,
    };
    stops.push(() => delete window.__holoBeings);
  }

  return {
    dispose() {
      const i = world.beforeRender.indexOf(hook);
      if (i >= 0) world.beforeRender.splice(i, 1);
      for (const stop of stops) stop();
      drawer.dispose();
    },
  };
}
