// @vitest-environment node
import type { FunctionArgs } from "convex/server";
import { afterEach, expect, test } from "vitest";
import { api } from "../convex/_generated/api";
import { LAW, LAW_FILES } from "../convex/law";
import { speechAct, withCitizen } from "./bills-fixture";
import { sessionIdentity } from "./setup";

const speech = LAW_FILES["civil/speech.md"];
const original = { ...speech };
afterEach(() => {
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
  const publish = () => {
    Object.assign(speech, { messages_petition: 18 });
  };
  const proclaim = () => speechAct(t, 18);
  if (active) {
    publish();
    await proclaim();
  }
  return { t, andy, bea, cam, publish, proclaim };
}

const send = { kind: "send", text: "private hibiscus" } as const;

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
  const { bea, publish, proclaim } = await setup(false);
  expect(await bea.alert()).toBeNull();
  publish();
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
