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
 *   ?people=N     N made-up people walking about (benchCrowd.ts), for timing.
 *                 In development this works on the live page too, for pictures.
 *   ?look=NAME    draw the figure as stroll, pebble, coat (figure.ts), sprout
 *                 (sprout.ts), rambler (rambler.ts), islet (islet.ts) or local (local.ts, the default)
 *   ?mood=rest|glad|blink|effort   hold the local look's flat eyes in one mood
 *   ?sendlog=1    development only, not the bench: send as if signed in, to
 *                 nowhere, and keep every send in window.__holoSendLog, so a
 *                 script can see what would go to the server.
 * On the bench `window.__holoPeople.set(rows)` draws any rows a script hands
 * it, for pictures, and `window.__holoPeople.clock(ms, dt)` pins the people's
 * clock to `ms` with frames `dt` seconds apart (null lets it run again), so a
 * script can step a walk frame by frame.
 */
import type { CaptionLayout } from "../captionLayout";
import type { PerspectiveCamera } from "three";

import { watchMe, watchPresence, worldTime } from "@/net";
import { watchVisitorPresence, type VisitorPose } from "@/net/visitorsHere";
import { guestRows } from "./guest";
import type { Walker } from "@/world/walker";
import type { World } from "@/world/World";
import { benchCrowd } from "./benchCrowd";
import { isLookName } from "./figure";
import { holdEyeMood, probePoints } from "./puppet";
import { hereNow } from "./hereNow";
import type { OwnBody } from "./own";
import { createPeople, type PersonHead, type PersonProbe, type PersonRow } from "./People";
import { MOVING_INTERVAL_MS } from "./rates";
import { createPresenceSender } from "./sender";

export interface PeopleHookup {
  portrait<T>(body: OwnBody, draw: () => T): T;
  /** The look's typical stature and swimmers' lift (People.ts figure), for the view from behind. */
  readonly figure: { stature: number; swimLift: number };
  /** Where a citizen's figure is drawn now, and how visible (People.poseOf). */
  poseOf(citizen: string, out: { x: number; y: number; z: number; heading: number }): number;
  /** Everyone else drawn last frame (People.heads). */
  heads(): readonly PersonHead[];
  /** Leave these citizens' names off the scene while a caption says them (People.hideNames). */
  hideNames(citizens: readonly string[]): void;
  dispose(): void;
}

declare global {
  interface Window {
    __holoPeople?: { set(rows: PersonRow[]): void; drawn(): number; clock(ms: number | null, dt?: number): void; probe(on: boolean): PersonProbe[]; sea(x: number, z: number): number };
    __holoSendLog?: { at: number; x: number; y: number; z: number; heading: number }[];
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
  /** The heading to send: the way your figure faces. Defaults to the walker's yaw. */
  heading?: () => number;
  /** Your own figure (own.ts), named here from who you are signed in as. */
  own?: OwnBody;
  /** The name a visitor's own figure is dressed from. */
  visitorLook?: string;
  /** This page's ephemeral public id; never draw its own visitor presence. */
  visitorId?: string;
  /** The shared pass that keeps the world's captions apart (src/world/captionLayout.ts). */
  captions?: CaptionLayout;
}): PeopleHookup {
  const { world, walker, params } = opts;
  const bench = params.get("bench") === "1";
  const devCrowd = !bench && process.env.NODE_ENV === "development" && params.has("people");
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
    captions: opts.captions,
    groundHeight: (x, z) => world.groundHeight(x, z),
    supported: (x, y, z) => world.surfaces.supports(x, y, z),
    ride: (id, revision, pose) => world.surfaces.ride(id, revision, pose),
    waterHeight: (x, z) => world.water.surfaceHeight(x, z),
    serverNowMs,
    look,
    detailLayer: DETAIL_LAYER,
  });

  const stops: (() => void)[] = [];
  walker.blocked = world.village.blocked;
  const dialogue = !bench && world.canvas.parentElement ? world.village.listen(world.canvas.parentElement) : null;
  if (dialogue) stops.push(dialogue.dispose);
  const own = opts.own;
  if (own) {
    if (opts.visitorLook) own.name = opts.visitorLook;
    people.setOwn(own);
  }
  const heading = opts.heading ?? (() => walker.yaw);
  let sender: ReturnType<typeof createPresenceSender> | null = null;

  if (bench || devCrowd) {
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
  }
  if (!bench) {
    const sendLog = process.env.NODE_ENV === "development" && params.get("sendlog") === "1" ? [] as NonNullable<Window["__holoSendLog"]> : null;
    if (sendLog) {
      window.__holoSendLog = sendLog;
      stops.push(() => delete window.__holoSendLog);
    }
    sender = createPresenceSender({
      present: () => hereNow.get().count,
      document,
      window,
      ...(sendLog && {
        send: async (p: { x: number; y: number; z: number }, heading: number) => sendLog.push({ at: performance.now(), x: p.x, y: p.y, z: p.z, heading }),
        leave: async () => {},
      }),
    });
    const s = sender;
    if (sendLog) s.setCitizen(true);
    stops.push(
      watchMe((me) => {
        walker.localTravel = me === null;
        people.setSelf(me?.id ?? null);
        if (own) own.name = me?.name ?? opts.visitorLook ?? "";
        s.setCitizen(sendLog !== null || me !== null);
      }),
    );
    if (!devCrowd) {
      let citizens: readonly PersonRow[] = [];
      let visitors: readonly VisitorPose[] = [];
      const show = () => people.set([
        ...citizens,
        ...guestRows(visitors, opts.visitorId),
      ]);
      stops.push(watchPresence((rows) => {
        citizens = rows;
        show();
      }));
      stops.push(watchVisitorPresence((rows) => {
        visitors = rows;
        show();
      }));
    }
  }

  let last: number | null = null;
  let portrait: OwnBody | null = null;
  let isolated = false;
  const hook = (camera: PerspectiveCamera) => {
    if (portrait) {
      people.setOwn(portrait);
      people.update(0, camera, opts.viewHeight(), world.director.seaLight.daylight, true);
      isolated = true;
      return;
    }
    const now = performance.now();
    const dt = pinnedMs !== null ? pinnedDt : last === null ? 1 / 60 : Math.min(0.25, (now - last) / 1000);
    last = now;
    dialogue?.update(walker, world.currentTime);
    world.flashlight.update(walker, dt, world.qualityName);
    if (!walker.piloting) {
      if (walker.crossing) sender?.cross(now, walker, heading());
      else sender?.tick(now, walker.feet, heading(), walker.support, world.surfaces.sample(walker.support));
    }
    people.update(dt, camera, opts.viewHeight(), world.director.seaLight.daylight);
  };
  world.beforeRender.push(hook);

  return {
    portrait(body, draw) {
      portrait = body;
      isolated = false;
      try {
        const result = draw();
        if (!isolated) throw new Error("Portrait view unavailable.");
        return result;
      } finally {
        portrait = null;
        people.setOwn(own ?? null);
      }
    },
    figure: people.figure,
    poseOf: (citizen, out) => people.poseOf(citizen, out),
    heads: () => people.heads(),
    hideNames: (citizens) => people.hideNames(citizens),
    dispose() {
      const i = world.beforeRender.indexOf(hook);
      if (i >= 0) world.beforeRender.splice(i, 1);
      for (const stop of stops) stop();
      walker.blocked = undefined;
      sender?.dispose();
      people.dispose();
    },
  };
}
