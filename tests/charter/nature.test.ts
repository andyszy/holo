/**
 * Natural law is enforced on the server, where a changed client cannot skip
 * it (LAWS/natural/movement.md, presence.md). tests/presence.test.ts covers
 * running speed and the world's edge. These cover height.
 */
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, internal } from "../../convex/_generated/api";
import { LAW } from "../../convex/law";
import { groundHeight } from "../../src/hooks/terrain";
import { sessionIdentity, world } from "../setup";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

async function signedIn() {
  const t = world();
  const { code } = await t.mutation(internal.claim.mint, {});
  const r = await t.mutation(api.claim.claim, { code });
  if (r.status !== "complete") throw new Error("claim failed");
  return { t, andy: t.withIdentity(sessionIdentity(r.tokens.accessToken)) };
}

const m = LAW.natural.movement;

// BROKEN (movement.md: "No one flies"): presence.move checks only the world's
// radius and the absolute band from -20 m to 150 m. Nothing is built out at
// sea, yet the server lets a citizen stand 100 m above the open water, where
// every other citizen sees them hanging in the air.
test.fails("no one flies: a citizen cannot stand 100 m above the open sea, where nothing is built", async () => {
  const { andy } = await signedIn();
  const x = m.worldRadiusMeters - 50;
  expect(groundHeight(x, 0)).toBeLessThan(0); // open sea
  await expect(andy.mutation(api.presence.move, { reality: "main", position: { x, y: 100, z: 0 }, heading: 0 })).rejects.toThrow();
});

// BROKEN (movement.md: "You can jump 0.6 meters off the ground"): the speed
// check measures only horizontal ground covered, so one step a second later
// may rise 100 m straight up.
test.fails("no one rises faster than a jump: one step cannot lift a citizen 100 m straight up", async () => {
  const { andy } = await signedIn();
  const ground = groundHeight(0, 0);
  await andy.mutation(api.presence.move, { reality: "main", position: { x: 0, y: ground, z: 0 }, heading: 0 });
  vi.advanceTimersByTime(1000);
  await expect(andy.mutation(api.presence.move, { reality: "main", position: { x: 0, y: ground + 100, z: 0 }, heading: 0 })).rejects.toThrow();
});
