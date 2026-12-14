/** The send decision (src/world/people/sendRule.ts) and its rates (rates.ts). */
import { expect, test } from "vitest";

import { LAW } from "../../convex/law";
import {
  JUMP_SPEED_M_PER_S,
  MAX_MOVING_INTERVAL_MS,
  MOVING_INTERVAL_MS,
  PRESENCE_TIMEOUT_MS,
  RESTING_INTERVAL_MS,
  movingIntervalMs,
} from "../../src/world/people/rates";
import { decide, initialSendState, turnBetween, type SendState, type Spot } from "../../src/world/people/sendRule";

const at = (x: number, z: number, heading = 0, y = 1): Spot => ({ x, y, z, heading });
function sentAt(spot: Spot, when: number): SendState {
  return { sent: { ...spot, at: when }, accepted: { ...spot, at: when }, inFlight: false, refusals: 0 };
}

test("the first send of a visit starts fresh: clear any old row, then send", () => {
  expect(decide(initialSendState(), at(0, 0), 0, 1)).toBe("fresh");
});

test("nothing is sent while a send is on its way", () => {
  const s = { ...sentAt(at(0, 0), 0), inFlight: true };
  expect(decide(s, at(5, 0), 10_000, 1)).toBe("wait");
});

test("moving: a send every MOVING_INTERVAL_MS, not sooner", () => {
  const s = sentAt(at(0, 0), 0);
  expect(decide(s, at(0.5, 0), MOVING_INTERVAL_MS - 1, 1)).toBe("wait");
  expect(decide(s, at(0.5, 0), MOVING_INTERVAL_MS, 1)).toBe("send");
});

test("turning on the spot or jumping up counts as moving; a tiny shuffle does not", () => {
  const s = sentAt(at(0, 0), 0);
  expect(decide(s, at(0, 0, 0.5), MOVING_INTERVAL_MS, 1)).toBe("send");
  expect(decide(s, at(0, 0, 0, 1.5), MOVING_INTERVAL_MS, 1)).toBe("send");
  expect(decide(s, at(0.01, 0, 0.01), MOVING_INTERVAL_MS, 1)).toBe("wait");
});

test("standing still: a heartbeat every RESTING_INTERVAL_MS, well inside the law's timeout", () => {
  const s = sentAt(at(0, 0), 0);
  expect(decide(s, at(0, 0), RESTING_INTERVAL_MS - 1, 1)).toBe("wait");
  expect(decide(s, at(0, 0), RESTING_INTERVAL_MS, 1)).toBe("send");
  expect(RESTING_INTERVAL_MS * 2).toBeLessThan(PRESENCE_TIMEOUT_MS);
});

test("a crowd slows the moving rate, up to a cap", () => {
  expect(movingIntervalMs(1)).toBe(MOVING_INTERVAL_MS);
  expect(movingIntervalMs(12)).toBe(MOVING_INTERVAL_MS);
  expect(movingIntervalMs(24)).toBe(MOVING_INTERVAL_MS * 2);
  expect(movingIntervalMs(500)).toBe(MAX_MOVING_INTERVAL_MS);
  const s = sentAt(at(0, 0), 0);
  expect(decide(s, at(1, 0), MOVING_INTERVAL_MS, 30)).toBe("wait");
});

test("the jump threshold sits between a run and what the server allows", () => {
  const run = LAW.natural.movement.runSpeedMetersPerSecond;
  expect(JUMP_SPEED_M_PER_S).toBeGreaterThan(run);
  expect(JUMP_SPEED_M_PER_S).toBeLessThan(run * LAW.natural.presence.speedTolerance);
});

test("running flat out is an ordinary send; a far jump starts fresh", () => {
  const run = LAW.natural.movement.runSpeedMetersPerSecond;
  const s = sentAt(at(0, 0), 0);
  expect(decide(s, at(run * 0.4, 0), 400, 1)).toBe("send");
  // "Go there": 60 m away a moment later.
  expect(decide(s, at(60, 0), 400, 1)).toBe("fresh");
  // The same 60 m after standing a minute is a walk the server allows.
  expect(decide(s, at(60, 0), 60_000, 1)).toBe("send");
});

test("two refusals in a row start fresh, and no faster than the moving rate", () => {
  const s = { ...sentAt(at(0, 0), 0), refusals: 2 };
  expect(decide(s, at(0.2, 0), 100, 1)).toBe("wait");
  expect(decide(s, at(0.2, 0), MOVING_INTERVAL_MS, 1)).toBe("fresh");
});

test("a failed fresh start is retried at the moving rate, not every frame", () => {
  const s: SendState = { sent: { ...at(0, 0), at: 0 }, accepted: null, inFlight: false, refusals: 1 };
  expect(decide(s, at(0, 0), 16, 1)).toBe("wait");
  expect(decide(s, at(0, 0), MOVING_INTERVAL_MS, 1)).toBe("fresh");
});

test("headings compare the short way round", () => {
  expect(turnBetween(0.05, 2 * Math.PI - 0.05)).toBeCloseTo(0.1);
  expect(turnBetween(Math.PI, -Math.PI)).toBeCloseTo(0);
});
