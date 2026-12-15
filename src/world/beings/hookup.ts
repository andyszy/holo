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
 * Pointing at a twinkle shows a caption, text only: whose it is and a status
 * mark ("mika's Claude" and three turning dots while it works; label.ts). A
 * click or a tap shows the same caption for a few seconds. The moon's caption
 * says how the steward is, in words.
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
import { flare, place, type Anchor, type Flight, type P3 } from "./motion";
import { MOTE_SECONDS, stewardDirection } from "./stewardSky";
import { TRAIL, TRAIL_STEP, TwinkleDrawer } from "./twinkles";
import { statusMarkElement, type StatusKind } from "@/app/ui/StatusMark";
import { agentCaption, agentMark, agentWords } from "./label";
import { pressSlop } from "../touch";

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
/** A pointer resting within this many pixels of a twinkle points at it. */
const POINT_PIXELS = 18;
/** A click or a tap is one moment on a light that keeps moving, so it may land a little further off. */
const TAP_PIXELS = 30;
/** How long a click or a tap keeps a twinkle's label up, milliseconds. */
const HOLD_MS = 3000;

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

export interface BeingsHookup {
  /** Whether a click or a tap at this point (CSS pixels) lands on a twinkle or the moon. */
  pointsAt(x: number, y: number): boolean;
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

const DOING: Record<AgentAtWork["act"], string> = {
  person: "with its person",
  site: "starting a site",
  check: "checking a plan",
  commit: "just built something",
};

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
}): BeingsHookup {
  const { world, params } = opts;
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
        anchor = { kind: "build", x: r.place.x, y: r.place.y, z: r.place.z, ground: world.groundHeight(r.place.x, r.place.z) };
      } else if (r.act !== "person" && r.site) {
        anchor = { kind: "site", x: r.site.x, z: r.site.z, radius: r.site.radius, ground: world.groundHeight(r.site.x, r.site.z) };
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
      b.label = agentWords(r.name, r.called, r.act === "person" && r.name ? `with ${r.name}` : DOING[r.act]);
      b.caption = agentCaption(r.name, r.called);
      b.mark = agentMark(r.act);
      b.want = age < QUIET_SECONDS ? Math.min(1, visible * 1.5) : 0;
    }
    // The steward's moon.
    if (sky) {
      steward.wanted.inOffice = sky.inOffice ? 1 : 0;
      steward.wanted.working = sky.ruling ? 1 : 0;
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
    const g = (x: number, z: number) => world.groundHeight(x, z);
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
        doing: landed ? "just built something" : t < start + 4 ? "starting a site" : "checking a plan",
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

  // Pointing: a caption for the twinkle or the moon under the mouse. A click or a tap on one holds it a few seconds.
  // Text only, with a soft shadow to read over sky, sea and sand: nothing about it looks like a button.
  // What the agent is doing is said to assistive technology, not drawn.
  const label = document.createElement("div");
  label.setAttribute("role", "status");
  const captionText = document.createElement("span");
  label.appendChild(captionText);
  let markEl: SVGSVGElement | null = null;
  Object.assign(label.style, {
    position: "fixed",
    left: "0",
    top: "0",
    zIndex: "19",
    pointerEvents: "none",
    visibility: "hidden",
    display: "flex",
    alignItems: "center",
    gap: "0.32em",
    color: "#fff",
    font: "600 15px/1.2 var(--holo-font)",
    textShadow: "0 1px 2px rgba(0, 0, 0, 0.6), 0 0 10px rgba(0, 0, 0, 0.35)",
    filter: "drop-shadow(0 1px 1.5px rgba(0, 0, 0, 0.55))",
    whiteSpace: "nowrap",
    willChange: "transform",
  });
  document.body.appendChild(label);
  // These only watch: they never take the pointer or stop an event, so looking about and walking go on as before.
  let hover: { x: number; y: number } | null = null;
  let press: { id: number; x: number; y: number; mouse: boolean } | null = null;
  /** A click or a tap that has not been looked at yet. */
  let tap: { x: number; y: number } | null = null;
  /** The twinkle (or "moon", at a point) a click or a tap holds up, until when. */
  let held: { id: string; x: number; y: number; until: number } | null = null;
  const onMove = (e: PointerEvent) => {
    if (e.pointerType === "mouse") hover = { x: e.clientX, y: e.clientY };
  };
  const onLeave = (e: PointerEvent) => {
    if (e.pointerType === "mouse") hover = null;
  };
  const onDown = (e: PointerEvent) => {
    const mouse = e.pointerType === "mouse";
    if (mouse && e.button !== 0) return;
    press = { id: e.pointerId, x: e.clientX, y: e.clientY, mouse };
  };
  const onUp = (e: PointerEvent) => {
    if (!press || press.id !== e.pointerId) return;
    // A press that dragged was looking about, not pointing.
    if (Math.hypot(e.clientX - press.x, e.clientY - press.y) < pressSlop(press.mouse ? "mouse" : "touch")) tap = { x: e.clientX, y: e.clientY };
    press = null;
  };
  const onCancel = () => {
    press = null;
  };
  opts.canvas.addEventListener("pointermove", onMove);
  opts.canvas.addEventListener("pointerleave", onLeave);
  opts.canvas.addEventListener("pointerdown", onDown);
  opts.canvas.addEventListener("pointerup", onUp);
  opts.canvas.addEventListener("pointercancel", onCancel);
  const ndc = new Vector3();
  const ray = new Vector3();
  let shown = "";
  let lastCamera: PerspectiveCamera | null = null;
  /** Where a being's head is on screen, or null when it is behind the eye. */
  const screenOf = (b: Being, camera: PerspectiveCamera, rect: DOMRect) => {
    ndc.copy(b.at).project(camera);
    if (ndc.z > 1) return null;
    return { x: rect.left + ((ndc.x + 1) / 2) * rect.width, y: rect.top + ((1 - ndc.y) / 2) * rect.height };
  };
  /** The shown twinkle nearest a point, within `pixels`. */
  const nearest = (x: number, y: number, pixels: number, camera: PerspectiveCamera, rect: DOMRect) => {
    let best = pixels * pixels;
    let found: { b: Being; x: number; y: number } | null = null;
    for (const b of beings.values()) {
      if (b.bright < 0.3 || !b.label) continue;
      const s = screenOf(b, camera, rect);
      if (!s) continue;
      const d2 = (s.x - x) ** 2 + (s.y - y) ** 2;
      if (d2 < best) {
        best = d2;
        found = { b, x: s.x, y: s.y };
      }
    }
    return found;
  };
  const onMoon = (x: number, y: number, camera: PerspectiveCamera, rect: DOMRect) => {
    ray.set(((x - rect.left) / rect.width) * 2 - 1, -((y - rect.top) / rect.height) * 2 + 1, 0.5).unproject(camera).sub(camera.position).normalize();
    return steward.hit(ray);
  };
  const moonWords = () => {
    const w = steward.wanted;
    return w.inOffice < 0.5
      ? sky?.budgetSpent
        ? "The steward · out of office until next month"
        : "The steward · out of office"
      : w.working > 0.5
        ? "The steward · ruling on a petition"
        : "The steward · in office";
  };
  /**
   * A click or a tap that landed on a twinkle. Today it holds the caption up a
   * few seconds; this is where a fuller card for the twinkle would open.
   */
  const picked = (b: Being, now: number) => {
    held = { id: b.id, x: 0, y: 0, until: now + HOLD_MS };
  };
  const pointAt = (camera: PerspectiveCamera) => {
    lastCamera = camera;
    let words = "";
    let caption = "";
    let mark: StatusKind | null = null;
    let lx = 0;
    let ly = 0;
    const now = performance.now();
    if (hover || tap || held) {
      const rect = opts.canvas.getBoundingClientRect();
      if (tap) {
        // A click or a tap holds up what it landed on; one on nothing lets the last go.
        const hit = nearest(tap.x, tap.y, TAP_PIXELS, camera, rect);
        if (hit) picked(hit.b, now);
        else held = onMoon(tap.x, tap.y, camera, rect) ? { id: "moon", x: tap.x, y: tap.y, until: now + HOLD_MS } : null;
        tap = null;
      }
      if (hover) {
        const hit = nearest(hover.x, hover.y, POINT_PIXELS, camera, rect);
        if (hit) {
          words = hit.b.label;
          caption = hit.b.caption;
          mark = hit.b.mark;
          lx = hit.x;
          ly = hit.y - 16;
        } else if (onMoon(hover.x, hover.y, camera, rect)) {
          words = caption = moonWords();
          lx = hover.x;
          ly = hover.y - 22;
        }
      }
      if (held && now >= held.until) held = null;
      if (!words && held) {
        if (held.id === "moon") {
          words = caption = moonWords();
          lx = held.x;
          ly = held.y - 22;
        } else {
          const b = beings.get(held.id);
          const s = b && b.bright > 0.05 ? screenOf(b, camera, rect) : null;
          if (b && s) {
            words = b.label;
            caption = b.caption;
            mark = b.mark;
            lx = s.x;
            ly = s.y - 16;
          }
        }
      }
    }
    const look = `${words}|${caption}|${mark ?? ""}`;
    if (look !== shown) {
      shown = look;
      captionText.textContent = caption;
      label.setAttribute("aria-label", words);
      label.title = words;
      markEl?.remove();
      markEl = mark ? statusMarkElement(mark) : null;
      if (markEl) label.appendChild(markEl);
      label.style.visibility = words ? "visible" : "hidden";
    }
    if (words) label.style.transform = `translate(${lx.toFixed(1)}px, ${ly.toFixed(1)}px) translate(-50%, -100%)`;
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
        if (sky === null) setStewardLook({ inOffice: s.inOffice ? 1 : 0, working: s.ruling ? 1 : 0 }, true);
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
      const ground = world.groundHeight(x, z);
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
    pointsAt(x, y) {
      if (!lastCamera) return false;
      const rect = opts.canvas.getBoundingClientRect();
      return nearest(x, y, TAP_PIXELS, lastCamera, rect) !== null || onMoon(x, y, lastCamera, rect);
    },
    dispose() {
      const i = world.beforeRender.indexOf(hook);
      if (i >= 0) world.beforeRender.splice(i, 1);
      for (const stop of stops) stop();
      opts.canvas.removeEventListener("pointermove", onMove);
      opts.canvas.removeEventListener("pointerleave", onLeave);
      opts.canvas.removeEventListener("pointerdown", onDown);
      opts.canvas.removeEventListener("pointerup", onUp);
      opts.canvas.removeEventListener("pointercancel", onCancel);
      label.remove();
      drawer.dispose();
    },
  };
}
