/**
 * Charter: speech (LAWS/civil/speech.md). Only citizens post; anyone reads.
 * Every post is one public, permanent `chat.posted` event under the law of
 * speech; empty, overlong and control-character posts are refused; a citizen
 * posts at most so many times a minute; a channel shows its newest posts, oldest first.
 */
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, internal } from "../../convex/_generated/api";
import { LAW } from "../../convex/law";
import { sessionIdentity, world, type World } from "../setup";

const SPEECH = LAW.civil.speech;

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

async function signedInAndy(t: World) {
  const { code } = await t.mutation(internal.claim.mint, {});
  const result = await t.mutation(api.claim.claim, { code });
  if (result.status !== "complete") throw new Error("claim failed");
  const id = (await t.run((ctx) => ctx.db.query("citizens").first()))!._id;
  return { id, as: t.withIdentity(sessionIdentity(result.tokens.accessToken)) };
}

const chatEvents = (t: World) => t.run(async (ctx) => (await ctx.db.query("events").collect()).filter((e) => e.kind === "chat.posted"));

test("the law of speech is read from LAWS/civil/speech.md", () => {
  expect(SPEECH.channels).toContain("general");
  expect(SPEECH.maxPostCharacters).toBeGreaterThan(0);
  expect(SPEECH.postsPerMinute).toBeGreaterThan(0);
  expect(SPEECH.postsShown).toBeGreaterThan(0);
});

test("a visitor cannot post, and can read", async () => {
  const t = world();
  const andy = await signedInAndy(t);
  await andy.as.mutation(api.chat.post, { channel: "general", text: "aloha" });
  await expect(t.mutation(api.chat.post, { channel: "general", text: "hi" })).rejects.toThrow(/NOT_A_CITIZEN/);
  const posts = await t.query(api.chat.list, { channel: "general" });
  expect(posts.map((p) => p.text)).toEqual(["aloha"]);
  expect(await chatEvents(t)).toHaveLength(1);
});

test("a citizen's post shows with their name and is one public chat.posted event under the law of speech", async () => {
  const t = world();
  const andy = await signedInAndy(t);
  expect(await andy.as.mutation(api.chat.post, { channel: "general", text: "  first light on the island \n" })).toBeNull();
  const posts = await t.query(api.chat.list, { channel: "general" });
  expect(posts).toHaveLength(1);
  expect(posts[0]).toMatchObject({ by: "andy", text: "first light on the island", takenDown: null });
  const events = await chatEvents(t);
  expect(events).toHaveLength(1);
  expect(events[0]).toMatchObject({
    _id: posts[0]!.id,
    at: posts[0]!.at,
    visibility: "public",
    law: "LAWS/civil/speech.md",
    author: { kind: "citizen", id: andy.id },
    payload: { channel: "general", text: "first light on the island" },
  });
  // The public log shows it too.
  const page = await t.query(api.log.page, { reality: "main", paginationOpts: { numItems: 10, cursor: null } });
  expect(page.page.map((e) => e.kind)).toContain("chat.posted");
});

test("empty, too-long and control-character posts are refused, and nothing is written", async () => {
  const t = world();
  const andy = await signedInAndy(t);
  const post = (text: string) => andy.as.mutation(api.chat.post, { channel: "general", text });
  await expect(post("")).rejects.toThrow(/EMPTY_POST/);
  await expect(post("   \n\t ")).rejects.toThrow(/EMPTY_POST/);
  await expect(post("x".repeat(SPEECH.maxPostCharacters + 1))).rejects.toThrow(/POST_TOO_LONG/);
  await expect(post("ring the \u0007 bell")).rejects.toThrow(/BAD_CHARACTERS/);
  await expect(post("tab\tinside")).rejects.toThrow(/BAD_CHARACTERS/);
  await expect(post("escape \u001b[31m red")).rejects.toThrow(/BAD_CHARACTERS/);
  expect(await chatEvents(t)).toHaveLength(0);
  // At the limit exactly, line breaks included, is fine; an emoji counts as one character.
  await post("🌺".repeat(SPEECH.maxPostCharacters));
  await post("two\nlines");
  await post("windows\r\nline");
  expect((await t.query(api.chat.list, { channel: "general" })).map((p) => p.text).slice(1)).toEqual(["two\nlines", "windows\nline"]);
});

test("the message a person reads names the limit", async () => {
  const t = world();
  const andy = await signedInAndy(t);
  await expect(andy.as.mutation(api.chat.post, { channel: "general", text: "x".repeat(SPEECH.maxPostCharacters + 1) })).rejects.toThrow(
    `A post can be at most ${SPEECH.maxPostCharacters} characters.`,
  );
});

test("a channel the law does not name is refused, even through the internal append", async () => {
  const t = world();
  const andy = await signedInAndy(t);
  await expect(
    t.mutation(internal.log.append, {
      reality: "main",
      author: { kind: "citizen", id: andy.id },
      kind: "chat.posted",
      payload: { channel: "secret", text: "hi" },
      visibility: "public",
    }),
  ).rejects.toThrow(/NO_SUCH_CHANNEL/);
  await expect(
    t.mutation(internal.log.append, {
      reality: "main",
      author: { kind: "system", name: "steward" },
      kind: "chat.posted",
      payload: { channel: "general", text: "hi" },
      visibility: "public",
    }),
  ).rejects.toThrow(/NOT_PERMITTED/);
  await expect(
    t.mutation(internal.log.append, {
      reality: "main",
      author: { kind: "citizen", id: andy.id },
      kind: "chat.posted",
      payload: { channel: "general", text: "hi" },
      visibility: "private",
    }),
  ).rejects.toThrow(/BAD_VISIBILITY/);
});

test("the per-minute limit refuses the next post, and lifts after a minute", async () => {
  const t = world();
  const andy = await signedInAndy(t);
  const post = (text: string) => andy.as.mutation(api.chat.post, { channel: "general", text });
  for (let i = 0; i < SPEECH.postsPerMinute; i++) await post(`post ${i}`);
  await expect(post("one too many")).rejects.toThrow(/SLOW_DOWN/);
  vi.advanceTimersByTime(61_000);
  await post("later");
  expect(await chatEvents(t)).toHaveLength(SPEECH.postsPerMinute + 1);
});

test("posts come back oldest first, capped at the newest posts_shown", async () => {
  const t = world();
  const andy = await signedInAndy(t);
  const total = SPEECH.postsShown + 3;
  for (let i = 0; i < total; i++) {
    await t.mutation(internal.log.append, {
      reality: "main",
      author: { kind: "citizen", id: andy.id },
      kind: "chat.posted",
      payload: { channel: "general", text: `post ${i}` },
      visibility: "public",
    });
    // Spread out so the per-minute limit never bites.
    vi.advanceTimersByTime(Math.ceil(60_000 / SPEECH.postsPerMinute) + 1);
  }
  const posts = await t.query(api.chat.list, { channel: "general" });
  expect(posts).toHaveLength(SPEECH.postsShown);
  expect(posts[0]!.text).toBe("post 3");
  expect(posts.at(-1)!.text).toBe(`post ${total - 1}`);
  for (let i = 1; i < posts.length; i++) expect(posts[i]!.at).toBeGreaterThan(posts[i - 1]!.at);
});

test("a takedown leaves the post in its place with the reason and no text, and its event untouched", async () => {
  const t = world();
  const andy = await signedInAndy(t);
  await andy.as.mutation(api.chat.post, { channel: "general", text: "something to remove" });
  await andy.as.mutation(api.chat.post, { channel: "general", text: "something to keep" });
  const [first] = await chatEvents(t);
  await t.mutation(internal.log.append, {
    reality: "main",
    author: { kind: "system", name: "steward" },
    kind: "takedown",
    payload: { target: first!._id, reason: "Spam." },
    visibility: "public",
  });
  expect(await t.query(api.chat.list, { channel: "general" })).toMatchObject([
    { by: "andy", text: "", takenDown: "Spam." },
    { by: "andy", text: "something to keep", takenDown: null },
  ]);
  expect((await chatEvents(t))[0]).toEqual(first);
});
