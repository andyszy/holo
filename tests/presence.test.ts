/** Movement for citizens: checked on the server against LAWS/natural/presence.md and movement.md. */
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, internal } from "../convex/_generated/api";
import { LAW } from "../convex/law";
import { sessionIdentity, world } from "./setup";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

async function signedIn() {
  const t = world();
  const { code } = await t.mutation(internal.claim.mint, {});
  const r = await t.mutation(api.claim.claim, { code });
  if (r.status !== "complete") throw new Error("claim failed");
  return { t, andy: t.withIdentity(sessionIdentity(r.tokens.accessToken)) };
}

test("a citizen moves within the speed limit, and a step faster than a run is refused", async () => {
  const { t, andy } = await signedIn();
  await andy.mutation(api.presence.move, { reality: "main", position: { x: 0, y: 1, z: 0 }, heading: 0 });
  vi.advanceTimersByTime(1000);
  const speed = LAW.natural.movement.runSpeedMetersPerSecond;
  await andy.mutation(api.presence.move, { reality: "main", position: { x: speed, y: 1, z: 0 }, heading: 0 });
  vi.advanceTimersByTime(1000);
  // Faster than a run, even with the jitter allowance: refused.
  const tooFar = speed * (1 + LAW.natural.presence.speedTolerance);
  await expect(
    andy.mutation(api.presence.move, { reality: "main", position: { x: speed + tooFar, y: 1, z: 0 }, heading: 0 }),
  ).rejects.toThrow(/TOO_FAST/);
  const here = await t.query(api.presence.here, { reality: "main" });
  expect(here).toHaveLength(1);
  expect(here[0]).toMatchObject({ name: "andy", position: { x: speed } });
});

test("the world's edge holds for citizens", async () => {
  const { andy } = await signedIn();
  const r = LAW.natural.movement.worldRadiusMeters;
  await expect(andy.mutation(api.presence.move, { reality: "main", position: { x: r + 1, y: 0, z: 0 }, heading: 0 })).rejects.toThrow(
    /OUT_OF_BOUNDS/,
  );
  await expect(
    andy.mutation(api.presence.move, { reality: "main", position: { x: 0, y: LAW.natural.movement.highestReachMeters + 1, z: 0 }, heading: 0 }),
  ).rejects.toThrow(/OUT_OF_BOUNDS/);
});

test("presence never enters the permanent log", async () => {
  const { t, andy } = await signedIn();
  const before = (await t.run((ctx) => ctx.db.query("events").collect())).length;
  await andy.mutation(api.presence.move, { reality: "main", position: { x: 0, y: 1, z: 0 }, heading: 0 });
  await andy.mutation(api.presence.leave, {});
  expect((await t.run((ctx) => ctx.db.query("events").collect())).length).toBe(before);
  expect(await t.query(api.presence.here, { reality: "main" })).toEqual([]);
});
