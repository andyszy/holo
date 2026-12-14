/**
 * One person's path as the server reported it, and where to draw them at a
 * given moment. Pure and allocation-free after construction; tested in
 * tests/people/track.test.ts.
 *
 * Samples are stamped with the server's time of the move (`at`, ms). The
 * person is drawn a little in the past (`delayMs()`: their usual gap between
 * sends plus a margin), so the drawn moment nearly always lies between two
 * samples that have both arrived, and they glide from one to the next.
 *
 * Two cases are not a glide:
 *   - After standing still, the next sample can come seconds after the last.
 *     They stood at the old spot until about one usual gap before the new
 *     sample, and walked from there, so the glide covers only that last gap.
 *   - A step faster than anyone can run (a "Go there" jump) is drawn as a
 *     quick fade out at the old spot and back in at the new one (`blink`).
 */
import {
  DRAWN_JUMP_MIN_M,
  DRAWN_JUMP_SPEED_M_PER_S,
  DRAW_DELAY_MARGIN_MS,
  JUMP_BLINK_SECONDS,
  MAX_DRAW_DELAY_MS,
  MIN_DRAW_DELAY_MS,
  MOVING_INTERVAL_MS,
} from "./rates";

export interface Pose {
  x: number;
  y: number;
  z: number;
  heading: number;
  /** 1 normally; dips to 0 and back across a jump to a new place. */
  blink: number;
}

interface Sample {
  at: number;
  x: number;
  y: number;
  z: number;
  heading: number;
}

const SIZE = 8;
/** Gaps longer than this are standing still, not the rhythm of moving sends. */
const LONG_GAP_MS = 2500;

/** Heading a, turned toward b by u along the shorter way round. */
export function lerpAngle(a: number, b: number, u: number): number {
  let d = (b - a) % (2 * Math.PI);
  if (d > Math.PI) d -= 2 * Math.PI;
  if (d < -Math.PI) d += 2 * Math.PI;
  return a + d * u;
}

export class Track {
  private readonly ring: Sample[] = Array.from({ length: SIZE }, () => ({ at: 0, x: 0, y: 0, z: 0, heading: 0 }));
  private head = -1;
  private count = 0;
  /** A running average of the gap between moving sends, ms. */
  gapMs = MOVING_INTERVAL_MS;

  get size(): number {
    return this.count;
  }

  /** The newest sample's time, or -Infinity with none. */
  get lastAt(): number {
    return this.count ? this.ring[this.head]!.at : -Infinity;
  }

  /** Add a sample. Ignores one no newer than the newest. Returns whether it was added. */
  push(at: number, x: number, y: number, z: number, heading: number): boolean {
    if (this.count && at <= this.ring[this.head]!.at) return false;
    if (this.count) {
      const gap = at - this.ring[this.head]!.at;
      if (gap < LONG_GAP_MS) this.gapMs += (gap - this.gapMs) * 0.25;
    }
    this.head = (this.head + 1) % SIZE;
    const s = this.ring[this.head]!;
    s.at = at;
    s.x = x;
    s.y = y;
    s.z = z;
    s.heading = heading;
    this.count = Math.min(this.count + 1, SIZE);
    return true;
  }

  /** Forget the path, keeping nothing (they are about to start again somewhere). */
  clear(): void {
    this.count = 0;
    this.head = -1;
  }

  /** How far in the past to draw this person, ms. */
  delayMs(): number {
    return Math.min(MAX_DRAW_DELAY_MS, Math.max(MIN_DRAW_DELAY_MS, this.gapMs + DRAW_DELAY_MARGIN_MS));
  }

  private at(i: number): Sample {
    // i = 0 is the oldest kept sample.
    return this.ring[(this.head - this.count + 1 + i + SIZE * 2) % SIZE]!;
  }

  /** Where to draw the person at server time `t` (ms). Needs at least one sample. */
  sample(t: number, out: Pose): Pose {
    out.blink = 1;
    const n = this.count;
    if (n === 0) return out;
    const first = this.at(0);
    if (n === 1 || t <= first.at) return copy(out, first);
    const last = this.at(n - 1);
    if (t >= last.at) {
      // Past the newest sample: hold there, finishing a jump's fade in if one just landed.
      const before = this.at(n - 2);
      if (this.isJump(before, last)) out.blink = blinkAt(t - last.at);
      return copy(out, last);
    }
    let i = n - 2;
    while (i > 0 && this.at(i).at > t) i--;
    const a = this.at(i);
    const b = this.at(i + 1);
    if (this.isJump(a, b)) {
      out.blink = blinkAt(t - b.at);
      return copy(out, t < b.at ? a : b);
    }
    const start = this.segmentStart(a, b);
    const u = t <= start ? 0 : (t - start) / (b.at - start);
    out.x = a.x + (b.x - a.x) * u;
    out.y = a.y + (b.y - a.y) * u;
    out.z = a.z + (b.z - a.z) * u;
    out.heading = lerpAngle(a.heading, b.heading, u);
    return out;
  }

  /** When the glide from a to b begins: no earlier than one usual gap before b. */
  private segmentStart(a: Sample, b: Sample): number {
    return Math.max(a.at, b.at - Math.max(this.gapMs, MOVING_INTERVAL_MS) * 1.25);
  }

  private isJump(a: Sample, b: Sample): boolean {
    const ground = Math.hypot(b.x - a.x, b.z - a.z);
    if (ground <= DRAWN_JUMP_MIN_M) return false;
    const seconds = Math.max((b.at - this.segmentStart(a, b)) / 1000, 1e-3);
    return ground / seconds > DRAWN_JUMP_SPEED_M_PER_S;
  }
}

function copy(out: Pose, s: Sample): Pose {
  out.x = s.x;
  out.y = s.y;
  out.z = s.z;
  out.heading = s.heading;
  return out;
}

/** Visibility across a jump at time 0 (ms from the jump): down to 0 and back up. */
function blinkAt(ms: number): number {
  const half = (JUMP_BLINK_SECONDS * 1000) / 2;
  return Math.min(1, Math.abs(ms) / half);
}
