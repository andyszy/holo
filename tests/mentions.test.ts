import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, internal } from "../convex/_generated/api";
import { LAW, LAW_FILES } from "../convex/law";
import { speechAct } from "./bills-fixture";
import { sessionIdentity, world } from "./setup";

const speech = LAW_FILES["civil/speech.md"];
const original = { ...speech };

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_mentions_not_a_real_key");
});

afterEach(() => {
  Reflect.deleteProperty(speech, "mentions_petition");
  Object.assign(speech, original);
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

async function channel(number: 17 | 18 = 17, lawFiles?: string[]) {
  const t = world();
  const claim = await t.mutation(internal.claim.mint, {});
  const result = await t.mutation(api.claim.claim, { code: claim.code });
  if (result.status !== "complete") throw new Error("claim failed");
  const andy = t.withIdentity(sessionIdentity(result.tokens.accessToken));
  async function join(name: string) {
    const { code } = await andy.mutation(api.invites.make, {});
    const citizen = await t.mutation(api.claim.redeemInvite, { code, name });
    if (citizen.status !== "complete") throw new Error("invite failed");
    return t.withIdentity(sessionIdentity(citizen.tokens.accessToken));
  }
  const bea = await join("bea");
  const post = (text: string) => andy.mutation(api.chat.post, { channel: "general", text });
  await post("before proclamation @bea");
  expect(await bea.query(api.chat.mentions, {})).toBeNull();
  expect(await t.run(ctx => ctx.db.query("chatMentions").first())).toBeNull();
  await speechAct(t, number, lawFiles);
  return { t, andy, bea, join, post };
}

test("the DM act, a swapped pin or another law cannot authorize mentions", async () => {
  const { t, bea, post } = await channel(18);
  for (const mentions_petition of [17, 18]) {
    Object.assign(speech, { mentions_petition });
    await post("@bea");
    expect(await bea.query(api.chat.mentions, {})).toBeNull();
    expect(await t.run(ctx => ctx.db.query("chatMentions").first())).toBeNull();
  }
  Object.assign(speech, { mentions_petition: 17 });
  const other = await channel(17, ["LAWS/civil/repairs.md"]);
  await other.post("@bea");
  expect(await other.bea.query(api.chat.mentions, {})).toBeNull();
  expect(await other.t.run(ctx => ctx.db.query("chatMentions").first())).toBeNull();
});

test("only distinct existing names at posting time; no self, partial, embedded or retroactive matches", async () => {
  const { t, andy, bea, join, post } = await channel();
  await post("@later @andy @bea2 @bea- @bea_name @Bea abc@bea @@bea @bea.com /@bea @beaé @bea\u0301");
  const later = await join("later");
  const cal = await join("cal-2");
  expect((await later.query(api.chat.mentions, {}))?.items).toEqual([]);
  expect((await andy.query(api.chat.mentions, {}))?.items).toEqual([]);
  expect((await bea.query(api.chat.mentions, {}))?.items).toEqual([]);
  await post("Hi (@bea),\n@cal-2! @bea.");
  const inbox = await bea.query(api.chat.mentions, {});
  expect(inbox?.items).toHaveLength(1);
  expect((await cal.query(api.chat.mentions, {}))?.items).toEqual(inbox?.items);
  expect(await t.query(api.chat.mentions, {})).toBeNull();
  const event = inbox!.items[0]!.id;
  await expect(t.mutation(api.chat.readMention, { event })).rejects.toThrow(/NOT_A_CITIZEN/);
  await cal.mutation(api.chat.readMention, { event });
  expect((await cal.query(api.chat.mentions, {}))?.items).toEqual([]);
  expect(await bea.query(api.chat.mentions, {})).toEqual(inbox);
});

test("a mention outlives the channel window; takedown hides it and restoration preserves read state", async () => {
  const { t, andy, bea, post } = await channel();
  await post("original @bea");
  const { postsShown, postsPerMinute } = LAW.civil.speech;
  for (let i = 0; i < postsShown; i++) {
    if (i % postsPerMinute === 0) vi.advanceTimersByTime(61_000);
    await post(`later ${i}`);
  }
  // convex/chat.ts:list resolves the original event outside the ordinary 200-post window.
  const notice = (await bea.query(api.chat.mentions, {}))!.items[0]!;
  const event = notice.id;
  const focused = () => t.query(api.chat.list, { channel: "general", focus: event });
  expect((await t.query(api.chat.list, { channel: "general" })).some((p) => p.id === event)).toBe(false);
  expect((await focused()).filter(p => p.id === event)).toMatchObject([{ id: event, text: "original @bea" }]);
  expect((await bea.query(api.chat.mentions, {}))?.items).toEqual([notice]);
  Reflect.deleteProperty(speech, "mentions_petition");
  expect(await bea.query(api.chat.mentions, {})).toBeNull();
  expect((await focused()).some(p => p.id === event)).toBe(false);
  await bea.mutation(api.chat.readMention, { event });
  Object.assign(speech, { mentions_petition: 17 });
  expect((await bea.query(api.chat.mentions, {}))?.items).toHaveLength(1);
  for (const read of [false, true]) {
    if (read) await bea.mutation(api.chat.readMention, { event });
    await andy.mutation(api.takedowns.takeDown, { target: event, reason: "Spam." });
    // convex/kinds.ts:setPostTakedown hides the inbox row and redacts the focused post.
    expect(await bea.query(api.chat.mentions, {})).toMatchObject({ items: [], more: false });
    expect((await focused()).find(p => p.id === event)).toMatchObject({ text: "", takenDown: "Spam.", downBy: "sovereign" });
    await andy.mutation(api.takedowns.putBack, { target: event, reason: "Restored." });
    expect((await bea.query(api.chat.mentions, {}))?.items).toHaveLength(read ? 0 : 1);
  }
});

test("rate-limited posts leave no mentions and opening an item reveals the next unread post", async () => {
  const { bea, post } = await channel();
  const limit = speech.unread_mentions_shown;
  const texts = Array.from({ length: limit + 1 }, (_, i) => `@bea ${i + 1}`);
  for (const [index, text] of texts.entries()) {
    const i = index + 1;
    if (i % LAW.civil.speech.postsPerMinute === 0) {
      await expect(post("@bea refused")).rejects.toThrow(/SLOW_DOWN/);
      vi.advanceTimersByTime(61_000);
    }
    await post(text);
  }
  const inbox = await bea.query(api.chat.mentions, {});
  expect(inbox?.items.map(p => p.text)).toEqual(texts.slice(0, limit));
  expect(inbox?.more).toBe(true);
  await bea.mutation(api.chat.readMention, { event: inbox!.items[0]!.id });
  const next = await bea.query(api.chat.mentions, {});
  expect(next?.more).toBe(false);
  expect(next?.items.map(p => p.text)).toEqual(texts.slice(1));
});
