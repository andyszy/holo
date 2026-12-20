// @vitest-environment node
import type { FunctionArgs } from "convex/server";
import { afterEach, expect, test, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import { parseReviewDocument } from "../convex/github";
import { LAW, LAW_FILES } from "../convex/law";
import { HEAD, MERGE, reviewDocument, ruled, speechAct, withCitizen } from "./bills-fixture";
import { sessionIdentity } from "./setup";

const speech = LAW_FILES["civil/speech.md"];
const original = { ...speech };
afterEach(() => {
  vi.useRealTimers();
  Reflect.deleteProperty(speech, "messages_petition");
  Object.assign(speech, original);
});

async function setup(active = true) {
  const { t, andy } = await withCitizen();
  async function join(name: string) {
    const { code } = await andy.mutation(api.invites.make, {});
    const result = await t.mutation(api.claim.redeemInvite, { code, name });
    if (result.status !== "complete") throw Error("Join failed");
    const session = t.withIdentity(sessionIdentity(result.tokens.accessToken));
    const account = result.tokens.userId;
    return {
      session, account,
      change: (peer: string, op: FunctionArgs<typeof api.messages.change>["op"]) =>
        session.mutation(api.messages.change, { account, peer, op }),
      thread: (peer: string) => session.query(api.messages.thread, { account, peer }),
      alert: () => session.query(api.messages.alert, { account }),
    };
  }
  const bea = await join("bea");
  const cam = await join("cam");
  const proclaim = () => speechAct(t, 18);
  if (active) await proclaim();
  return { t, andy, bea, cam, proclaim };
}

const send = { kind: "send", text: "private hibiscus" } as const;

// Exercise the deployed convex/messages.ts handlers with this bill's generated law, not a
// substituted pin. messagesInForce in convex/kinds.ts checks the actual act and its event.
test("Petition 18: merging alone opens nothing; proclamation enables private requests and replies", async () => {
  const { t, andy, bea, cam } = await setup(false);
  await speechAct(t, 17);
  expect((await andy.query(api.chat.mentions, {}))?.items).toEqual([]);
  for (let n = 1; n <= 18; n++) await ruled(t, andy, `Change ${n}.`, "accepted", "civil_law");
  const bill = {
    petition: 18, pr: 118, branch: "bill/18-private-messages", headSha: HEAD,
    url: "https://github.com/holo-test/holo/pull/118",
  };
  const change = (action: "opened" | "ready" | "merged") => t.mutation(internal.bills.pullRequest, {
    ...bill, action, delivery: action, draft: action === "opened", mergeSha: action === "merged" ? MERGE : null,
  });
  await change("opened");
  await change("ready");
  const file = "LAWS/civil/speech.md";
  const parsed = parseReviewDocument(JSON.stringify(reviewDocument({
    petition: 18, pr: 118, description: "Private messages by request.", files: [file, "convex/law.ts"],
    law_files: [file], law_patches: [{ file, patch: "@@ -1 +1,2 @@\n ---\n+messages_petition: 18\n" }],
  })));
  if (!parsed.ok) throw Error(parsed.reason);
  const { petition, pr, url, headSha } = bill;
  await t.mutation(internal.bills.review, { petition, pr, url, headSha, delivery: "review", checkRun: 18, review: parsed.doc.review });
  await change("merged");
  expect(await cam.alert()).toBeNull();
  await expect(bea.change("cam", send)).rejects.toThrow(/NOT_AVAILABLE/);
  await t.mutation(internal.acts.proclaim, { petition, pr, sha: MERGE });

  const log = () => t.query(api.log.page, { reality: "main", paginationOpts: { numItems: 100, cursor: null } });
  const before = await log();
  await bea.change("cam", { kind: "send", text: "private @andy" });
  expect(await cam.alert()).toEqual({ unread: true });
  expect(await cam.session.query(api.messages.inbox, { account: cam.account }))
    .toEqual([{ peer: "bea", state: "incoming", unread: true, blocked: false }]);
  expect(await andy.query(api.messages.thread, { account: cam.account, peer: "bea" })).toBeNull();
  expect(await t.query(api.messages.thread, { account: cam.account, peer: "bea" })).toBeNull();
  await expect(bea.change("cam", send)).rejects.toThrow(/UNAVAILABLE/);
  await expect(cam.change("bea", send)).rejects.toThrow(/UNAVAILABLE/);
  await cam.change("bea", { kind: "accept" });
  await cam.change("bea", send);
  expect(await bea.alert()).toEqual({ unread: true });
  const reply = (await bea.thread("cam"))!.letters[0]!;
  await bea.change("cam", { kind: "block" });
  await expect(cam.change("bea", send)).rejects.toThrow(/UNAVAILABLE/);
  expect(await t.run(ctx => ctx.db.query("messageReports").first())).toBeNull();
  await bea.change("cam", { kind: "report", letter: reply.id, confirmed: true });
  expect(await t.run(ctx => ctx.db.query("messageReports").collect()))
    .toMatchObject([{ reporter: "bea", sender: "cam", text: send.text, letter: reply.id }]);
  await bea.change("cam", { kind: "unblock" });
  await cam.change("bea", { kind: "send", text: "after unblock" });
  expect((await bea.thread("cam"))?.letters.map(m => m.text)).toEqual(["after unblock", send.text, "private @andy"]);
  expect(await t.query(api.chat.list, { channel: "general" })).toEqual([]);
  expect(await t.run(ctx => ctx.db.query("chatMentions").first())).toBeNull();
  expect(await log()).toEqual(before);
  await bea.session.mutation(api.chat.post, { channel: "general", text: "public @andy" });
  expect((await andy.query(api.chat.mentions, {}))?.items).toMatchObject([{ text: "public @andy" }]);
});

test("Petition 18: requests share the six-send rolling limit across recipients; decline closes the pair", async () => {
  vi.useFakeTimers();
  const { andy, bea, cam, proclaim } = await setup(false);
  await proclaim();
  await bea.change("cam", send);
  await cam.change("bea", { kind: "accept" });
  for (let i = 1; i < 6; i++) await bea.change("cam", send);
  await expect(bea.change("andy", send)).rejects.toThrow(/SLOW_DOWN/);
  vi.advanceTimersByTime(61_000);
  await bea.change("andy", send);
  const account = (await andy.query(api.citizens.whoAmI, {}))!.id;
  await andy.mutation(api.messages.change, { account, peer: "bea", op: { kind: "decline" } });
  await expect(bea.change("andy", send)).rejects.toThrow(/UNAVAILABLE/);
  expect(await andy.query(api.messages.alert, { account })).toEqual({ unread: false });
});

test("Petition 18: only selected received items enter moderation, with a separate six-report limit", async () => {
  vi.useFakeTimers();
  const { t, bea, cam, proclaim } = await setup(false);
  await proclaim();
  await bea.change("cam", send);
  await cam.change("bea", { kind: "accept" });
  vi.advanceTimersByTime(61_000);
  for (let i = 1; i <= 6; i++) await bea.change("cam", { kind: "send", text: `item ${i}` });
  const letters = (await cam.thread("bea"))!.letters;
  const report = (i: number) => cam.change("bea", { kind: "report", letter: letters[i]!.id, confirmed: true });
  for (let i = 0; i < 6; i++) await report(i);
  await expect(report(6)).rejects.toThrow(/SLOW_DOWN/);
  const reports = await t.run(ctx => ctx.db.query("messageReports").collect());
  expect(reports.map(r => r.text)).toEqual(letters.slice(0, 6).map(m => m.text));
  expect(reports.some(r => r.text === send.text)).toBe(false);
  await cam.change("bea", { kind: "send", text: "still independent" });
  vi.advanceTimersByTime(61_000);
  await report(6);
  expect(await t.run(ctx => ctx.db.query("messageReports").collect())).toHaveLength(7);
});

test("neither the mentions proclamation nor an unrelated law can authorize messages", async () => {
  const { bea, t } = await setup(false);
  await speechAct(t, 17);
  for (const messages_petition of [17, 18]) {
    Object.assign(speech, { messages_petition });
    expect(await bea.alert()).toBeNull();
    await expect(bea.change("cam", send)).rejects.toThrow(/NOT_AVAILABLE/);
  }
  const other = await setup(false);
  await speechAct(other.t, 18, ["LAWS/civil/repairs.md"]);
  expect(await other.bea.alert()).toBeNull();
  await expect(other.bea.change("cam", send)).rejects.toThrow(/NOT_AVAILABLE/);
});

test("the law and matching proclamation are both necessary", async () => {
  const { bea, proclaim } = await setup(false);
  expect(await bea.alert()).toBeNull();
  await expect(bea.change("cam", send)).rejects.toThrow(/NOT_AVAILABLE/);
  await proclaim();
  expect(await bea.alert()).toEqual({ unread: false });
  Reflect.deleteProperty(speech, "messages_petition");
  await expect(bea.change("cam", send)).rejects.toThrow(/NOT_AVAILABLE/);
  Object.assign(speech, { messages_petition: 0 });
  expect(await bea.thread("cam")).toBeNull();
});

test("only participants can read, only the recipient can accept and report, and no public event is emitted", async () => {
  const { t, andy, bea, cam } = await setup();
  const log = () => t.run(ctx => ctx.db.query("events").collect());
  const before = await log();
  await bea.change("cam", send);
  expect(await cam.alert()).toEqual({ unread: true });
  expect(await bea.alert()).toEqual({ unread: false });
  const letter = (await cam.thread("bea"))!.letters[0]!;
  expect(letter.text).toBe(send.text);
  const account = (await andy.query(api.citizens.whoAmI, {}))!.id;
  for (const reader of [andy, t]) {
    expect(await reader.query(api.messages.inbox, { account: cam.account })).toBeNull();
    expect(await reader.query(api.messages.thread, { account: cam.account, peer: "bea" })).toBeNull();
    expect(await reader.query(api.messages.alert, { account: cam.account })).toBeNull();
    await expect(reader.mutation(api.messages.change, { account: cam.account, peer: "bea", op: { kind: "accept" } })).rejects.toThrow();
  }
  expect(await andy.query(api.messages.inbox, { account })).toEqual([]);
  expect(await andy.query(api.messages.thread, { account, peer: "bea" })).toMatchObject({ letters: [], state: "new" });
  const report = { kind: "report", letter: letter.id, confirmed: true } as const;
  await expect(andy.mutation(api.messages.change, { account, peer: "bea", op: report })).rejects.toThrow(/UNAVAILABLE/);
  await expect(bea.change("cam", report)).rejects.toThrow(/UNAVAILABLE/);
  await expect(bea.change("cam", { kind: "accept" })).rejects.toThrow(/UNAVAILABLE/);
  await expect(bea.change("cam", send)).rejects.toThrow(/UNAVAILABLE/);
  await expect(cam.change("bea", send)).rejects.toThrow(/UNAVAILABLE/);
  await cam.change("bea", { kind: "accept" });
  await bea.change("cam", { kind: "send", text: "not reported" });
  await cam.change("bea", { kind: "read", letter: letter.id });
  expect(await cam.alert()).toEqual({ unread: true });
  const newest = (await cam.thread("bea"))!.letters[0]!;
  await cam.change("bea", { kind: "read", letter: newest.id });
  expect(await cam.alert()).toEqual({ unread: false });
  await cam.change("bea", { kind: "block" });
  await expect(bea.change("cam", send)).rejects.toThrow(/UNAVAILABLE/);
  await expect(cam.change("bea", send)).rejects.toThrow(/UNAVAILABLE/);
  const reports = () => t.run(ctx => ctx.db.query("messageReports").collect());
  expect(await reports()).toEqual([]);
  await cam.change("bea", report);
  await cam.change("bea", report);
  expect(await reports()).toMatchObject([{ sender: "bea", reporter: "cam", text: send.text, letter: letter.id }]);
  expect(await log()).toEqual(before);
});

test("blocking before contact is private, and decline stops repeated requests", async () => {
  const { bea, cam } = await setup();
  await cam.change("bea", { kind: "block" });
  expect(await bea.thread("cam")).toMatchObject({ state: "new", blocked: false });
  await expect(bea.change("cam", send)).rejects.toThrow(/UNAVAILABLE/);
  await cam.change("bea", { kind: "unblock" });
  await bea.change("cam", send);
  await cam.change("bea", { kind: "decline" });
  expect(await cam.alert()).toEqual({ unread: false });
  expect(await bea.thread("cam")).toMatchObject({ state: "sent" });
  await expect(bea.change("cam", send)).rejects.toThrow(/UNAVAILABLE/);
  await expect(cam.change("bea", { kind: "accept" })).rejects.toThrow(/UNAVAILABLE/);
});

test("requests count toward the private speech limit and invalid sends leave no thread", async () => {
  const { bea, cam } = await setup();
  await expect(bea.change("bea", send)).rejects.toThrow(/BAD_RECIPIENT/);
  await expect(bea.change("cam", { kind: "send", text: "x".repeat(601) })).rejects.toThrow(/POST_TOO_LONG/);
  expect(await cam.thread("bea")).toMatchObject({ state: "new" });
  await bea.change("cam", send);
  await cam.change("bea", { kind: "accept" });
  for (let i = 1; i < LAW.civil.speech.postsPerMinute; i++) await bea.change("cam", send);
  await expect(bea.change("cam", send)).rejects.toThrow(/SLOW_DOWN/);
});
