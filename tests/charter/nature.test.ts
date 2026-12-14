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

// HARDEN LATER: a modified client can tell the server it stands 100 m above the
// open sea, and every other citizen sees it hanging in the air (movement.md: "No
// one flies"). The owner has chosen to trust clients for now (2026-12-14). The fix
// is a height ceiling in presence.move built from the island's ground; the note
// there gives the slack an honest running jump needs.
test.fails("no one flies: a citizen cannot stand 100 m above the open sea, where nothing is built", async () => {
  const { andy } = await signedIn();
  const x = m.worldRadiusMeters - 50;
  expect(groundHeight(x, 0)).toBeLessThan(0); // open sea
  await expect(andy.mutation(api.presence.move, { reality: "main", position: { x, y: 100, z: 0 }, heading: 0 })).rejects.toThrow();
});

// HARDEN LATER: the speed check measures only horizontal ground, so a modified
// client can rise 100 m straight up in one step (movement.md: "You can jump 0.6
// meters off the ground"). The owner has chosen to trust clients for now
// (2026-12-14). The same height ceiling fixes this; no separate vertical speed
// rule is needed, since running up a steep slope honestly gains height fast.
test.fails("no one rises faster than a jump: one step cannot lift a citizen 100 m straight up", async () => {
  const { andy } = await signedIn();
  const ground = groundHeight(0, 0);
  await andy.mutation(api.presence.move, { reality: "main", position: { x: 0, y: ground, z: 0 }, heading: 0 });
  vi.advanceTimersByTime(1000);
  await expect(andy.mutation(api.presence.move, { reality: "main", position: { x: 0, y: ground + 100, z: 0 }, heading: 0 })).rejects.toThrow();
});
