/**
 * The waitlist (LAWS/civil/citizenship.md): an email address a visitor chooses
 * to leave, and when. Only the sovereign sees it, through the CLI
 * (`npx convex run waitlist:all`), and an address is deleted on request
 * (`waitlist:remove`). Every function here is internal: a visitor reaches
 * `join` only through POST /api/v1/waitlist, and nothing public returns an address.
 */
import { v } from "convex/values";

import { internalMutation, internalQuery } from "./_generated/server";
import { refuse } from "./errors";
import { LAW } from "./law";

/** The route is open to the internet, so the list grows by at most this many addresses a minute, from everyone together. */
const JOINS_PER_MINUTE = 20;

/** The address as it is kept: trimmed and lowercase, or null if it does not look like an email address. */
export function cleanEmail(raw: string): string | null {
  const email = raw.trim().toLowerCase();
  if (email.length === 0 || email.length > 254 || /\s/.test(email)) return null;
  const parts = email.split("@");
  if (parts.length !== 2) return null;
  const [local, domain] = parts as [string, string];
  if (local.length === 0 || !/^[^.]+(\.[^.]+)+$/.test(domain)) return null;
  return email;
}

/** Leave an address on the waitlist. Leaving it twice keeps one row. */
export const join = internalMutation({
  args: { email: v.string() },
  returns: v.null(),
  handler: async (ctx, { email: raw }) => {
    const email = cleanEmail(raw);
    if (email === null) refuse("BAD_EMAIL", "That doesn't look like an email address. Check it and try again.");
    const already = await ctx.db.query("waitlist").withIndex("by_email", (q) => q.eq("email", email)).first();
    if (already) return null;
    const now = Date.now();
    const lately = await ctx.db.query("waitlist").withIndex("by_at", (q) => q.gt("at", now - 60_000)).take(JOINS_PER_MINUTE);
    if (lately.length >= JOINS_PER_MINUTE) refuse("SLOW_DOWN", "A lot of people are joining the waitlist right now. Try again in a minute.");
    const max = LAW.civil.citizenship.waitlistMax;
    // Bounded by the law's own cap, so this read never grows past it.
    if ((await ctx.db.query("waitlist").take(max)).length >= max) refuse("FULL", "The waitlist is full for now. Try again later.");
    await ctx.db.insert("waitlist", { email, at: now });
    return null;
  },
});

/** Every address on the waitlist, newest first. For the sovereign, through the CLI. */
export const all = internalQuery({
  args: {},
  returns: v.array(v.object({ email: v.string(), at: v.number() })),
  handler: async (ctx) => {
    const rows = await ctx.db.query("waitlist").withIndex("by_at").order("desc").take(LAW.civil.citizenship.waitlistMax);
    return rows.map((r) => ({ email: r.email, at: r.at }));
  },
});

/** Delete an address, as the law promises when its owner asks. Returns whether it was there. */
export const remove = internalMutation({
  args: { email: v.string() },
  returns: v.boolean(),
  handler: async (ctx, { email: raw }) => {
    const email = raw.trim().toLowerCase();
    const rows = await ctx.db.query("waitlist").withIndex("by_email", (q) => q.eq("email", email)).take(10);
    for (const row of rows) await ctx.db.delete("waitlist", row._id);
    return rows.length > 0;
  },
});
