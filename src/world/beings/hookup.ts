/**
 * Beings other than people: agents at work, drawn as twinkles (twinkles.ts,
 * motion.ts), and the steward's moon (stewardSky.ts). This file follows the
 * server's public facts (convex/beings.ts) and draws the twinkles once a frame
 * from the world's beforeRender hook. Nothing here goes through React.
 *
 * What a page shows is the same for everyone (LAWS/civil/agents.md "Seen at
 * work", LAWS/civil/steward.md "In the sky"):
 *   - an agent that asked where its person stands: a twinkle beside that
 *     person's figure, when this page draws them (citizens who are present);
 *   - an agent that claimed a site, or checked or committed a plan: a twinkle
 *     at its site's stakes, or beside its person when it holds no site; a glad
 *     loop where its build landed;
 *   - the steward: the moon's state, and when a ruling lands, the moon's own
 *     twinkle comes down over the island and goes back up.
 * Pointing at a person, a twinkle or the moon shows a caption, text only,
 * stacked over it (caption.ts): the name ("mika", "mika's Claude", "the
 * steward"), for the steward its state in words, and the status mark nearest
 * the thing. A click or a tap is the page's: `pickAt` says what it landed on,
 * the page opens its card, and `hold` keeps that caption up while it is open.
 *
 * Development only (`next dev`):
 *   ?demo=beings  a loop with two agents at two sites (mika's Claude and kai's agent), the steward ruling and
 *                 its twinkle coming down; made up on this page, nothing sent.
 * Bench and development: window.__holoBeings sets twinkles and the steward's
 * look directly, for pictures and timing (it stops following the server).
 */
import { Color, Vector3, type PerspectiveCamera } from "three";

import { worldTime } from "@/net/clock";
import { watchAgentsAtWork, watchStewardSky, type AgentAtWork, type StewardSkyState } from "@/net/beings";
import type { Site } from "@/world/objects/types";
import type { World } from "@/world/World";
import { LAW } from "../../../convex/law";
import { twinkleColor, stewardTwinkleColor } from "./colors";
import { flare, place, standingHeight, type Anchor, type Flight, type P3 } from "./motion";
import { MOTE_SECONDS, STEWARD_RADIUS_DEG, stewardDirection } from "./stewardSky";
import { TRAIL, TRAIL_STEP, TwinkleDrawer } from "./twinkles";
import type { StatusKind } from "@/app/ui/StatusMark";
import type { PersonHead } from "@/world/people/People";
import { siteCaptionId, type CaptionLayout } from "../captionLayout";
import { makeCaption, type Caption } from "./caption";
import { agentActWords, agentCaption, agentMark, agentWords, moonState } from "./label";

/** The layer the sea's reflection leaves out (World.ts DETAIL_LAYER): twinkles are too small to mirror. */
const DETAIL_LAYER = 1;
/** Seconds to appear, and to fade once it is let go. */
const APPEAR_SECONDS = 0.8;
const FADE_SECONDS = 3;
/** A twinkle stays this long after its agent's last act (LAWS/civil/agents.md#seen_at_work_seconds). */
const QUIET_SECONDS = LAW.civil.agents.seenAtWorkSeconds;
/** Height a person's twinkle measures from: their figure's height, about. */
const PERSON_HEIGHT = 1.6;
/** The steward's visit after a ruling: it leaves the moon as the mote nears the island, stays a while, then goes back. */
const VISIT_DESCEND_AT = MOTE_SECONDS * 0.6;
const VISIT_FLY_SECONDS = 6;
const VISIT_STAY_SECONDS = 14;
/** A pointer resting within this many pixels of a twinkle points at it (more on a coarse pointer). */
const POINT_PIXELS = 18;
const POINT_PIXELS_COARSE = 26;
/** Once a caption is up it stays while the pointer is within this many pixels of the thing, so a moving light does not flicker. */
const KEEP_PIXELS = 28;
const KEEP_PIXELS_COARSE = 38;
/** A click or a tap is one moment on a light that keeps moving, so it may land a little further off. */
const TAP_PIXELS = 30;

/** Where ?demo=beings stands the eye, unless ?start= says otherwise: south of its two sites, facing north to the moon. */
export const DEMO_STAND = [-5, -31, -5, -60] as const;

/** What the bench and the demo say about one twinkle. */
export interface BeingSpec {
  id: string;
  /** Whose: a citizen's name, or "" for a visitor's agent or the steward's. */
  name: string;
  /** What the agent asked to be called ("Claude"); absent for "agent". */
  called?: string;
  steward?: boolean;
  anchor: Anchor;
  /** Where it was when this anchor began, and when (the hookup's clock, seconds). */
  from?: P3;
  since?: number;
  landedAt?: number;
  /** 0 to let it fade. */
  shown?: number;
  /** What pointing at it says after the name. */
  doing?: string;
  /** Its status mark; "working" when not said. */
  mark?: StatusKind;
  flySeconds?: number;
}

interface Being {
  id: string;
  color: Color;
  flight: Flight;
  bright: number;
  want: number;
  steward: boolean;
  /** "mika's agent · checking a plan". */
  label: string;
  /** What its caption draws: "mika's Claude", and its mark. */
  caption: string;
  mark: StatusKind | null;
  /** Where its head was drawn last frame. */
  at: Vector3;
  /** The live row's act and time, so a new act restarts its flight. */
  key: string;
}

/**
 * What a click or a tap landed on: an agent's twinkle (with what its caption
 * says, for a card that has no server row, as in the demo), a person, or the
 * steward (its moon, or its own twinkle while it visits).
 */
export type BeingPick =
  | { kind: "agent"; id: string; title: string; words: string; mark: StatusKind }
  | { kind: "person"; citizen: string; name: string }
  | { kind: "steward"; twinkle: string | null };

export interface BeingsHookup {
  /** What a click or a tap at this point (CSS pixels) lands on: a twinkle, a person or the moon; null for none. */
  pickAt(x: number, y: number): BeingPick | null;
  /** Keep this pick's caption up while the page's card is open on it; null lets it go. */
  hold(pick: BeingPick | null): void;
  /**
   * Where the held caption was last frame (CSS pixels): its centre line `x`, its
   * top, and the point its mark sits over, so a card can hang above it or, near
   * the top of the screen, below the thing. Null when it is off the screen.
   */
  /** Where the card hangs; `span`, the card's size, so it also clears any caption it would cover. */
  anchor(span?: { w: number; h: number }): { x: number; top: number; under: number } | null;
  /** Whether a pick is still drawn on the screen. */
  onScreen(pick: BeingPick): boolean;
  dispose(): void;
}

type StewardLookArg = { inOffice?: number; working?: number; sinceRuling?: number };

declare global {
  interface Window {
    __holoBeings?: {
      set(list: BeingSpec[]): void;
      /** Hold the twinkles' clock at `seconds` (null lets it run). */
      clock(seconds: number | null): void;
      steward(look: StewardLookArg): void;
      drawn(): number;
      /** Where each shown twinkle's head was on screen last frame, CSS pixels, with its label (for scripts that point at one). */
      points(): { label: string; x: number; y: number }[];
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

export function attachBeings(opts: {
  world: World;
  params: URLSearchParams;
  canvas: HTMLElement;
  viewHeight: () => number;
  exposure: () => number;
  /** Where a citizen's figure is drawn now, and how visible (People.poseOf); absent with no people. */
  poseOf?: (citizen: string, out: { x: number; y: number; z: number; heading: number }) => number;
  /** Draw these construction sites instead of the server's (the demo). */
  setSites?: (sites: Site[]) => void;
  /** Everyone drawn (People.heads), for their captions and for picking them, and leaving a name off while its caption shows. */
  people?: { heads(): readonly PersonHead[]; hideNames(citizens: readonly string[]): void };
  /** The one layout pass that keeps the world's captions apart (src/world/captionLayout.ts). */
  captions?: CaptionLayout;
}): BeingsHookup {
  const { world, params } = opts;
  /** The ground, or the sea's surface where the ground is under it (motion.ts standingHeight). */
  const standOn = (x: number, z: number) => standingHeight(world.groundHeight(x, z), world.water.surfaceHeight(x, z));
  const bench = params.get("bench") === "1";
  const dev = process.env.NODE_ENV === "development";
  const demo = dev && !bench && params.get("demo") === "beings";
  const drawer = new TwinkleDrawer(world.scene, DETAIL_LAYER);
  const steward = world.director.steward;
  const beings = new Map<string, Being>();
  let pinned: number | null = null;
  const started = performance.now();
  const clock = () => (pinned !== null ? pinned : (performance.now() - started) / 1000);
  let lastClock = clock();
  /** The server's clock, seconds: the same on every page. */
  const serverSeconds = () => worldTime();
  // Live: follow the server until a script takes over.
  let live = !bench && !demo;
  let rows: AgentAtWork[] = [];
  let sky: StewardSkyState | null = null;
  let lastRuling: number | null = null;
  /** The hookup clock's time when the steward's latest visit began; null when none. */
  let visitAt: number | null = null;

  const pos = new Vector3();
  const back = new Vector3();
  const vel = new Vector3();
  const p3: P3 = { x: 0, y: 0, z: 0 };
  const q3: P3 = { x: 0, y: 0, z: 0 };
  const figure = { x: 0, y: 0, z: 0, heading: 0 };
  const skyPoint = stewardDirection(new Vector3()).multiplyScalar(140);

  const make = (id: string, name: string, isSteward: boolean, anchor: Anchor, from: P3, since: number): Being => {
    const b: Being = {
      id,
      color: isSteward ? stewardTwinkleColor() : twinkleColor(name || "visitor"),
      flight: { seed: seedOf(id), anchor, from: { x: from.x, y: from.y, z: from.z }, since, landedAt: -Infinity },
      bright: pinned !== null ? 1 : 0,
      want: 1,
      steward: isSteward,
      label: "",
      caption: "",
      mark: null,
      at: new Vector3(from.x, from.y, from.z),
      key: "",
    };
    beings.set(id, b);
    return b;
  };

  /** Point a being at a new anchor, flying from wherever it is now. */
  const retarget = (b: Being, anchor: Anchor, now: number, flySeconds?: number) => {
    b.flight.from.x = b.at.x;
    b.flight.from.y = b.at.y;
    b.flight.from.z = b.at.z;
    b.flight.anchor = anchor;
    b.flight.since = now;
    b.flight.flySeconds = flySeconds;
  };

  /** The steward's twinkle only shows while it visits after a ruling, so it is always at work. */
  const stewardCaption = (b: Being) => {
    b.label = "The steward · a ruling just landed";
    b.caption = "the steward";
    b.mark = "working";
  };

  // Bench and demo: a list of specs.
  const set = (list: BeingSpec[]) => {
    const now = clock();
    const seen = new Set<string>();
    for (const s of list) {
      seen.add(s.id);
      const b = beings.get(s.id) ?? make(s.id, s.name, !!s.steward, s.anchor, s.from ?? { x: 0, y: 0, z: 0 }, s.since ?? now);
      b.flight.anchor = s.anchor;
      if (s.from) b.flight.from = s.from;
      if (s.since !== undefined) b.flight.since = s.since;
      b.flight.landedAt = s.landedAt ?? -Infinity;
      b.flight.flySeconds = s.flySeconds;
      b.want = s.shown ?? 1;
      if (s.steward) stewardCaption(b);
      else {
        b.label = agentWords(s.name || null, s.called ?? null, s.doing);
        b.caption = agentCaption(s.name || null, s.called ?? null);
        b.mark = s.mark ?? "working";
      }
      if (pinned !== null) b.bright = b.want;
    }
    for (const [id, b] of beings) if (!seen.has(id)) b.want = 0;
  };

  const setStewardLook = (look: StewardLookArg, snap: boolean) => {
    const w = steward.wanted;
    if (look.inOffice !== undefined) w.inOffice = look.inOffice;
    if (look.working !== undefined) w.working = look.working;
    if (snap) {
      Object.assign(steward.look, w);
      steward.update(steward.sunWorld.value, steward.night.value, steward.gain.value, steward.time.value, 0);
    }
    if (look.sinceRuling !== undefined) steward.setSinceRuling(look.sinceRuling);
  };

  // Live: one twinkle per row the server sends, placed from public facts only.
  const follow = (now: number) => {
    const server = serverSeconds();
    for (const b of beings.values()) if (!b.steward) b.want = 0;
    for (const r of rows) {
      const age = server - r.at / 1000;
      if (age > QUIET_SECONDS + FADE_SECONDS || age < -30) continue;
      // Where it works now: at its build, at its site, or beside its person when this page draws them.
      let anchor: Anchor | null = null;
      let visible = 1;
      if (r.act === "commit" && r.place) {
        anchor = { kind: "build", x: r.place.x, y: r.place.y, z: r.place.z, ground: standOn(r.place.x, r.place.z) };
      } else if (r.act !== "person" && r.site) {
        anchor = { kind: "site", x: r.site.x, z: r.site.z, radius: r.site.radius, ground: standOn(r.site.x, r.site.z) };
      } else if (r.citizen && opts.poseOf) {
        visible = opts.poseOf(r.citizen, figure);
        if (visible > 0) anchor = { kind: "person", x: figure.x, y: figure.y, z: figure.z, heading: figure.heading, height: PERSON_HEIGHT };
      }
      let b = beings.get(r.id);
      if (!anchor) {
        if (b) b.want = 0;
        continue;
      }
      const key = `${r.act}:${r.at}`;
      if (!b) {
        // It first shows where it is working, coming down from a little above.
        const start = anchor.kind === "site" ? { x: anchor.x, y: anchor.ground + 4, z: anchor.z } : { x: anchor.x, y: anchor.y + 3, z: anchor.z };
        b = make(r.id, r.name ?? "", false, anchor, start, now);
      }
      if (b.key !== key) {
        const a = b.flight.anchor;
        if (!(a.kind === anchor.kind && a.x === anchor.x && a.z === anchor.z)) retarget(b, anchor, now);
        b.flight.landedAt = r.act === "commit" ? now - Math.max(0, Math.min(age, 1)) : -Infinity;
        b.key = key;
      } else if (anchor.kind === "person" && b.flight.anchor.kind === "person") {
        // A person walks: the anchor follows their figure without restarting the flight.
        const a = b.flight.anchor;
        a.x = anchor.x;
        a.y = anchor.y;
        a.z = anchor.z;
        a.heading = anchor.heading;
      }
      b.label = agentWords(r.name, r.called, agentActWords(r.act, r.name));
      b.caption = agentCaption(r.name, r.called);
      b.mark = agentMark(r.act);
      b.want = age < QUIET_SECONDS ? Math.min(1, visible * 1.5) : 0;
    }
    // The steward's moon.
    if (sky) {
      steward.wanted.inOffice = sky.inOffice ? 1 : 0;
      // The ring of beads turns while it rules on a petition or reviews a bill.
      steward.wanted.working = sky.ruling || sky.reviewing ? 1 : 0;
      steward.setSinceRuling(sky.lastRuling === null ? 1000 : Math.max(0, server - sky.lastRuling / 1000));
    }
  };

  /** The steward's twinkle after a ruling: it comes down over the island, stays a little, and goes back. */
  const visit = (now: number) => {
    if (visitAt === null) return;
    const t = now - visitAt;
    if (t < VISIT_DESCEND_AT) return;
    let b = beings.get("steward");
    const ground = world.groundHeight(0, 0);
    if (!b) {
      b = make("steward", "", true, { kind: "build", x: 0, y: ground + 4, z: 0, ground }, skyPoint, visitAt + VISIT_DESCEND_AT);
      b.flight.flySeconds = VISIT_FLY_SECONDS;
      stewardCaption(b);
    }
    if (t > VISIT_DESCEND_AT + VISIT_FLY_SECONDS + VISIT_STAY_SECONDS && b.flight.anchor.kind === "build" && b.flight.anchor.x === 0) {
      retarget(b, { kind: "build", x: skyPoint.x, y: skyPoint.y, z: skyPoint.z, ground: skyPoint.y }, now, VISIT_FLY_SECONDS);
      b.want = 0;
    }
    if (t > VISIT_DESCEND_AT + 2 * VISIT_FLY_SECONDS + VISIT_STAY_SECONDS + FADE_SECONDS) visitAt = null;
  };

  // The demo: a loop with two agents at two sites, the steward ruling, and its twinkle coming down.
  const DEMO_LOOP = 44;
  const demoSites: Site[] = [
    { id: "demo-a", position: [-2.5, 0, -50.5], radius: 2, title: "a driftwood bench", builderName: "mika", etaMinutes: 20, startedAt: 0 },
    { id: "demo-b", position: [-9, 0, -46], radius: 2.5, title: "a little shade hut", builderName: "kai", etaMinutes: 30, startedAt: 0 },
  ];
  let demoSitesAt = -Infinity;
  const runDemo = (now: number) => {
    const loop = Math.floor(now / DEMO_LOOP);
    const t = now - loop * DEMO_LOOP;
    const t0 = loop * DEMO_LOOP;
    // The server's own list of sites (empty on a fresh backend) can arrive after ours, so ours is set again now and then.
    if (now - demoSitesAt > 2) {
      demoSitesAt = now;
      opts.setSites?.(demoSites);
    }
    const g = standOn;
    const specs: BeingSpec[] = [];
    const agent = (id: string, name: string, called: string | undefined, s: Site, start: number, landAt: number) => {
      if (t < start) return;
      const [x, , z] = s.position;
      const site: Anchor = { kind: "site", x, z, radius: s.radius, ground: g(x, z) };
      const landed = t >= landAt;
      specs.push({
        id,
        name,
        called,
        anchor: landed ? { kind: "build", x, y: g(x, z) + 0.6, z, ground: g(x, z) } : site,
        from: landed ? undefined : { x: x + 2, y: g(x, z) + 6, z: z - 3 },
        since: landed ? t0 + landAt : t0 + start,
        landedAt: landed ? t0 + landAt : undefined,
        shown: t < DEMO_LOOP - 6 ? 1 : 0,
        doing: agentActWords(landed ? "commit" : t < start + 4 ? "site" : "check", name),
        mark: landed ? "here" : "working",
      });
    };
    agent("demo-mika", "mika", "Claude", demoSites[0]!, 0, 17);
    agent("demo-kai", "kai", undefined, demoSites[1]!, 3, 24);
    // The steward rules from 5 s to 15 s; its ruling lands at 15 s.
    const rulingAt = 15;
    setStewardLook({ inOffice: 1, working: t >= 5 && t < rulingAt ? 1 : 0, sinceRuling: t >= rulingAt ? t - rulingAt : 1000 }, false);
    const vt = t - rulingAt;
    if (vt >= VISIT_DESCEND_AT && vt < VISIT_DESCEND_AT + 2 * VISIT_FLY_SECONDS + VISIT_STAY_SECONDS) {
      const ground = g(-5, -42);
      const down = vt < VISIT_DESCEND_AT + VISIT_FLY_SECONDS + VISIT_STAY_SECONDS;
      specs.push({
        id: "demo-steward",
        name: "",
        steward: true,
        anchor: down ? { kind: "build", x: -5, y: ground + 3, z: -42, ground } : { kind: "build", x: skyPoint.x, y: skyPoint.y, z: skyPoint.z, ground: skyPoint.y },
        from: down ? { x: skyPoint.x, y: skyPoint.y, z: skyPoint.z } : { x: -5, y: ground + 3, z: -42 },
        since: t0 + rulingAt + VISIT_DESCEND_AT + (down ? 0 : VISIT_FLY_SECONDS + VISIT_STAY_SECONDS),
        flySeconds: VISIT_FLY_SECONDS,
        shown: down ? 1 : 0,
      });
    }
    set(specs);
  };

  // Pointing: a caption for the person, twinkle or moon under the mouse. Text only, with a soft shadow to read over
  // sky, sea and sand, stacked over what it names: the name on top, for the steward a smaller line of its state,
  // then the mark, centred, closest to the head (or the twinkle, or the moon). Nothing about it looks like a button.
  // A click or a tap opens the page's card instead (pickAt, hold): its caption stays up while the card is open.
  const hoverCaption = makeCaption();
  const heldCaption = makeCaption();
  // These only watch: they never take the pointer or stop an event, so looking about and walking go on as before.
  let hover: { x: number; y: number } | null = null;
  /** What the page's card is open on, whose caption stays up. */
  let held: BeingPick | null = null;
  const onMove = (e: PointerEvent) => {
    if (e.pointerType === "mouse") hover = { x: e.clientX, y: e.clientY };
  };
  const onLeave = (e: PointerEvent) => {
    if (e.pointerType === "mouse") hover = null;
  };
  opts.canvas.addEventListener("pointermove", onMove);
  opts.canvas.addEventListener("pointerleave", onLeave);
  const ndc = new Vector3();
  const ray = new Vector3();
  const tmp = new Vector3();
  let lastCamera: PerspectiveCamera | null = null;
  let lastRect: DOMRect | null = null;
  /** Where a point in the world is on screen, or null when it is behind the eye. */
  const screenAt = (v: Vector3, camera: PerspectiveCamera, rect: DOMRect) => {
    ndc.copy(v).project(camera);
    if (ndc.z > 1) return null;
    return { x: rect.left + ((ndc.x + 1) / 2) * rect.width, y: rect.top + ((1 - ndc.y) / 2) * rect.height };
  };
  /** The shown twinkle nearest a point, within `pixels`. */
  const nearest = (x: number, y: number, pixels: number, camera: PerspectiveCamera, rect: DOMRect) => {
    let best = pixels * pixels;
    let found: { b: Being; x: number; y: number } | null = null;
    for (const b of beings.values()) {
      if (b.bright < 0.3 || !b.label) continue;
      const s = screenAt(b.at, camera, rect);
      if (!s) continue;
      const d2 = (s.x - x) ** 2 + (s.y - y) ** 2;
      if (d2 < best) {
        best = d2;
        found = { b, x: s.x, y: s.y };
      }
    }
    return found;
  };
  /** Where a person's head and feet are on screen. */
  const personOnScreen = (h: PersonHead, camera: PerspectiveCamera, rect: DOMRect) => {
    const top = screenAt(tmp.set(h.x, h.top, h.z), camera, rect);
    if (!top) return null;
    const feet = screenAt(tmp.set(h.x, h.feet, h.z), camera, rect);
    return feet ? { x: top.x, top: top.y, feet: feet.y } : null;
  };
  /** The person whose figure is under a point, nearest the eye's line first. */
  const personAt = (x: number, y: number, slop: number, camera: PerspectiveCamera, rect: DOMRect) => {
    if (!opts.people) return null;
    let best = Infinity;
    let found: PersonHead | null = null;
    for (const h of opts.people.heads()) {
      if (h.visitor) continue;
      if (h.visible < 0.3) continue;
      const s = personOnScreen(h, camera, rect);
      if (!s) continue;
      const tall = Math.max(8, s.feet - s.top);
      const half = Math.max(slop * 0.6, tall * 0.28);
      if (Math.abs(x - s.x) > half || y < s.top - slop || y > s.feet + slop * 0.3) continue;
      const d = Math.abs(x - s.x) + Math.abs(y - (s.top + s.feet) / 2) * 0.5;
      if (d < best) {
        best = d;
        found = h;
      }
    }
    return found;
  };
  const onMoon = (x: number, y: number, camera: PerspectiveCamera, rect: DOMRect) => {
    ray.set(((x - rect.left) / rect.width) * 2 - 1, -((y - rect.top) / rect.height) * 2 + 1, 0.5).unproject(camera).sub(camera.position).normalize();
    return steward.hit(ray);
  };
  /** The top of the moon's disc on screen, or null when it is behind the eye. */
  const moonDir = new Vector3();
  const moonTop = (camera: PerspectiveCamera, rect: DOMRect) => {
    const dir = stewardDirection(moonDir);
    // Any point along the moon's direction lands on the same pixel; one 10 m out stays inside the camera's far plane.
    const c = screenAt(tmp.copy(camera.position).addScaledVector(dir, 10), camera, rect);
    if (!c) return null;
    const r = (Math.tan((STEWARD_RADIUS_DEG * Math.PI) / 180) / Math.tan((camera.fov * Math.PI) / 360)) * (rect.height / 2);
    return { x: c.x, y: c.y - r };
  };
  /** The moon's centre and radius on screen, or null when it is behind the eye. */
  const moonDisc = (camera: PerspectiveCamera, rect: DOMRect) => {
    const c = screenAt(tmp.copy(camera.position).addScaledVector(stewardDirection(moonDir), 10), camera, rect);
    if (!c) return null;
    return { x: c.x, y: c.y, r: (Math.tan((STEWARD_RADIUS_DEG * Math.PI) / 180) / Math.tan((camera.fov * Math.PI) / 360)) * (rect.height / 2) };
  };
  /** Whether the pointer at (x, y) is still within `keep` pixels of what it already points at, measured where it is this frame. */
  const stillUnder = (pick: BeingPick, x: number, y: number, keep: number, camera: PerspectiveCamera, rect: DOMRect): boolean => {
    if (pick.kind === "person") {
      const h = opts.people?.heads().find((p) => p.citizen === pick.citizen);
      const s = h && h.visible > 0.05 ? personOnScreen(h, camera, rect) : null;
      if (!s) return false;
      const half = Math.max(keep * 0.6, Math.max(8, s.feet - s.top) * 0.28) + (keep - POINT_PIXELS) * 0.5;
      return Math.abs(x - s.x) <= half && y >= s.top - keep && y <= s.feet + keep * 0.3;
    }
    if (pick.kind === "steward" && pick.twinkle === null) {
      const m = moonDisc(camera, rect);
      return !!m && Math.hypot(x - m.x, y - m.y) <= m.r + (keep - POINT_PIXELS);
    }
    const b = beings.get(pick.kind === "agent" ? pick.id : (pick.twinkle ?? ""));
    const s = b && b.bright > 0.05 ? screenAt(b.at, camera, rect) : null;
    return !!s && Math.hypot(x - s.x, y - s.y) <= keep;
  };
  /** What the resting pointer pointed at last frame; kept while it stays near (KEEP_PIXELS). */
  let hovered: BeingPick | null = null;
  const coarse = typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches;
  const pointPixels = coarse ? POINT_PIXELS_COARSE : POINT_PIXELS;
  const keepPixels = coarse ? KEEP_PIXELS_COARSE : KEEP_PIXELS;
  /** The steward's state, as the moon shows it. */
  const reviewingNow = () => !!sky && !sky.ruling && sky.reviewing !== null;
  const moonNow = () => moonState(steward.wanted, sky?.budgetSpent ?? false, reviewingNow());

  /** What a caption says for a pick, and the point (CSS pixels) its mark sits over; null when it is not on screen. */
  type Placed = Caption & { x: number; y: number; id: string; depth: number; over?: string };
  const captionFor = (pick: BeingPick, camera: PerspectiveCamera, rect: DOMRect): Placed | null => {
    if (pick.kind === "person") {
      const h = opts.people?.heads().find((p) => p.citizen === pick.citizen);
      const s = h && h.visible > 0.05 ? personOnScreen(h, camera, rect) : null;
      const depth = h ? camera.position.distanceTo(tmp.set(h.x, h.top, h.z)) : 0;
      return s && h ? { name: h.name, line: "", mark: "here", words: `${h.name} · in the world`, x: s.x, y: s.top, id: `person:${h.citizen}`, depth } : null;
    }
    if (pick.kind === "steward" && pick.twinkle === null) {
      const top = moonTop(camera, rect);
      const m = moonNow();
      return top ? { name: "the steward", line: m.line, mark: m.mark, words: `the steward · ${m.line}`, x: top.x, y: top.y, id: "moon", depth: 1e9 } : null;
    }
    const b = beings.get(pick.kind === "agent" ? pick.id : (pick.twinkle ?? ""));
    const s = b && b.bright > 0.05 ? screenAt(b.at, camera, rect) : null;
    if (!b || !s) return null;
    const a = b.flight.anchor;
    // A twinkle is a point of light: its mark sits a little over it. At its site, its caption goes above the site's label.
    return { name: b.caption, line: "", mark: b.mark, words: b.label, x: s.x, y: s.y - 6, id: `being:${b.id}`, depth: camera.position.distanceTo(b.at), over: a.kind === "site" ? siteCaptionId(a.x, a.z) : undefined };
  };
  /** Draw a caption where the shared layout puts it, and hand its box to the layout for the next frame. */
  const showPlaced = (layer: ReturnType<typeof makeCaption>, c: Placed, vw: number) => {
    const out = layer.show(c, vw, opts.captions?.lift(c.id) ?? 0);
    opts.captions?.put({ id: c.id, x: out.x, bottom: out.bottom, w: out.w, h: out.h, depth: c.depth, over: c.over });
    return out;
  };

  /** What is under a point, for a click or a tap (TAP_PIXELS) or a resting pointer (POINT_PIXELS). */
  const pickUnder = (x: number, y: number, pixels: number, camera: PerspectiveCamera, rect: DOMRect): BeingPick | null => {
    const hit = nearest(x, y, pixels, camera, rect);
    if (hit) return hit.b.steward ? { kind: "steward", twinkle: hit.b.id } : { kind: "agent", id: hit.b.id, title: hit.b.caption, words: hit.b.label, mark: hit.b.mark ?? "working" };
    const person = personAt(x, y, pixels, camera, rect);
    if (person) return { kind: "person", citizen: person.citizen, name: person.name };
    return onMoon(x, y, camera, rect) ? { kind: "steward", twinkle: null } : null;
  };
  const samePick = (a: BeingPick | null, b: BeingPick | null) =>
    !!a && !!b && a.kind === b.kind && (a.kind === "agent" ? a.id === (b as typeof a).id : a.kind === "person" ? a.citizen === (b as typeof a).citizen : a.twinkle === (b as typeof a).twinkle);
  /** Where the held caption was drawn last frame, for the card. */
  let heldTop: { x: number; top: number; under: number } | null = null;
  let heldId: string | null = null;

  const pointAt = (camera: PerspectiveCamera) => {
    lastCamera = camera;
    const rect = opts.canvas.getBoundingClientRect();
    lastRect = rect;
    const hidden: string[] = [];
    const vw = window.innerWidth;
    const heldNow = held ? captionFor(held, camera, rect) : null;
    if (heldNow) {
      const top = showPlaced(heldCaption, heldNow, vw);
      heldTop = { x: top.x, top: top.y, under: heldNow.y };
      heldId = heldNow.id;
    } else {
      heldCaption.hide();
      heldTop = null;
    }
    if (held?.kind === "person" && heldNow) hidden.push(held.citizen);
    // Tested every frame against where things are now; what the pointer already points at holds until it is KEEP_PIXELS off.
    if (!hover) hovered = null;
    else if (!hovered || !stillUnder(hovered, hover.x, hover.y, keepPixels, camera, rect)) hovered = pickUnder(hover.x, hover.y, pointPixels, camera, rect);
    const hoverNow = hovered && !samePick(hovered, held) ? captionFor(hovered, camera, rect) : null;
    if (hoverNow) {
      showPlaced(hoverCaption, hoverNow, vw);
      if (hovered?.kind === "person") hidden.push(hovered.citizen);
    } else hoverCaption.hide();
    opts.people?.hideNames(hidden);
  };

  const hook = (camera: PerspectiveCamera) => {
    const now = clock();
    const dt = Math.min(0.25, Math.max(0, now - lastClock));
    lastClock = now;
    if (live) {
      follow(now);
      visit(now);
    } else if (demo) runDemo(now);
    const daylight = world.director.seaLight.daylight;
    drawer.begin(camera, opts.viewHeight(), now, daylight, opts.exposure());
    // Clear the previous frame's agent markers and trails for the shutter.
    if (camera.userData.privatePortrait) {
      drawer.end();
      return;
    }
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
      b.at.copy(pos);
      vel.set((p3.x - q3.x) * 30, (p3.y - q3.y) * 30, (p3.z - q3.z) * 30);
      const fl = flare(f, now);
      drawer.add(pos, vel, b.color, b.bright, true, f.seed % 97, fl, 0, b.steward);
      for (let k = 1; k <= TRAIL; k++) {
        place(f, now - k * TRAIL_STEP, q3);
        back.set(q3.x, q3.y, q3.z);
        // A piece of trail shows only while it is moving: at rest it would sit under the twinkle.
        const gap = back.distanceTo(pos);
        const a = b.bright * (1 - k / (TRAIL + 1)) * Math.min(1, gap / (0.06 * k));
        drawer.add(back, vel, b.color, a * 0.75, false, f.seed % 97, 0, k, b.steward);
      }
    }
    drawer.end();
    pointAt(camera);
  };
  world.beforeRender.push(hook);

  const stops: (() => void)[] = [];
  if (!bench && !demo) {
    stops.push(
      watchAgentsAtWork((list) => {
        rows = list;
      }),
    );
    stops.push(
      watchStewardSky((s) => {
        // A ruling that landed while this page watched sends the steward's twinkle down; older ones do not.
        if (lastRuling !== null && s.lastRuling !== null && s.lastRuling > lastRuling && serverSeconds() - s.lastRuling / 1000 < 30) {
          visitAt = clock() - Math.max(0, serverSeconds() - s.lastRuling / 1000);
        }
        // The first answer shows the state at once, without easing in.
        if (sky === null) setStewardLook({ inOffice: s.inOffice ? 1 : 0, working: s.ruling || s.reviewing ? 1 : 0 }, true);
        lastRuling = s.lastRuling ?? 0;
        sky = s;
      }),
    );
  }
  // The bench's crowd of twinkles (?bench=1&twinkles=12): each works a small site round the monkeypod, where the bench's people stand.
  const benchCount = bench ? Math.max(0, Math.min(64, Number(params.get("twinkles") ?? 0) || 0)) : 0;
  if (benchCount > 0) {
    const specs: BeingSpec[] = [];
    for (let i = 0; i < benchCount; i++) {
      const a = (i / benchCount) * Math.PI * 2;
      const x = 8 + Math.cos(a) * 9;
      const z = 37 + Math.sin(a) * 9;
      const ground = standOn(x, z);
      specs.push({ id: `bench-${i}`, name: `bench${i}`, steward: i === 0, anchor: { kind: "site", x, z, radius: 2, ground }, from: { x, y: ground + 4, z }, since: 0 });
    }
    set(specs);
  }
  if (bench || dev) {
    window.__holoBeings = {
      set: (list) => {
        live = false;
        set(list);
      },
      clock: (seconds) => {
        pinned = seconds;
      },
      steward: (look) => {
        live = false;
        setStewardLook(look, true);
      },
      drawn: () => drawer.drawn,
      points: () => {
        const rect = opts.canvas.getBoundingClientRect();
        const out: { label: string; x: number; y: number }[] = [];
        if (!lastCamera) return out;
        for (const b of beings.values()) {
          if (b.bright < 0.3) continue;
          ndc.copy(b.at).project(lastCamera);
          if (ndc.z > 1) continue;
          out.push({ label: b.label, x: rect.left + ((ndc.x + 1) / 2) * rect.width, y: rect.top + ((1 - ndc.y) / 2) * rect.height });
        }
        return out;
      },
    };
    stops.push(() => delete window.__holoBeings);
  }

  return {
    pickAt(x, y) {
      if (!lastCamera) return null;
      return pickUnder(x, y, TAP_PIXELS, lastCamera, opts.canvas.getBoundingClientRect());
    },
    hold(pick) {
      held = pick;
      if (!pick) heldTop = null;
    },
    anchor(span) {
      // The card stands over whatever stack ended up on top of its caption, clear of any caption it would cover.
      const top = heldTop && heldId ? opts.captions?.topOver(heldId, span) : null;
      return heldTop && top != null ? { ...heldTop, top: Math.min(heldTop.top, top) } : heldTop;
    },
    onScreen(pick) {
      return !!(lastCamera && lastRect && captionFor(pick, lastCamera, lastRect));
    },
    dispose() {
      const i = world.beforeRender.indexOf(hook);
      if (i >= 0) world.beforeRender.splice(i, 1);
      for (const stop of stops) stop();
      opts.canvas.removeEventListener("pointermove", onMove);
      opts.canvas.removeEventListener("pointerleave", onLeave);
      hoverCaption.remove();
      heldCaption.remove();
      opts.people?.hideNames([]);
      drawer.dispose();
    },
  };
}
