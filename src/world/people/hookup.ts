/**
 * Connects people to a running world: who else is here (drawn by People.ts)
 * and where you are (sent by sender.ts). The engine's wiring is three lines:
 *
 *   const people = attachPeople({ world, camera, walker, params, viewHeight: () => container.clientHeight });
 *   ...in cleanup: people.dispose();
 *
 * It hooks the world's beforeRender list, so it runs once a frame after the
 * walker has moved and before the scene is drawn.
 *
 * Query parameters (bench only, ?bench=1):
 *   ?people=N     N made-up people walking about (benchCrowd.ts), for timing
 *   ?look=NAME    draw the figure as stroll, pebble, coat (figure.ts), sprout
 *                 (sprout.ts), rambler (rambler.ts), islet (islet.ts) or local (local.ts, the default)
 *   ?mood=rest|glad|blink|effort   hold the local look's flat eyes in one mood
 * On the bench `window.__holoPeople.set(rows)` draws any rows a script hands
 * it, for pictures, and `window.__holoPeople.clock(ms, dt)` pins the people's
 * clock to `ms` with frames `dt` seconds apart (null lets it run again), so a
 * script can step a walk frame by frame.
 */
import type { PerspectiveCamera } from "three";

import { watchMe, watchPresence, worldTime } from "@/net";
import type { Walker } from "@/world/walker";
import type { World } from "@/world/World";
import { benchCrowd } from "./benchCrowd";
import { isLookName } from "./figure";
import { holdEyeMood, probePoints } from "./puppet";
import { hereNow } from "./hereNow";
import { createPeople, type PersonProbe, type PersonRow } from "./People";
import { MOVING_INTERVAL_MS } from "./rates";
import { createPresenceSender } from "./sender";

export interface PeopleHookup {
  dispose(): void;
}

declare global {
  interface Window {
    __holoPeople?: { set(rows: PersonRow[]): void; drawn(): number; clock(ms: number | null, dt?: number): void; probe(on: boolean): PersonProbe[]; sea(x: number, z: number): number };
  }
}

/** The layer the sea's reflection leaves out (World.ts DETAIL_LAYER). */
const DETAIL_LAYER = 1;

export function attachPeople(opts: {
  world: World;
  camera: PerspectiveCamera;
  walker: Walker;
  params: URLSearchParams;
  /** The view's height in CSS pixels, for sizing names. */
  viewHeight: () => number;
}): PeopleHookup {
  const { world, walker, params } = opts;
  const bench = params.get("bench") === "1";
  const lookParam = params.get("look");
  const look = bench && isLookName(lookParam) ? lookParam : undefined;
  const mood = bench ? params.get("mood") : null;
  holdEyeMood(
    mood === "rest" ? { blink: 0, glad: 0, effort: 0 } : mood === "glad" ? { blink: 0, glad: 1, effort: 0 } : mood === "blink" ? { blink: 1, glad: 0, effort: 0 } : mood === "effort" ? { blink: 0, glad: 0, effort: 1 } : null,
  );
  // The bench has no server clock; its made-up crowd runs on this machine's.
  let pinnedMs: number | null = null;
  let pinnedDt = 1 / 60;
  const serverNowMs = bench ? () => pinnedMs ?? Date.now() : () => worldTime() * 1000;
  const people = createPeople(world.scene, {
    groundHeight: (x, z) => world.groundHeight(x, z),
    waterHeight: (x, z) => world.water.surfaceHeight(x, z),
    serverNowMs,
    look,
    detailLayer: DETAIL_LAYER,
  });

  const stops: (() => void)[] = [];
  let sender: ReturnType<typeof createPresenceSender> | null = null;

  if (bench) {
    const crowdSize = Math.max(0, Math.min(200, Number(params.get("people") ?? 0) || 0));
    if (crowdSize > 0) {
      const crowd = benchCrowd(crowdSize, 8, 37, (x, z) => world.groundHeight(x, z));
      people.set(crowd.rows(Date.now()));
      const timer = setInterval(() => people.set(crowd.rows(Date.now())), MOVING_INTERVAL_MS);
      stops.push(() => clearInterval(timer));
    }
    window.__holoPeople = {
      set: (rows) => people.set(rows),
      drawn: () => people.drawn,
      // Track everyone's probe points from the next frame on (off again with false), and read the last frame's.
      probe: (on) => {
        probePoints(on);
        return people.probes();
      },
      sea: (x, z) => world.water.surfaceHeight(x, z),
      clock: (ms, dt) => {
        pinnedMs = ms;
        pinnedDt = dt ?? 1 / 60;
      },
    };
    stops.push(() => delete window.__holoPeople);
  } else {
    sender = createPresenceSender({
      present: () => hereNow.get().count,
      document,
      window,
    });
    const s = sender;
    stops.push(
      watchMe((me) => {
        people.setSelf(me?.id ?? null);
        s.setCitizen(me !== null);
      }),
    );
    stops.push(watchPresence((rows) => people.set(rows)));
  }

  let last: number | null = null;
  const hook = (camera: PerspectiveCamera) => {
    const now = performance.now();
    const dt = pinnedMs !== null ? pinnedDt : last === null ? 1 / 60 : Math.min(0.25, (now - last) / 1000);
    last = now;
    sender?.tick(now, walker.feet, walker.yaw);
    people.update(dt, camera, opts.viewHeight(), world.director.seaLight.daylight);
  };
  world.beforeRender.push(hook);

  return {
    dispose() {
      const i = world.beforeRender.indexOf(hook);
      if (i >= 0) world.beforeRender.splice(i, 1);
      for (const stop of stops) stop();
      sender?.dispose();
      people.dispose();
    },
  };
}
