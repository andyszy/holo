/**
 * Where an agent's own citizen stands, for "build it here" (LAWS/civil/agents.md,
 * "Where your person stands"). Read from the one presence row the citizen's
 * browser keeps fresh (convex/presence.ts), only while it is younger than the
 * law's presence timeout (LAWS/natural/presence.md). Nothing here writes: the
 * answer is made for the request and kept nowhere.
 */
import { v } from "convex/values";

import { groundHeight } from "../src/hooks/terrain";
import { internalQuery } from "./_generated/server";
import { LAW } from "./law";

/** How far in front of the person `ahead` is, in metres. */
export const AHEAD_METERS = 3;

export const AWAY_MESSAGE = "Your person does not have Holo open right now. Ask them where to build, or choose a place yourself.";
export const VISITOR_MESSAGE =
  "A visitor key belongs to no one in the world, so Holo cannot say where your person is. Ask them where to build on the beach.";

export type PersonAnswer =
  | {
      here: true;
      position: [number, number, number];
      heading: number;
      facing: [number, number];
      ahead: [number, number];
      swimming: boolean;
      wading: boolean;
      ageMs: number;
    }
  | { here: false; message: string };

type Reading = { position: { x: number; y: number; z: number }; heading: number; at: number };

const mm = (n: number) => Math.round(n * 1000) / 1000;
const six = (n: number) => Math.round(n * 1e6) / 1e6 + 0; // + 0 turns -0 into 0

/**
 * The answer for one reading at time `now` (ms). A person facing heading h
 * looks along (-sin h, -cos h) in (x, z), as the walker and the camera do:
 * heading 0 faces -z, and the heading grows as they turn left.
 */
export function personAnswer(row: Reading | null, now: number, opts: { ground?: (x: number, z: number) => number } = {}): PersonAnswer {
  const timeoutMs = LAW.natural.presence.presenceTimeoutSeconds * 1000;
  if (row === null) return { here: false, message: AWAY_MESSAGE };
  const ageMs = Math.max(0, now - row.at);
  if (ageMs >= timeoutMs) return { here: false, message: AWAY_MESSAGE };
  const { x, z } = row.position;
  const turn = 2 * Math.PI;
  const heading = ((row.heading % turn) + turn) % turn;
  const facing: [number, number] = [six(-Math.sin(heading)), six(-Math.cos(heading))];
  const ground = (opts.ground ?? groundHeight)(x, z);
  // The sea's surface is y = 0; water deeper than the law's swim depth is swum in.
  const depth = Math.max(0, -ground);
  const swimming = depth > LAW.natural.movement.swimDepthMeters;
  const wading = depth > 0 && !swimming;
  return {
    here: true,
    position: [mm(x), mm(swimming ? 0 : ground), mm(z)],
    heading: six(heading),
    facing,
    ahead: [mm(x + AHEAD_METERS * facing[0]), mm(z + AHEAD_METERS * facing[1])],
    swimming,
    wading,
    ageMs,
  };
}

/** The citizen's own presence row in the main world, or null. Takes no one's id but the key's own citizen's. */
export const readingFor = internalQuery({
  args: { citizen: v.id("citizens") },
  handler: async (ctx, { citizen }): Promise<Reading | null> => {
    const row = await ctx.db
      .query("presence")
      .withIndex("by_citizen", (q) => q.eq("citizen", citizen))
      .unique();
    if (!row || row.reality !== "main") return null;
    return { position: row.position, heading: row.heading, at: row.at };
  },
});
