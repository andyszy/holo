/**
 * Watch links: the link a visitor's agent hands its person, so the person can
 * open Holo standing where the agent is working.
 *
 * Each visitor key gets a watch code beside it: a separate random value, short
 * enough to read aloud, kept only as a keyed hash on the key's row and gone
 * with the key. The code grants nothing. It only lets a page find the key's
 * live site, or else the sand build it last landed, both of which anyone in
 * the world can already see. The key itself never appears in a link.
 *
 * Lookups are counted per minute for everyone together, like visitor keys
 * (convex/sand.ts), because the world stores nothing about who asked. An
 * unknown code and an expired one get the same answer.
 */
import { v } from "convex/values";

import { internalMutation } from "./_generated/server";
import { refuse } from "./errors";
import { keyedHash } from "./secrets";

/** Crockford's base 32 in lower case: no i, l, o or u, so a code read aloud is not misheard. */
export const WATCH_ALPHABET = "0123456789abcdefghjkmnpqrstvwxyz";
/** Ten characters of 32: 50 bits. */
export const WATCH_CODE_LENGTH = 10;
/** Lookups a minute for the whole world. A page looks up once, then every 20 seconds while the agent works (src/net/watch.ts). */
export const WATCH_LOOKUPS_PER_MINUTE = 600;

const PURPOSE = "watch-code";

/** Where watch links point when the deployment names no site of its own. */
const PUBLIC_ORIGIN = "https://holo.build";

/** A fresh watch code. 256 is a multiple of 32, so taking each byte modulo 32 is unbiased. */
export function newWatchCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(WATCH_CODE_LENGTH));
  return Array.from(bytes, (b) => WATCH_ALPHABET[b % WATCH_ALPHABET.length]).join("");
}

/**
 * A code as a person or a link may give it, made exact: any case, hyphens and
 * spaces dropped, and the letters people mistake for digits read as those
 * digits (i and l as 1, o as 0). Null when it cannot be a code.
 */
export function normalWatchCode(raw: string): string | null {
  if (raw.length > 40) return null;
  const code = raw
    .toLowerCase()
    .replace(/[\s-]/g, "")
    .replace(/[il]/g, "1")
    .replace(/o/g, "0");
  if (code.length !== WATCH_CODE_LENGTH) return null;
  for (const c of code) if (!WATCH_ALPHABET.includes(c)) return null;
  return code;
}

/** The code's keyed hash, as kept on the visitor key's row. Null when the deployment has no secret. */
export async function watchHash(code: string): Promise<string | null> {
  return await keyedHash(PURPOSE, code);
}

/** This deployment's site (HOLO_SITE_URL), or holo.build. */
export function siteOrigin(): string {
  try {
    const site = process.env.HOLO_SITE_URL;
    if (site) return new URL(site).origin;
  } catch {
    /* an unreadable setting falls back to the public site */
  }
  return PUBLIC_ORIGIN;
}

/** The link an agent hands its person. */
export function watchLink(code: string, origin = siteOrigin()): string {
  return `${origin}/token/${code}`;
}

export type WatchAnswer =
  | { status: "site"; site: { x: number; z: number; radius: number; title: string }; called: string | null }
  | {
      status: "built";
      object: { name: string; position: { x: number; y: number; z: number }; rotation: number[]; scale: number; mesh: { min: number[]; max: number[] } };
      called: string | null;
    }
  | { status: "waiting"; called: string | null }
  | { status: "ended" };

/** What a watch code shows: the key's live site, else its sand build, else that it has not started. */
export const find = internalMutation({
  args: { code: v.string() },
  handler: async (ctx, { code: raw }): Promise<WatchAnswer> => {
    const now = Date.now();
    const minute = Math.floor(now / 60_000);
    const count = await ctx.db.query("watchMinutes").withIndex("by_minute", (q) => q.eq("minute", minute)).unique();
    if (count && count.count >= WATCH_LOOKUPS_PER_MINUTE) refuse("SLOW_DOWN", "Too many watch links were opened this minute. Try again in a minute.");
    if (count) await ctx.db.patch("watchMinutes", count._id, { count: count.count + 1 });
    else {
      await ctx.db.insert("watchMinutes", { minute, count: 1 });
      for (const old of await ctx.db.query("watchMinutes").withIndex("by_minute", (q) => q.lt("minute", minute - 1)).take(50)) await ctx.db.delete("watchMinutes", old._id);
    }

    const ended: WatchAnswer = { status: "ended" };
    const code = normalWatchCode(raw);
    if (code === null) return ended;
    const hash = await watchHash(code);
    if (hash === null) return ended;
    const key = await ctx.db.query("visitorKeys").withIndex("by_watch", (q) => q.eq("watch", hash)).unique();
    if (!key || key.expiresAt <= now) return ended;
    const called = key.called ?? null;

    const site = await ctx.db
      .query("sites")
      .withIndex("by_visitor_key", (q) => q.eq("visitorKey", key._id))
      .filter((q) => q.gt(q.field("expiresAt"), now))
      .first();
    if (site) return { status: "site", site: { x: site.x, z: site.z, radius: site.radius, title: site.title }, called: site.called ?? called };

    if (key.built) {
      const sand = await ctx.db.get("sandBuilds", key.built);
      if (!sand) return ended;
      return {
        status: "built",
        object: { name: sand.name, position: sand.position, rotation: sand.rotation, scale: sand.scale, mesh: { min: sand.mesh.min, max: sand.mesh.max } },
        called,
      };
    }
    return { status: "waiting", called };
  },
});
