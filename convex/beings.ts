/**
 * What the world shows of agents at work and of the steward, as lights
 * (LAWS/civil/agents.md "Seen at work", LAWS/civil/steward.md "In the sky").
 *
 * Agents: one small row per key in `agentActs`, written by the building API
 * (convex/http.ts) when a key asks where its person stands, claims a site,
 * checks or commits. A row holds only what is public already: whose agent it
 * is (a citizen's name, or nothing for a visitor), what the agent asked to
 * be called with that act, what it did, the site it holds and where a
 * committed build stands. It never holds where a person
 * stands; the page puts a twinkle beside a person only when that person is
 * drawn there from presence, which every page has. Rows are swept after a few
 * minutes, and pages fade a twinkle by its age.
 *
 * The steward: whether it is in office, whether it is ruling now (and on
 * which petition), whether a bill waits for its review, when a ruling last
 * landed and the month's spending, all read from public things (the office,
 * the desk that holds a petition, the docket and the public books). It reads nothing about
 * conversations: their running cost is left out until the books post it the
 * next day, so the moon can never go dark at the moment a citizen talks.
 */
import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, type MutationCtx, query, type QueryCtx } from "./_generated/server";
import { currentCitizen } from "./citizens";
import { LAW } from "./law";
import { stewardInOffice } from "./office";
import { monthOf } from "./stewardBooks";

const vAct = v.union(v.literal("person"), v.literal("site"), v.literal("check"), v.literal("commit"));
type Act = "person" | "site" | "check" | "commit";

/** A key that only asks where its person stands is noted at most this often. */
const PERSON_EVERY_MS = 10_000;
/** Rows older than this are swept. */
const KEEP_MS = 10 * 60_000;
/** At most this many twinkles are sent to a page. */
const SHOWN = 40;

export interface Acted {
  holder: string;
  citizen?: Id<"citizens">;
  key?: Id<"agentKeys">;
  visitorKey?: Id<"visitorKeys">;
  act: Act;
  place?: { x: number; y: number; z: number };
  /** What the agent asked to be called, already checked (src/hooks/agent.ts agentName). */
  called?: string;
}

/** Note what a key just did, for its twinkle. */
export async function noteAct(ctx: MutationCtx, a: Acted): Promise<void> {
  const now = Date.now();
  const quietMs = LAW.civil.agents.seenAtWorkSeconds * 1000;
  const row = await ctx.db
    .query("agentActs")
    .withIndex("by_holder", (q) => q.eq("holder", a.holder))
    .first();
  if (a.act === "person") {
    // A visitor's agent is never shown beside its person: no one sees the visitor.
    if (!a.citizen) return;
    // While the key is busy at its site, asking where its person stands does not call it back.
    if (row && row.act !== "person" && now - row.at < quietMs) return;
    if (row && row.act === "person" && now - row.at < PERSON_EVERY_MS) return;
  }
  const live = a.key
    ? await ctx.db.query("sites").withIndex("by_key", (q) => q.eq("key", a.key)).first()
    : a.visitorKey
      ? await ctx.db.query("sites").withIndex("by_visitor_key", (q) => q.eq("visitorKey", a.visitorKey)).first()
      : null;
  // A commit ends the site, so it keeps the one the key held while it worked.
  const site = live ? { x: live.x, z: live.z, radius: live.radius } : a.act === "commit" || a.act === "check" ? row?.site : undefined;
  const name = a.citizen ? (await ctx.db.get("citizens", a.citizen))?.name : undefined;
  const fields = {
    holder: a.holder,
    act: a.act,
    at: now,
    ...(a.citizen ? { citizen: a.citizen } : {}),
    ...(name ? { name } : {}),
    ...(a.called ? { called: a.called } : {}),
    ...(site && a.act !== "person" ? { site } : {}),
    ...(a.act === "commit" && a.place ? { place: a.place } : {}),
  };
  if (row) await ctx.db.replace("agentActs", row._id, fields);
  else await ctx.db.insert("agentActs", fields);
  // A visitor key keeps its agent's name while it lasts, for its watch link (convex/watch.ts).
  if (a.visitorKey && a.called) {
    const key = await ctx.db.get("visitorKeys", a.visitorKey);
    if (key && !key.joinedBy && key.called !== a.called) await ctx.db.patch("visitorKeys", a.visitorKey, { called: a.called });
  }
}

export const note = internalMutation({
  args: {
    holder: v.string(),
    citizen: v.optional(v.id("citizens")),
    key: v.optional(v.id("agentKeys")),
    visitorKey: v.optional(v.id("visitorKeys")),
    act: vAct,
    place: v.optional(v.object({ x: v.number(), y: v.number(), z: v.number() })),
    called: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await noteAct(ctx, args);
    return null;
  },
});

/** Drop rows no page shows any more (convex/crons.ts). */
export const sweep = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const old = await ctx.db
      .query("agentActs")
      .withIndex("by_at", (q) => q.lt("at", Date.now() - KEEP_MS))
      .take(500);
    for (const row of old) await ctx.db.delete("agentActs", row._id);
    return null;
  },
});

/**
 * Agents seen at work, newest first. Anyone may read it. Each row is one key's
 * last act; `id` stands for the key on this list and nowhere else. Pages fade
 * a row by its age (LAWS/civil/agents.md#seen_at_work_seconds).
 */
export const atWork = query({
  args: {},
  returns: v.array(
    v.object({
      id: v.id("agentActs"),
      citizen: v.union(v.id("citizens"), v.null()),
      name: v.union(v.string(), v.null()),
      called: v.union(v.string(), v.null()),
      act: vAct,
      site: v.union(v.object({ x: v.number(), z: v.number(), radius: v.number() }), v.null()),
      place: v.union(v.object({ x: v.number(), y: v.number(), z: v.number() }), v.null()),
      at: v.number(),
    }),
  ),
  handler: async (ctx) => {
    const rows = await ctx.db.query("agentActs").withIndex("by_at").order("desc").take(SHOWN);
    return rows.map((r) => ({
      id: r._id,
      citizen: r.citizen ?? null,
      name: r.name ?? null,
      called: r.called ?? null,
      act: r.act,
      site: r.site ?? null,
      place: r.place ?? null,
      at: r.at,
    }));
  },
});

/**
 * The signed-in citizen's own live keys, for their own rows in the panel: each
 * key's name, the `atWork` row it made (or null while it is quiet) and whether
 * it has a plan held for a short balance. Empty for a visitor. Nobody else's
 * keys are ever read here, so another person's quiet key reaches no page.
 */
export const mine = query({
  args: {},
  returns: v.array(v.object({ name: v.string(), atWork: v.union(v.id("agentActs"), v.null()), waiting: v.boolean() })),
  handler: async (ctx) => {
    const me = await currentCitizen(ctx);
    if (!me) return [];
    const keys = await ctx.db.query("agentKeys")
      .withIndex("by_citizen_revoked", (q) => q.eq("citizen", me._id).eq("revokedAt", undefined))
      .take(LAW.natural.building.maxAgentKeysPerCitizen);
    const now = Date.now();
    const held = await ctx.db.query("waitingChecks").withIndex("by_citizen", (q) => q.eq("citizen", me._id)).order("desc").take(50);
    return await Promise.all(
      keys.map(async (k) => {
        const row = await ctx.db.query("agentActs").withIndex("by_holder", (q) => q.eq("holder", k._id)).first();
        return {
          name: k.name,
          atWork: row && row.citizen === me._id ? row._id : null,
          waiting: held.some((w) => w.key === k._id && w.state === "waiting" && w.expiresAt > now),
        };
      }),
    );
  },
});

/** A petition's first line, as the docket shows it; nothing for one taken down. */
function titleOf(p: Doc<"petitions"> | null): string {
  if (!p || p.takenDown !== undefined) return "";
  return (p.text.split("\n").find((l) => l.trim().length > 0) ?? "").trim().slice(0, 140);
}

async function petitionNumbered(ctx: QueryCtx, number: number): Promise<Doc<"petitions"> | null> {
  return await ctx.db
    .query("petitions")
    .withIndex("by_reality_number", (q) => q.eq("reality", "main").eq("number", number))
    .first();
}

/**
 * The bill the steward is reviewing, from the docket alone: the newest open
 * bill sent to review (`under_test`) whose newest head commit has no review
 * yet. The review program runs once the bill's checks pass, so this also
 * covers the minutes its tests run before the steward reads it.
 */
async function billUnderReview(ctx: QueryCtx): Promise<Doc<"bills"> | null> {
  const bills = await ctx.db
    .query("bills")
    .withIndex("by_reality_pr", (q) => q.eq("reality", "main"))
    .order("desc")
    .take(20);
  for (const b of bills) {
    if (b.state !== "under_test") continue;
    let reviewed = false;
    for (const r of b.reviews) {
      const e = await ctx.db.get("events", r.event);
      if ((e?.payload as { headSha?: string } | undefined)?.headSha === b.headSha) reviewed = true;
    }
    if (!reviewed) return b;
  }
  return null;
}

const vDesk = v.union(v.object({ petition: v.number(), title: v.string() }), v.null());

/**
 * The steward's moon, from public things only (LAWS/civil/steward.md, "In the
 * sky"). `inOffice` is false when the steward is not in office or the month's
 * budget is spent on the public books. `ruling` is true while the desk holds a
 * petition, named in `desk` with its first line as the docket shows it.
 * `reviewing` names the bill's petition while a bill sent to review waits for
 * the steward's review of its newest commit (`billUnderReview`). `lastRuling`
 * is when the newest ruling landed on the docket. `spentCents` is the month's
 * steward lines on the public books, against `budgetCents`, the law's budget.
 */
export const sky = query({
  args: {},
  returns: v.object({
    inOffice: v.boolean(),
    budgetSpent: v.boolean(),
    ruling: v.boolean(),
    lastRuling: v.union(v.number(), v.null()),
    desk: vDesk,
    reviewing: v.union(v.object({ petition: v.number(), title: v.string(), pr: v.number() }), v.null()),
    spentCents: v.number(),
    budgetCents: v.number(),
  }),
  handler: async (ctx) => {
    const office = await stewardInOffice();
    // The month's steward lines on the public books. Private answers reach the books the next day,
    // so this can trail the true total by a day and never moves when a citizen talks.
    const month = monthOf(Date.now());
    let cents = 0;
    for await (const e of ctx.db.query("events").withIndex("by_kind", (q) => q.eq("reality", "main").eq("kind", "treasury.spent")).order("desc")) {
      if (monthOf(e.at) !== month) break;
      const p = e.payload as { kind?: string; amountCents?: number };
      if (e.author.kind === "system" && e.author.name === "steward" && p.kind === "tokens") cents += p.amountCents ?? 0;
    }
    const budgetCents = LAW.civil.steward.stewardBudgetUsdPerMonth * 100;
    const budgetSpent = cents >= budgetCents;
    const claim = await ctx.db.query("stewardClaim").first();
    const ruling = office && claim !== null && claim.expiresAt > Date.now();
    const desk = ruling && claim ? { petition: claim.number, title: titleOf(await petitionNumbered(ctx, claim.number)) } : null;
    const bill = office && !budgetSpent ? await billUnderReview(ctx) : null;
    const reviewing = bill ? { petition: bill.petition, title: titleOf(await petitionNumbered(ctx, bill.petition)), pr: bill.pr } : null;
    const ruled = await ctx.db
      .query("events")
      .withIndex("by_kind", (q) => q.eq("reality", "main").eq("kind", "petition.ruled"))
      .order("desc")
      .first();
    return { inOffice: office && !budgetSpent, budgetSpent, ruling, lastRuling: ruled?.at ?? null, desk, reviewing, spentCents: cents, budgetCents };
  },
});
