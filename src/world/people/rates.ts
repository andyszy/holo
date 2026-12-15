/**
 * How often a citizen says where they are, and how far behind the present
 * everyone else is drawn. Every timing number for presence lives here.
 *
 * What one send costs. A send is one `presence.move` mutation. It changes the
 * one presence row, which invalidates the live `presence.here` query; Convex
 * runs that query again once and pushes the whole list (every present
 * citizen, about 170 bytes of JSON each) to every browser watching. So with N
 * people present and S sends a second across all of them:
 *   - function calls: about 2 S a second (the mutation plus the query re-run);
 *   - download for each browser: about S x N x 170 bytes a second;
 *   - upload from the server: N times that.
 * The download grows with the square of the crowd, so the moving rate slows
 * once the crowd passes CROWD_FULL_RATE (below): beyond it the total moving
 * sends stay near CROWD_FULL_RATE / MOVING_INTERVAL_MS, about 30 a second.
 *
 * Worked out, all walking at once (the worst case):
 *   10 people: 25 sends/s, ~43 KB/s down per browser, ~50 calls/s.
 *   20 people: 30 sends/s (interval 667 ms), ~100 KB/s down, ~60 calls/s.
 *   30 people: 30 sends/s (interval 1000 ms), ~150 KB/s down, ~60 calls/s.
 * Usually most people stand still; a standing person sends once every
 * RESTING_INTERVAL_MS, so 10 people with 3 walking make about 8 sends a
 * second (~14 KB/s down each). Convex compresses the socket, which cuts the
 * byte figures further.
 *
 * Why these rates:
 *   - 400 ms while moving: a walker covers 0.64 m and a runner 2 m between
 *     samples, short enough that straight-line interpolation between them
 *     reads as walking and only cuts sharp corners a little. Faster costs
 *     linearly more for little visible gain once the watcher interpolates.
 *   - 10 s while standing still: the law drops a citizen after 30 s of
 *     silence (LAWS/natural/presence.md), so two heartbeats can be lost
 *     before anyone vanishes, at a tenth of a send a second each.
 */
import { LAW } from "../../../convex/law";

/** The law drops a citizen who has sent nothing for this long. */
export const PRESENCE_TIMEOUT_MS = LAW.natural.presence.presenceTimeoutSeconds * 1000;

/** Between sends while moving, with up to CROWD_FULL_RATE people present. */
export const MOVING_INTERVAL_MS = 400;
/** Past this many people present, the moving interval grows in proportion to the crowd. */
export const CROWD_FULL_RATE = 12;
/** The moving interval never grows past this, however big the crowd. */
export const MAX_MOVING_INTERVAL_MS = 1500;
/** Between sends while standing still: a heartbeat well inside the law's 30 s timeout. */
export const RESTING_INTERVAL_MS = 10_000;

/** A change smaller than these since the last send counts as standing still. */
export const MOVE_THRESHOLD_M = 0.05;
export const RISE_THRESHOLD_M = 0.15;
export const TURN_THRESHOLD_RAD = 0.1;

/**
 * Ground covered faster than this since the last accepted send cannot be
 * walking or running: it is a jump to a new place, such as "Go there". The
 * sender then clears its presence row first, so the server takes the new
 * place as a fresh arrival rather than refusing a step. It sits between the
 * law's run (5 m/s), which the walker never exceeds, and what the server
 * allows (the run times the law's tolerance, 6.25 m/s).
 */
export const JUMP_SPEED_M_PER_S =
  LAW.natural.movement.runSpeedMetersPerSecond * (1 + 0.9 * (LAW.natural.presence.speedTolerance - 1));
/** A jump also has to cover at least this much ground. */
export const JUMP_MIN_M = 3;
/** After this many refusals in a row the sender clears its row and starts fresh. */
export const REFUSALS_BEFORE_FRESH_START = 2;

/** The moving interval for a crowd of `present` people. */
export function movingIntervalMs(present: number): number {
  const scale = Math.max(1, present / CROWD_FULL_RATE);
  return Math.min(MAX_MOVING_INTERVAL_MS, MOVING_INTERVAL_MS * scale);
}

// Drawing other people ------------------------------------------------------

/**
 * Others are drawn this long after the moment they were at, on top of the
 * typical gap between their sends, so the next sample has nearly always
 * arrived when it is needed (network trip plus the query's re-run).
 */
export const DRAW_DELAY_MARGIN_MS = 250;
/** The draw delay stays inside these bounds. */
export const MIN_DRAW_DELAY_MS = 300;
export const MAX_DRAW_DELAY_MS = 1800;
/**
 * A step this fast between two samples is a jump to a new place, drawn as a
 * quick fade out and back in rather than a slide.
 */
export const DRAWN_JUMP_SPEED_M_PER_S = 9;
export const DRAWN_JUMP_MIN_M = 2.5;
/** Fades, in seconds. */
export const APPEAR_SECONDS = 0.45;
export const LEAVE_SECONDS = 0.6;
export const JUMP_BLINK_SECONDS = 0.4;
