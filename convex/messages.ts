import { v } from "convex/values";
import type { QueryCtx } from "./_generated/server";
import { query } from "./_generated/server";
import { proclaimedLaw } from "./acts";
import { currentCitizen } from "./citizens";
import { refuse } from "./errors";
import { citizenMutation } from "./functions";
import { postProblem } from "./kinds";
import { LAW, LAW_FILES } from "./law";

async function inForce(ctx: QueryCtx) {
  const speech = LAW_FILES["civil/speech.md"];
  const petition = "messages_petition" in speech ? speech.messages_petition : null;
  if (typeof petition !== "number" || !Number.isSafeInteger(petition) || petition <= 0) return false;
  return proclaimedLaw(ctx, petition, "LAWS/civil/speech.md");
}

// The account is a stale-tab guard, never the source of identity.
async function viewer(ctx: QueryCtx, account: string) {
  const me = await currentCitizen(ctx);
  return me && me._id === account && await inForce(ctx) ? me.name : null;
}

function box(ctx: QueryCtx, owner: string, peer: string) {
  return ctx.db.query("mailboxes").withIndex("by_pair", q => q.eq("owner", owner).eq("peer", peer)).unique();
}

function pair(a: string, b: string) {
  return JSON.stringify([a, b].sort());
}

export const alert = query({
  args: { account: v.string() },
  returns: v.union(v.null(), v.object({ unread: v.boolean() })),
  handler: async (ctx, { account }) => {
    const owner = await viewer(ctx, account);
    if (!owner) return null;
    const row = await ctx.db.query("mailboxes")
      .withIndex("by_owner_unread_at", q => q.eq("owner", owner).eq("unread", true)).first();
    return { unread: row !== null };
  },
});

export const inbox = query({
  args: { account: v.string() },
  handler: async (ctx, { account }) => {
    const owner = await viewer(ctx, account);
    if (!owner) return null;
    const rows = await ctx.db.query("mailboxes")
      .withIndex("by_owner_unread_at", q => q.eq("owner", owner)).order("desc").take(50);
    return rows.map(({ peer, state, unread, blocked }) => ({ peer, state, unread, blocked }));
  },
});

export const thread = query({
  args: { account: v.string(), peer: v.string() },
  handler: async (ctx, { account, peer }) => {
    const owner = await viewer(ctx, account);
    if (!owner) return null;
    const mine = await box(ctx, owner, peer);
    if (!mine) return { state: "new" as const, blocked: false, unread: false, letters: [] };
    const letters = await ctx.db.query("letters").withIndex("by_pair", q => q.eq("pair", pair(owner, peer)))
      .order("desc").take(LAW.civil.speech.postsShown);
    return {
      state: mine.state, blocked: mine.blocked, unread: mine.unread,
      letters: letters.map(m => ({ id: m._id, mine: m.sender === owner, text: m.text })),
    };
  },
});

const operation = v.union(
  v.object({ kind: v.literal("send"), text: v.string() }),
  v.object({ kind: v.literal("read"), letter: v.id("letters") }),
  v.object({ kind: v.literal("report"), letter: v.id("letters"), confirmed: v.literal(true) }),
  v.object({ kind: v.union(v.literal("accept"), v.literal("decline"), v.literal("block"), v.literal("unblock")) }),
);

function unavailable(): never {
  refuse("UNAVAILABLE", "This conversation isn't available for that action.");
}

export const change = citizenMutation({
  args: { account: v.string(), peer: v.string(), op: operation },
  returns: v.null(),
  handler: async (ctx, { account, peer, op }) => {
    const owner = ctx.citizen.name;
    if (ctx.citizen._id !== account || !await inForce(ctx)) refuse("NOT_AVAILABLE", "Private messages aren't available.");
    if (peer === owner || !await ctx.db.query("citizens").withIndex("by_name", q => q.eq("name", peer)).unique()) {
      refuse("BAD_RECIPIENT", "Choose another citizen by their exact name.");
    }
    const mine = await box(ctx, owner, peer);
    const now = Date.now();
    const cap = LAW.civil.speech.postsPerMinute;
    if (op.kind === "read") {
      if (mine?.latest === op.letter && mine.unread) await ctx.db.patch("mailboxes", mine._id, { unread: false });
      return null;
    }
    if (op.kind === "report") {
      const letter = await ctx.db.get("letters", op.letter);
      if (!letter || letter.recipient !== owner || letter.sender !== peer) unavailable();
      if (await ctx.db.query("messageReports").withIndex("by_letter", q => q.eq("letter", op.letter)).first()) return null;
      const reports = await ctx.db.query("messageReports")
        .withIndex("by_reporter", q => q.eq("reporter", owner).gt("_creationTime", now - 60_000)).take(cap);
      if (reports.length >= cap) refuse("SLOW_DOWN", "Wait a minute before reporting more messages.");
      // The private moderation queue contains only the selected item, never a transcript.
      await ctx.db.insert("messageReports", { letter: letter._id, reporter: owner, sender: peer, text: letter.text });
      return null;
    }
    if (op.kind === "block" || op.kind === "unblock") {
      const blocked = op.kind === "block";
      if (mine) {
        await ctx.db.patch("mailboxes", mine._id, { blocked, unread: false });
      } else if (blocked) {
        await ctx.db.insert("mailboxes", { owner, peer, blocked, state: "new", unread: false, at: now });
      } else unavailable();
      return null;
    }
    if (mine?.blocked) unavailable();
    if (op.kind === "decline") {
      if (mine?.state !== "incoming") unavailable();
      await ctx.db.patch("mailboxes", mine._id, { state: "closed", unread: false });
      return null;
    }
    const theirs = await box(ctx, peer, owner);
    if (theirs?.blocked) unavailable();
    if (op.kind === "accept") {
      if (mine?.state !== "incoming" || theirs?.state !== "sent") unavailable();
      await ctx.db.patch("mailboxes", mine._id, { state: "accepted", unread: false });
      await ctx.db.patch("mailboxes", theirs._id, { state: "accepted" });
      return null;
    }
    if (op.kind !== "send") unavailable();
    const first = (!mine || mine.state === "new") && (!theirs || theirs.state === "new");
    if (!first && (mine?.state !== "accepted" || theirs?.state !== "accepted")) unavailable();
    const text = op.text.replace(/\r\n/g, "\n").trim();
    postProblem(text);
    const recent = await ctx.db.query("letters")
      .withIndex("by_sender", q => q.eq("sender", owner).gt("_creationTime", now - 60_000)).take(cap);
    if (recent.length >= cap) refuse("SLOW_DOWN", `Send at most ${cap} private messages a minute.`);
    const latest = await ctx.db.insert("letters", { pair: pair(owner, peer), sender: owner, recipient: peer, text });
    const sent = { owner, peer, latest, state: first ? "sent" : "accepted", at: now, blocked: false, unread: false } as const;
    const received = { owner: peer, peer: owner, latest, state: first ? "incoming" : "accepted", at: now, blocked: false, unread: true } as const;
    if (mine) await ctx.db.patch("mailboxes", mine._id, sent);
    else await ctx.db.insert("mailboxes", sent);
    if (theirs) await ctx.db.patch("mailboxes", theirs._id, received);
    else await ctx.db.insert("mailboxes", received);
    return null;
  },
});
