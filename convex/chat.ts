/**
 * Channels (LAWS/civil/speech.md). Citizens post; anyone, visitors included,
 * reads. Every post is a public `chat.posted` event, so it is permanent; the
 * `chatPosts` table is its view, for reading a channel quickly.
 */
import { v } from "convex/values";

import { query } from "./_generated/server";
import { citizenMutation } from "./functions";
import { LAW } from "./law";
import { appendEvent } from "./log";

const vChannel = v.literal("general");

/** A channel's newest posts, oldest first. A post that was taken down shows no text, only the reason. */
export const list = query({
  args: { channel: vChannel },
  returns: v.array(
    v.object({
      id: v.id("events"),
      at: v.number(),
      by: v.string(),
      text: v.string(),
      takenDown: v.union(v.null(), v.string()),
    }),
  ),
  handler: async (ctx, { channel }) => {
    const newest = await ctx.db
      .query("chatPosts")
      .withIndex("by_reality_channel_at", (q) => q.eq("reality", "main").eq("channel", channel))
      .order("desc")
      .take(LAW.civil.speech.postsShown);
    return newest.reverse().map((p) => ({
      id: p.event,
      at: p.at,
      by: p.by,
      text: p.takenDown === undefined ? p.text : "",
      takenDown: p.takenDown ?? null,
    }));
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
