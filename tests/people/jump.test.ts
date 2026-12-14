/**
 * How the client lands a jump to a new place on the server as deployed: a
 * far step is refused, but leaving first makes the next move a fresh arrival
 * (convex/presence.ts checks a step only against a fresh row). See sendRule.ts.
 */
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, internal } from "../../convex/_generated/api";
import { sessionIdentity, world } from "../setup";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

test("leave, then move, lands a far jump without a refusal", async () => {
  const t = world();
  const { code } = await t.mutation(internal.claim.mint, {});
  const r = await t.mutation(api.claim.claim, { code });
  if (r.status !== "complete") throw new Error("claim failed");
  const andy = t.withIdentity(sessionIdentity(r.tokens.accessToken));
  const move = (x: number) => andy.mutation(api.presence.move, { reality: "main", position: { x, y: 1, z: 0 }, heading: 0 });
  await move(0);
  vi.advanceTimersByTime(400);
  await expect(move(60)).rejects.toThrow(/TOO_FAST/);
  await andy.mutation(api.presence.leave, {});
  await move(60);
  const here = await t.query(api.presence.here, { reality: "main" });
  expect(here).toHaveLength(1);
  expect(here[0]!.position.x).toBe(60);
});
