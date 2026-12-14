/**
 * When to say where you are: a pure decision, tested in tests/people/sendRule.test.ts.
 * The sender (sender.ts) keeps the state and does the sending.
 *
 * The server (convex/presence.ts) checks a step only against a fresh row: one
 * in the same reality written less than the law's timeout ago. With no row,
 * the step is taken as an arrival and not checked. So whenever this browser
 * has no accepted send of its own to measure from (the first send of a visit,
 * after the tab comes back, after a jump to a new place, or after refusals in
 * a row) the sender asks for "fresh": clear the row with `presence.leave`,
 * then send. That never loops: the move right after a leave cannot be refused
 * for speed.
 */
import {
  JUMP_MIN_M,
  JUMP_SPEED_M_PER_S,
  MOVE_THRESHOLD_M,
  REFUSALS_BEFORE_FRESH_START,
  RESTING_INTERVAL_MS,
  RISE_THRESHOLD_M,
  TURN_THRESHOLD_RAD,
  movingIntervalMs,
} from "./rates";

export interface Spot {
  x: number;
  y: number;
  z: number;
  heading: number;
}

export interface SendState {
  /** The last spot sent and when (ms), whether or not the server took it. Null before the first send. */
  sent: (Spot & { at: number }) | null;
  /** The last spot the server took and when it was sent (ms). Null when this browser has none to measure from. */
  accepted: (Spot & { at: number }) | null;
  /** A send (or leave) is on its way. Nothing is queued behind it. */
  inFlight: boolean;
  /** Refusals in a row since the last accepted send. */
  refusals: number;
}

export type Decision = "wait" | "send" | "fresh";

export function initialSendState(): SendState {
  return { sent: null, accepted: null, inFlight: false, refusals: 0 };
}

/** The smaller angle between two headings, in radians. */
export function turnBetween(a: number, b: number): number {
  const d = (((a - b) % (2 * Math.PI)) + 3 * Math.PI) % (2 * Math.PI) - Math.PI;
  return Math.abs(d);
}

/** Whether `spot` differs from `last` by more than standing still allows. */
export function hasMoved(spot: Spot, last: Spot): boolean {
  return (
    Math.hypot(spot.x - last.x, spot.z - last.z) > MOVE_THRESHOLD_M ||
    Math.abs(spot.y - last.y) > RISE_THRESHOLD_M ||
    turnBetween(spot.heading, last.heading) > TURN_THRESHOLD_RAD
  );
}

/**
 * What to do now (`now` in ms) for a citizen at `spot`, with `present` people
 * in the world. "fresh" means clear the presence row, then send.
 */
export function decide(state: SendState, spot: Spot, now: number, present: number): Decision {
  if (state.inFlight) return "wait";
  const { accepted, sent } = state;
  const fresh = accepted === null || state.refusals >= REFUSALS_BEFORE_FRESH_START || isJump(accepted, spot, now);
  if (sent === null) return fresh ? "fresh" : "send";
  // Never faster than the moving rate, even to start fresh, so a lost
  // connection or a run of refusals cannot turn into a send every frame.
  const since = now - sent.at;
  const interval = movingIntervalMs(present);
  if (fresh) return since >= interval ? "fresh" : "wait";
  if (hasMoved(spot, sent)) return since >= interval ? "send" : "wait";
  return since >= RESTING_INTERVAL_MS ? "send" : "wait";
}

/** A place this far from the last accepted one, this soon, was not reached on foot. */
export function isJump(accepted: Spot & { at: number }, spot: Spot, now: number): boolean {
  const ground = Math.hypot(spot.x - accepted.x, spot.z - accepted.z);
  const seconds = Math.max((now - accepted.at) / 1000, 0.1);
  return ground > JUMP_MIN_M && ground / seconds > JUMP_SPEED_M_PER_S;
}
