/**
 * How a twinkle moves: a pure function of time and a few facts, so every
 * browser draws the same flight from the same facts and nothing moves on the
 * server. The facts are where it works now (beside its person, at a site, or
 * at a build that just landed) and when that began; between facts it darts
 * between points of interest and pauses, the way a pointer moves when someone
 * is at work.
 *
 * Nothing here allocates: every function writes into an `out` vector.
 */

/** A point in metres (+Y up). */
export interface P3 {
  x: number;
  y: number;
  z: number;
}

/** Where a twinkle is working. */
export type Anchor =
  | { kind: "person"; x: number; y: number; z: number; heading: number; height: number }
  | { kind: "site"; x: number; z: number; radius: number; ground: number }
  | { kind: "build"; x: number; y: number; z: number; ground: number };

export interface Flight {
  /** A number fixed per twinkle (its key), so each one has its own habits. */
  seed: number;
  anchor: Anchor;
  /** Where it was when the anchor changed, and when (seconds, any clock that the caller keeps). */
  from: P3;
  since: number;
  /** When its build landed, for the flourish; -Infinity when it has not. */
  landedAt: number;
  /** How long its flight to the anchor takes, seconds, when not the usual (the steward's slow descent). */
  flySeconds?: number;
}

/** Seconds per hop: a dart, then a pause. */
export const HOP_SECONDS = 1.45;
/** How long a dart takes within a hop. */
const DART_SECONDS = 0.36;
/** Metres per second when it flies to a new place; the flight takes at least FLY_MIN and at most FLY_MAX seconds. */
const FLY_SPEED = 7;
const FLY_MIN = 0.7;
const FLY_MAX = 4;
/** How long the flourish lasts when a build lands. */
export const FLOURISH_SECONDS = 1.8;
/** Height of the site's stakes and the sign's post (src/world/objects/site.ts STAKE_H, POST_H). */
const STAKE_TOP = 1.16;
const SIGN_TOP = 1.5;

/** A repeatable number in [0, 1) from two integers. */
export function hash2(a: number, b: number): number {
  let h = Math.imul(a | 0, 0x27d4eb2d) ^ Math.imul((b | 0) + 0x165667b1, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const smoothstep = (t: number) => t * t * (3 - 2 * t);
/** Ease out with a little overshoot, settling at 1. */
const settle = (t: number) => {
  const s = 1.7;
  const u = t - 1;
  return 1 + u * u * ((s + 1) * u + s);
};

/**
 * The `n`th point of interest the twinkle visits around its anchor, for the
 * hop that starts `n` hops after the anchor was set.
 */
export function pointOfInterest(f: Flight, n: number, out: P3): P3 {
  const a = f.anchor;
  const r = hash2(f.seed, n);
  const r2 = hash2(f.seed + 7, n);
  if (a.kind === "person") {
    // Beside its person: at a shoulder, just over the head, or out in front where they are looking.
    const side = r < 0.42 ? 1 : r < 0.84 ? -1 : 0;
    // Heading 0 faces -Z (north), as the walker's yaw does; right is +X then.
    const fx = -Math.sin(a.heading);
    const fz = -Math.cos(a.heading);
    const rx = -fz;
    const rz = fx;
    const out1 = side === 0 ? 0.15 : 0.5 + r2 * 0.15;
    out.x = a.x + rx * side * out1 + fx * (side === 0 ? 0.3 : 0.12);
    out.z = a.z + rz * side * out1 + fz * (side === 0 ? 0.3 : 0.12);
    out.y = a.y + a.height * (side === 0 ? 1.2 : 0.86 + r2 * 0.18);
    return out;
  }
  if (a.kind === "site") {
    const half = Math.max(0.6, a.radius / Math.SQRT2);
    const pick = Math.floor(r * 7);
    if (pick < 4) {
      // A stake's painted top.
      const sx = pick === 0 || pick === 3 ? -1 : 1;
      const sz = pick < 2 ? -1 : 1;
      out.x = a.x + sx * half;
      out.z = a.z + sz * half;
      out.y = a.ground + STAKE_TOP + 0.1 + r2 * 0.12;
    } else if (pick === 4) {
      // The sign.
      out.x = a.x + (r2 - 0.5) * 0.4;
      out.z = a.z + half + 0.35;
      out.y = a.ground + SIGN_TOP + 0.12;
    } else {
      // Over the plot, where the thing will stand, low or high.
      const ang = r2 * Math.PI * 2;
      const rad = half * 0.6 * hash2(f.seed + 3, n);
      out.x = a.x + Math.cos(ang) * rad;
      out.z = a.z + Math.sin(ang) * rad;
      out.y = a.ground + 0.5 + hash2(f.seed + 5, n) * 1.4;
    }
    return out;
  }
  // A build that landed: it circles slowly, looking at what was made.
  const ang = (n * 1.3 + r * 0.8) % (Math.PI * 2);
  const rad = 0.9 + r2 * 0.6;
  out.x = a.x + Math.cos(ang) * rad;
  out.z = a.z + Math.sin(ang) * rad;
  out.y = Math.max(a.ground + 0.8, a.y) + 0.3 + r * 0.6;
  return out;
}

const q0: P3 = { x: 0, y: 0, z: 0 };
const q1: P3 = { x: 0, y: 0, z: 0 };
const q2: P3 = { x: 0, y: 0, z: 0 };

/** Where the twinkle is among its points of interest at `t` seconds after its anchor was set. */
function hopping(f: Flight, t: number, out: P3): P3 {
  const n = Math.max(0, Math.floor(t / HOP_SECONDS));
  const within = t - n * HOP_SECONDS;
  const target = pointOfInterest(f, n, q1);
  // A small hover while it pauses: a slow figure of eight a few centimetres across.
  const w = t * 2.1 + f.seed * 0.001;
  const hx = Math.sin(w) * 0.035;
  const hy = Math.sin(w * 2) * 0.025;
  if (n === 0 || within >= DART_SECONDS) {
    out.x = target.x + hx;
    out.y = target.y + hy;
    out.z = target.z;
    return out;
  }
  const prev = pointOfInterest(f, n - 1, q0);
  const k = settle(Math.min(1, within / DART_SECONDS));
  const dist = Math.hypot(target.x - prev.x, target.y - prev.y, target.z - prev.z);
  // A dart arcs up a little, more for a longer one.
  const lift = Math.min(0.5, dist * 0.22) * Math.sin(Math.min(1, within / DART_SECONDS) * Math.PI);
  out.x = prev.x + (target.x - prev.x) * k + hx;
  out.y = prev.y + (target.y - prev.y) * k + lift + hy;
  out.z = prev.z + (target.z - prev.z) * k;
  return out;
}

/** Seconds a flight from `from` to its new anchor takes. */
/**
 * What a twinkle stands on at a point: the ground, or the sea's surface where
 * the ground is under water, so an agent at an offshore site (a ship's) works
 * over the water instead of on the seabed. Its stakes' circuit follows.
 */
export function standingHeight(ground: number, sea: number): number {
  return Math.max(ground, sea);
}

export function flightSeconds(f: Flight): number {
  if (f.flySeconds !== undefined) return f.flySeconds;
  const a = f.anchor;
  const ay = a.kind === "site" ? a.ground + 1.2 : a.y + (a.kind === "person" ? a.height * 0.9 : 0.8);
  const d = Math.hypot(a.x - f.from.x, ay - f.from.y, a.z - f.from.z);
  return Math.min(FLY_MAX, Math.max(FLY_MIN, d / FLY_SPEED));
}

/**
 * Where the twinkle is at time `now`: flying from where it was to its new
 * anchor, then hopping about it, with a flourish when its build has landed.
 */
export function place(f: Flight, now: number, out: P3): P3 {
  const t = now - f.since;
  const fly = flightSeconds(f);
  if (t < fly) {
    // It flies over in an arc and arrives at the first point of interest.
    hopping(f, 0, q2);
    const k = smoothstep(Math.max(0, t / fly));
    const d = Math.hypot(q2.x - f.from.x, q2.z - f.from.z);
    const lift = f.flySeconds !== undefined ? 0 : Math.min(6, 0.8 + d * 0.18) * Math.sin(k * Math.PI);
    out.x = f.from.x + (q2.x - f.from.x) * k;
    out.y = f.from.y + (q2.y - f.from.y) * k + lift;
    out.z = f.from.z + (q2.z - f.from.z) * k;
    return out;
  }
  hopping(f, t - fly, out);
  const since = now - f.landedAt;
  if (since >= 0 && since < FLOURISH_SECONDS) {
    // A glad loop: up and once round, then back down to where it was.
    const u = since / FLOURISH_SECONDS;
    const rise = Math.sin(u * Math.PI) * 0.9;
    const ang = u * Math.PI * 2 + f.seed;
    const rad = Math.sin(u * Math.PI) * 0.55;
    out.x += Math.cos(ang) * rad;
    out.z += Math.sin(ang) * rad;
    out.y += rise;
  }
  return out;
}

/** How bright the flourish's flare is at `now`: 0 to 1. */
export function flare(f: Flight, now: number): number {
  const s = now - f.landedAt;
  if (!(s >= 0) || s > FLOURISH_SECONDS * 1.4) return 0;
  return Math.exp(-s * 2.2) * 0.6 + Math.sin(Math.min(1, s / FLOURISH_SECONDS) * Math.PI) * 0.5;
}
