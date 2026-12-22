/**
 * Channels (LAWS/civil/speech.md). Citizens post; anyone, visitors included,
 * reads. Every post is a public `chat.posted` event, so it is permanent; the
 * `chatPosts` table is its view, for reading a channel quickly.
 */
import { v } from "convex/values";

import { query } from "./_generated/server";
import { currentCitizen } from "./citizens";
import { citizenMutation } from "./functions";
import { mentionsInForce } from "./kinds";
import { LAW } from "./law";
import { appendEvent } from "./log";
import { noticeFor } from "./takedowns";

const vChannel = v.literal("general");

/** A channel's newest posts, oldest first. A post that was taken down shows no text, only the reason. */
export const list = query({
  args: { channel: vChannel, focus: v.optional(v.id("events")) },
  returns: v.array(
    v.object({
      id: v.id("events"),
      at: v.number(),
      by: v.string(),
      text: v.string(),
      takenDown: v.union(v.null(), v.string()),
      /** When a post is down: when, and by whom ("sovereign" or "steward"). */
      downAt: v.union(v.null(), v.number()),
      downBy: v.union(v.null(), v.string()),
    }),
  ),
  handler: async (ctx, { channel, focus }) => {
    const newest = await ctx.db
      .query("chatPosts")
      .withIndex("by_reality_channel_at", (q) => q.eq("reality", "main").eq("channel", channel))
      .order("desc")
      .take(LAW.civil.speech.postsShown);
    if (focus && !newest.some((p) => p.event === focus) && await mentionsInForce(ctx)) {
      const post = await ctx.db.query("chatPosts").withIndex("by_event", (q) => q.eq("event", focus)).unique();
      if (post?.reality === "main" && post.channel === channel) newest.push(post);
    }
    return await Promise.all(
      newest.reverse().map(async (p) => {
        const notice = p.takenDown === undefined ? null : await noticeFor(ctx, p.event);
        return {
          id: p.event,
          at: p.at,
          by: p.by,
          text: p.takenDown === undefined ? p.text : "",
          takenDown: p.takenDown ?? null,
          downAt: notice?.at ?? null,
          downBy: notice?.by ?? null,
        };
      }),
    );
  },
});

/** Opening one unread post makes room for the next, even after a long absence. */
export const mentions = query({
  args: {},
  handler: async (ctx) => {
    const me = await currentCitizen(ctx);
    if (!me || !await mentionsInForce(ctx)) return null;
    const rows = await ctx.db.query("chatMentions").withIndex("by_inbox", (q) =>
      q.eq("recipient", me._id).eq("read", false).eq("hidden", false)).take(11);
    const posts = await Promise.all(rows.slice(0, 10).map((m) => ctx.db.get("chatPosts", m.post)));
    return {
      owner: me._id,
      more: rows.length > 10,
      items: posts.flatMap((p) => p && p.takenDown === undefined && p.reality === "main" && p.channel === "general"
        ? [{ id: p.event, by: p.by, at: p.at, text: p.text }] : []),
    };
  },
});

export const readMention = citizenMutation({
  args: { event: v.id("events") },
  returns: v.null(),
  handler: async (ctx, { event }) => {
    if (!await mentionsInForce(ctx)) return null;
    const post = await ctx.db.query("chatPosts").withIndex("by_event", (q) => q.eq("event", event)).unique();
    if (post) {
      const row = await ctx.db.query("chatMentions").withIndex("by_post_recipient", (q) =>
        q.eq("post", post._id).eq("recipient", ctx.citizen._id)).unique();
      if (row && !row.read && !row.hidden) await ctx.db.patch("chatMentions", row._id, { read: true });
    }
    return null;
  },
});

/** Post in a channel as the signed-in citizen. The law of speech checks it as the event is written. */
export const post = citizenMutation({
  args: { channel: vChannel, text: v.string() },
  returns: v.null(),
  handler: async (ctx, { channel, text }) => {
    // Line endings pasted from Windows become plain newlines rather than a refusal.
    const clean = text.replace(/\r\n/g, "\n").trim();
    await appendEvent(ctx, {
      reality: "main",
      author: { kind: "citizen", id: ctx.citizen._id },
      kind: "chat.posted",
      payload: { channel, text: clean },
      visibility: "public",
      law: "LAWS/civil/speech.md",
    });
    return null;
  },
});
