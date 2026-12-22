/**
 * The drawer pill's day number and clock (LAWS/natural/time.md): day 1 is the
 * day of the world's first event, each midnight starts the next day, and the
 * clock reads noon when the sun is highest, rounded down to the ten minutes.
 */
import { expect, test, vi } from "vitest";

import { LAW } from "../convex/law";
import { clockLabel, dayPhase, previewTime, secondsToNextTen, worldDay } from "../src/world/clock";

const DAY = LAW.natural.time.dayLengthSeconds;
/** The world's first event: some way into a day, as it would be. */
const GENESIS = 1_000 * DAY + 0.3 * DAY;

test("lighting preview accepts midnight and exact 24-hour times only in development", ({ onTestFinished }) => {
  onTestFinished(() => { vi.unstubAllEnvs(); });
  vi.stubEnv("NODE_ENV", "development");
  const params = new URLSearchParams("start=60,14,60,0&time=night");
  expect(previewTime(params.get("time"), DAY)).toEqual({ label: "00:00", seconds: 0 });
  expect(previewTime("00:00", DAY)?.seconds).toBe(0);
  expect(previewTime("12:00", DAY)?.seconds).toBe(DAY / 2);
  expect(previewTime("23:59", DAY)?.seconds).toBeCloseTo(DAY * 1439 / 1440);
  for (const invalid of [null, "", "9:30", "24:00", "12:60", "12:00:00", "noon"]) {
    expect(previewTime(invalid, DAY)).toBeNull();
  }
  vi.stubEnv("NODE_ENV", "production");
  expect(previewTime("night", DAY)).toBeNull();
  expect(previewTime("12:00", DAY)).toBeNull();
});

test("the day of the first event is day 1, and its midnight starts day 2", () => {
  expect(worldDay(GENESIS, GENESIS, DAY).day).toBe(1);
  expect(worldDay(1_001 * DAY - 0.001, GENESIS, DAY).day).toBe(1);
  expect(worldDay(1_001 * DAY, GENESIS, DAY).day).toBe(2);
  expect(worldDay(1_062 * DAY + 0.6 * DAY, GENESIS, DAY).day).toBe(63);
});

test("midnight rolls the clock over to 12:00 am", () => {
  const before = worldDay(1_001 * DAY - 0.001, GENESIS, DAY);
  expect(clockLabel(before)).toBe("11:50 pm");
  const after = worldDay(1_001 * DAY, GENESIS, DAY);
  expect(after).toEqual({ day: 2, hour: 0, minute: 0 });
  expect(clockLabel(after)).toBe("12:00 am");
});

test("noon is when the sun is highest, and reads 12:00 pm", () => {
  const t = 1_005 * DAY + DAY / 2;
  expect(dayPhase(t, DAY)).toBeCloseTo(0.5);
  expect(clockLabel(worldDay(t, GENESIS, DAY))).toBe("12:00 pm");
  expect(clockLabel(worldDay(t - 0.001, GENESIS, DAY))).toBe("11:50 am");
});

test("minutes round down to the ten, on a twelve-hour clock", () => {
  // 15:47 by the world's clock.
  const t = 1_010 * DAY + ((15 * 60 + 47) / 1440) * DAY;
  expect(worldDay(t, GENESIS, DAY)).toMatchObject({ hour: 15, minute: 40 });
  expect(clockLabel(worldDay(t, GENESIS, DAY))).toBe("3:40 pm");
  expect(clockLabel({ hour: 9, minute: 0 })).toBe("9:00 am");
});

test("an hour of the world's day passes in 75 real seconds, so the label changes every 12.5", () => {
  expect(DAY / 24).toBe(75);
  const t = 1_010 * DAY + 3;
  expect(secondsToNextTen(t, DAY)).toBeCloseTo(DAY / 144 - 3);
  expect(secondsToNextTen(1_010 * DAY, DAY)).toBeCloseTo(12.5);
});

test("with no first event yet, or a time before it, there is no day number", () => {
  expect(worldDay(GENESIS, null, DAY)).toMatchObject({ day: null });
  expect(worldDay(GENESIS - DAY, GENESIS, DAY).day).toBeNull();
  // The clock still reads.
  expect(clockLabel(worldDay(1_000 * DAY + DAY / 2, null, DAY))).toBe("12:00 pm");
});
