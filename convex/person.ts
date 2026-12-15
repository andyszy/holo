/**
 * Where an agent's own citizen stands, for "build it here" (LAWS/civil/agents.md,
 * "Where your person stands"). Read from the one presence row the citizen's
 * browser keeps fresh (convex/presence.ts), only while it is younger than the
 * law's presence timeout (LAWS/natural/presence.md). For a visitor it reads
 * the one reading their own page left on their visitor key. Answering writes
 * nothing: the answer is made for the request and kept nowhere.
 */
import { v } from "convex/values";

import { groundHeight } from "../src/hooks/terrain";
import { internalMutation, internalQuery } from "./_generated/server";
import { checkInBounds } from "./kinds";
import { LAW } from "./law";
import { vPoint } from "./model";

/** How far in front of the person `ahead` is, in metres. */
export const AHEAD_METERS = 3;

export const AWAY_MESSAGE = "Your person does not have Holo open right now. Ask them where to build, or choose a place yourself.";
/** For a visitor key no open page is sharing a reading for: one the agent minted itself, or one whose page has closed. */
export const VISITOR_AWAY_MESSAGE =
  'No Holo page is sharing where your person stands with this key. Ask them where to build on the beach, or tell them: "Open Holo, press Build, and copy the line again: it carries a key that lets me see where you stand."';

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
export function personAnswer(
  row: Reading | null,
  now: number,
  opts: { ground?: (x: number, z: number) => number; away?: string } = {},
): PersonAnswer {
  const timeoutMs = LAW.natural.presence.presenceTimeoutSeconds * 1000;
  const away = opts.away ?? AWAY_MESSAGE;
  if (row === null) return { here: false, message: away };
  const ageMs = Math.max(0, now - row.at);
  if (ageMs >= timeoutMs) return { here: false, message: away };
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

/** The reading a visitor's page left for its own key, or null. */
export const visitorReadingFor = internalQuery({
  args: { visitorKey: v.id("visitorKeys") },
  handler: async (ctx, { visitorKey }): Promise<Reading | null> => {
    const row = await ctx.db.get("visitorKeys", visitorKey);
    return row?.reading ?? null;
  },
});

/**
 * A visitor's page says where the visitor stands, for its own key's agent
 * alone. It overwrites the key's one reading; it touches no presence row,
 * no count of who is here and no log.
 */
export const setVisitorReading = internalMutation({
  args: { visitorKey: v.id("visitorKeys"), position: vPoint, heading: v.number() },
  handler: async (ctx, { visitorKey, position, heading }) => {
    // HARDEN LATER: nothing checks a visitor's steps against the law of movement, or
    // how often the page sends; a modified page may say it stands anywhere in the
    // world as often as it likes. Only its own key's agent reads it, so a false
    // reading misleads no one else. Fix: the presence speed check (convex/presence.ts)
    // and a floor of the citizens' moving interval between writes.
    checkInBounds(position);
    const row = await ctx.db.get("visitorKeys", visitorKey);
    if (!row || row.expiresAt <= Date.now()) return null;
    await ctx.db.patch("visitorKeys", visitorKey, { reading: { position, heading, at: Date.now() } });
    return null;
  },
});

/**
 * The visitor's page left: forget where they stood.
 * HARDEN LATER: a tab killed without a pagehide (a crash, a closed laptop, a tab
 * closed by a tool in the walk) never sends this, so the last reading stays on the
 * key until the key is forgotten (its lifetime, at most an hour). The route stops
 * answering with it once it is older than the presence timeout. Fix: clear readings
 * older than the timeout from a cron, or schedule the clear on each write.
 */
export const clearVisitorReading = internalMutation({
  args: { visitorKey: v.id("visitorKeys") },
  handler: async (ctx, { visitorKey }) => {
    const row = await ctx.db.get("visitorKeys", visitorKey);
    if (row?.reading) await ctx.db.patch("visitorKeys", visitorKey, { reading: undefined });
    return null;
  },
});
