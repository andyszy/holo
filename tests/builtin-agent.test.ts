import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { estimateCostMicros, lineOf, spendLimitCents } from "../convex/builtin";
import {
  CLOSING_AT_MOST, EARLIER_REASON, FINAL_READS, POLL_QUIET_AT_MOST, READ_EVERY, REASONS, RESTARTS_AT_MOST, SESSION_AT_MOST, STARTING_AT_MOST, STARTS_PER_DAY,
  REBILL_EVERY, SEND_TRIES, SENDS_AT_MOST, TIDY_AFTER_MINUTES, TIDY_CHECK_AFTER, TURN_GRACE, IDLE_AT_MOST, UNRECONCILED, WATCH_EVERY,
} from "../convex/builtinAgent";
import { keyWorks } from "../convex/agents";
import { reversalTerms } from "../convex/kinds";
import { signWebhook } from "../convex/stripe";
import { LAW } from "../convex/law";
import { buildPrompt } from "../src/app/ui/chrome/buildPrompt";
import { rowLabel } from "../src/app/ui/drawer/pages/transactions";
import { priceMicros } from "../src/law/money";
import { replayBalances, replayBooks } from "./charter/replay";
import { CLAIM_SECRET, sessionIdentity, world, type World } from "./setup";

const origin = "http://localhost:4321";
const sessions = "/v1/agents/sessions";
const remote = `${sessions}/sess_test`;
const vault = "/v1/vaults/vault_test";
const model = "gpt-6.3-astra";
const surcharge = LAW.civil.money.tokenSurcharge;
const floor = LAW.civil.money.builtinAgentFloorUsd * 1_000_000;
const starting = 5_000_000;
const price = (cost: number) => priceMicros(cost, surcharge);
/** What a new session row starts with besides its own fields: no charges yet, in the test books. */
const unbilled = { mode: "sandbox" as const, billedCostMicros: 0, billedMicros: 0, shortfallMicros: 0 };

function fakeAgents() {
  const requests: { url: string; method: string; path: string; headers: Record<string, string>; body: string }[] = [];
  const session = {
    id: "sess_test", status: "idle", created_at: Math.floor(Date.now() / 1000),
    usage: { input_tokens: 100, input_tokens_details: { cached_tokens: 0 }, output_tokens: 10 },
    spend_control: { consumed: 20 },
  };
  const items: { id: string; type: string; status?: string; [key: string]: unknown }[] = [];
  const failures = new Map<string, number>();
  // Routes whose DELETE answers 200 but says nothing was deleted.
  const notDeleted = new Set<string>();
  // What a lookup by metadata finds: none until a test says otherwise.
  const found: unknown[] = [];
  const before = new Map<string, () => Promise<unknown>>();
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    const path = url.pathname;
    requests.push({ url: url.href, method, path, headers: Object.fromEntries(new Headers(init?.headers)), body: String(init?.body ?? "") });
    const route = `${method} ${path}`;
    // Something that happens while OpenAI answers this request, once.
    const hook = before.get(route);
    if (hook) {
      before.delete(route);
      await hook();
    }
    const failure = failures.get(route);
    if (failure) return Response.json({ error: { message: "Internal detail sess_test" } }, { status: failure });
    switch (route) {
      case "POST /v1/vaults": return Response.json({ id: "vault_test" });
      case `POST ${vault}/credentials`: return Response.json({ id: "cred_test" });
      case `POST ${sessions}`: return Response.json({ ...session, usage: null, spend_control: { consumed: 0 } });
      case `GET ${remote}`: return Response.json(session);
      case `POST ${remote}/events`: return Response.json({ accepted: true });
      case `GET ${sessions}`: {
        // A filtered list: each session found carries the metadata asked for, unless a test gave it other metadata.
        const asked = url.searchParams.get("metadata[holo_session]");
        const data = found.map((s) => ({ metadata: { holo_session: asked }, ...(s as object) }));
        return Response.json({ object: "list", data, has_more: false });
      }
      case `GET ${remote}/items`: {
        const after = url.searchParams.get("after");
        const start = items.findIndex((item) => item.id === after) + 1;
        const data = items.slice(start, start + Number(url.searchParams.get("limit")));
        return Response.json({ data, has_more: start + data.length < items.length, last_id: data.at(-1)?.id ?? null });
      }
      case `DELETE ${remote}`:
      case `DELETE ${vault}`: return Response.json({ deleted: !notDeleted.has(route) });
      default: return Response.json({ error: { message: "Unexpected route" } }, { status: 400 });
    }
  };
  return { requests, session, items, failures, notDeleted, found, before, fetch };
}

let fake: ReturnType<typeof fakeAgents>;
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("HOLO_BUILTIN_AGENT", "1");
  vi.stubEnv("OPENAI_API_KEY", "sk-test-not-a-real-key");
  vi.stubEnv("HOLO_SITE_URL", "https://holo.build/");
  vi.stubEnv("HOLO_OPENAI_BASE_URL", origin);
  vi.stubEnv("HOLO_BUILTIN_MODEL", undefined);
  vi.stubEnv("CONVEX_CLOUD_URL", "https://holo-test.convex.cloud");
  vi.stubEnv("HOLO_CLAIM_SECRET", CLAIM_SECRET);
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_builtin_not_a_real_key");
  fake = fakeAgents();
  vi.stubGlobal("fetch", fake.fetch);
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function citizen(usd = 5) {
  const t = world();
  const { code } = await t.mutation(internal.claim.mint, {});
  const result = await t.mutation(api.claim.claim, { code });
  if (result.status !== "complete") throw new Error("claim failed");
  const me = t.withIdentity(sessionIdentity(result.tokens.accessToken));
  const id = (await me.query(api.citizens.whoAmI, {}))!.id;
  if (usd > 0) await t.mutation(internal.tokens.grant, { name: "andy", usd, memo: "test balance" });
  const state = () => me.query(api.builtinAgent.state, {});
  const start = (idea?: string) => me.action(api.builtinAgent.start, idea === undefined ? {} : { idea });
  const keys = () => me.query(api.agents.list, {});
  // The page names the session it shows; these name the citizen's newest, or one that no longer exists.
  const shown = async () =>
    (await t.run((ctx) => ctx.db.query("builtinSessions").withIndex("by_citizen_started", (q) => q.eq("citizen", id)).order("desc").first()))?._id ?? (await gone(t));
  const send = async (text: string) => me.action(api.builtinAgent.send, { session: await shown(), text });
  const close = async () => me.action(api.builtinAgent.close, { session: await shown() });
  return { t, id, me, state, start, keys, send, close };
}

const events = (t: World) => t.run((ctx) => ctx.db.query("events").collect());
const scheduled = (t: World, name: string) =>
  t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).filter((j) => j.name.endsWith(`:${name}`) && j.state.kind === "pending"));

/** Cancels the pending runs of one scheduled function, as if they had died. */
const cancelPending = (t: World, name: string) => t.run(async (ctx) => {
  for (const job of (await ctx.db.system.query("_scheduled_functions").collect()).filter((j) => j.name.endsWith(`:${name}`) && j.state.kind === "pending")) {
    await ctx.scheduler.cancel(job._id);
  }
});

/** Lets time pass a second at a time, running whatever falls due, including work scheduled to run at once. */
async function later(t: World, ms: number) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    await vi.advanceTimersByTimeAsync(Math.min(1000, until - Date.now()));
    await t.finishInProgressScheduledFunctions();
  }
  // Work the last step scheduled to run at once. A timer set during a fake tick is due a millisecond later.
  for (let i = 0; i < 4; i++) {
    await vi.advanceTimersByTimeAsync(1);
    await t.finishInProgressScheduledFunctions();
  }
}
/** The id of a session row that has been deleted. */
const gone = (t: World) => t.run(async (ctx) => {
  const citizen = (await ctx.db.query("citizens").first())!._id;
  const key = await ctx.db.insert("agentKeys", { citizen, name: "gone", hash: "gone", createdAt: 0 });
  const id = await ctx.db.insert("builtinSessions", {
    citizen, key, status: "closed", ...unbilled, model, estimateMicros: 0, pumpGen: 0, pumpFailures: 0, startedAt: 0, lastActivityAt: 0,
  });
  await ctx.db.delete("builtinSessions", id);
  await ctx.db.delete("agentKeys", key);
  return id;
});
const sessionRow = (t: World) => t.run((ctx) => ctx.db.query("builtinSessions").unique());
/** The session's charges, oldest first. */
const billed = async (t: World) => (await events(t)).filter((e) => e.kind === "agent.billed");
const costs = async (t: World) => (await billed(t)).map((e) => (e.payload as { costMicros: number }).costMicros);
const lines = (t: World) => t.run((ctx) => ctx.db.query("builtinLines").collect());

/**
 * OpenAI answers the outstanding turn: a final answer is listed while the
 * session reads idle, so the next poll frees the turn for another message.
 */
let answers = 0;
async function answer(t: World) {
  fake.items.push({ id: `answer_${++answers}`, type: "message", role: "assistant", status: "completed", phase: "final_answer", content: [{ type: "output_text", text: "Done." }] });
  const row = (await sessionRow(t))!;
  // A poll reads OpenAI after the message settled (review 9, blocker 1).
  vi.setSystemTime(Date.now() + 10);
  await t.action(internal.builtinAgent.pump, { session: row._id, gen: row.pumpGen });
  expect((await sessionRow(t))!.turn).toBeUndefined();
}

async function opened() {
  const who = await citizen();
  await who.start();
  const row = (await sessionRow(who.t))!;
  const session = row._id;
  const pump = (gen = row.pumpGen) => who.t.action(internal.builtinAgent.pump, { session, gen });
  const finish = () => who.t.action(internal.builtinAgent.finish, { session, reason: "closed" });
  return { ...who, session, pump, finish };
}

test("off means no session, key, charge, scheduled work or network", async () => {
  vi.stubEnv("HOLO_BUILTIN_AGENT", undefined);
  vi.stubEnv("OPENAI_API_KEY", undefined);
  const { t, me, state, start, send, keys } = await citizen();
  const before = await events(t);
  const scheduled = () => t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
  const jobs = await scheduled();
  expect(await state()).toEqual({ enabled: false });
  expect(await me.query(api.citizens.whoAmI, {})).toMatchObject({ builtinAgent: false });
  expect(await t.query(api.builtinAgent.state, {})).toEqual({ enabled: false });
  await expect(start()).rejects.toThrow(/NOT_ENABLED/);
  await expect(send("hello")).rejects.toThrow(/NOT_ENABLED/);
  // Closing stays open with the flag off, so a citizen can always end a session; with none open it does nothing.
  await expect(me.action(api.builtinAgent.close, { session: await gone(t) })).resolves.toBeNull();
  expect(await sessionRow(t)).toBeNull();
  expect(await keys()).toEqual([]);
  expect(await events(t)).toEqual(before);
  expect(await scheduled()).toEqual(jobs);
  expect(fake.requests).toHaveLength(0);
});

test("a missing setting or unknown price refuses before a session is admitted", async () => {
  const { start, keys } = await citizen();
  vi.stubEnv("OPENAI_API_KEY", undefined);
  await expect(start()).rejects.toThrow(/OPENAI_API_KEY/);
  vi.stubEnv("OPENAI_API_KEY", "test");
  vi.stubEnv("HOLO_BUILTIN_MODEL", "unpriced");
  await expect(start()).rejects.toThrow(/NOT_CONFIGURED/);
  expect(await keys()).toEqual([]);
  expect(fake.requests).toHaveLength(0);
});

test("start writes and sends the citizen's idea in the first line", async () => {
  const { t, start } = await citizen();
  await start("  A lighthouse\nwith a bell  ");
  const first = (await lines(t))[0]!;
  expect(first).toMatchObject({ role: "person", launch: true, text: buildPrompt("holo.build", "$HOLO_KEY", "citizen", "A lighthouse with a bell") });
  const request = fake.requests.find((r) => r.path === `${remote}/events`)!;
  expect(JSON.parse(request.body).events[0].input[0].content[0].text).toBe(first.text);
});

test("start counts the idea like a message and refuses over 4,000 characters before opening a session", async () => {
  const { t, start } = await citizen();
  const idea = "a".repeat(3999) + "\u{10400}";
  await expect(start(idea + "b")).rejects.toThrow(/MESSAGE_TOO_LONG/);
  expect(await sessionRow(t)).toBeNull();
  expect(fake.requests).toHaveLength(0);
  await start(idea);
  expect((await lines(t))[0]!.text).toBe(buildPrompt("holo.build", "$HOLO_KEY", "citizen", idea));
});

test("start takes nothing from the balance; only the vault credential receives the ordinary key", async () => {
  const { t, session, keys, state, start } = await opened();
  expect(await keys()).toMatchObject([{ name: "Built-in agent", revokedAt: null }]);
  const input = buildPrompt("holo.build", "$HOLO_KEY");
  expect(await state()).toMatchObject({
    enabled: true, citizen: true, floorMicros: floor, balanceMicros: starting,
    session: { id: session, status: "open", usedMicros: 0 },
    lines: [{ role: "person", text: input }, { role: "notice", text: expect.stringContaining("$0.25") }],
  });
  expect(await billed(t)).toEqual([]);
  await expect(start()).rejects.toThrow(/ALREADY_OPEN/);
  // The session is made idle, with no input; the Build line then goes as a message under its line's id.
  expect(fake.requests.map((r) => r.url)).toEqual([`${origin}/v1/vaults`, `${origin}${vault}/credentials`, `${origin}${sessions}`, `${origin}${remote}/events`]);
  const [made, credential, launch, first] = fake.requests;
  expect(JSON.parse(launch!.body)).not.toHaveProperty("input");
  expect(JSON.parse(first!.body).events[0].input[0].content[0].text).toBe(input);
  const launchLine = (await lines(t)).find((l) => l.launch)!;
  expect(first!.headers["idempotency-key"]).toBe(launchLine._id);
  expect(launchLine.delivery).toBe("delivered");
  expect(JSON.parse(made!.body).metadata).toEqual({ external_user_id: session });
  const body = JSON.parse(credential!.body);
  const key: string = body.auth.secret_value;
  expect(key).toMatch(/^holo_ak_/);
  expect(body.auth.secret_name).toBe("HOLO_KEY");
  expect(body.auth.networking.allowed_hosts).toEqual(["holo.build"]);
  delete body.auth.secret_value;
  expect(JSON.stringify({ ...credential, body }).includes(key)).toBe(false);
  // OpenAI's own limit: what the balance held at the start, less the surcharge and a margin.
  expect(JSON.parse(launch!.body)).toMatchObject({
    agent: { model }, vault_ids: ["vault_test"], metadata: { holo_session: session },
    environment: { container_size: "small", network: { access: "restricted", allowed_domains: ["holo.build", "holo-test.convex.cloud"] } },
    spend_control: { limit: spendLimitCents(starting, surcharge) }, expires_after: { minutes: 60 },
  });
  const stored = await t.run(async (ctx) => [
    await ctx.db.query("builtinSessions").collect(), await ctx.db.query("builtinLines").collect(),
    await ctx.db.query("agentKeys").collect(), await ctx.db.query("events").collect(),
    await ctx.db.system.query("_scheduled_functions").collect(),
  ]);
  expect(JSON.stringify([stored, await state(), ...fake.requests.filter((r) => r !== credential)]).includes(key)).toBe(false);
  expect(JSON.stringify([made, body, launch, first])).not.toContain("andy");
});

test("below the floor nothing starts: the key and the session roll back before any request; at the floor a session starts", async () => {
  const short = await citizen(0.24);
  await expect(short.start()).rejects.toThrow(/NEEDS_BALANCE/);
  expect(await sessionRow(short.t)).toBeNull();
  expect(await short.keys()).toEqual([]);
  expect(fake.requests).toHaveLength(0);
  const enough = await citizen(0.25);
  await enough.start();
  expect(await enough.state()).toMatchObject({ session: { status: "open" }, balanceMicros: floor });
});

test("a launch OpenAI plainly refuses deletes the vault, revokes the key and charges nothing", async () => {
  fake.failures.set(`POST ${sessions}`, 400);
  const { t, start, state, keys } = await citizen();
  await expect(start()).rejects.toThrow(/START_FAILED/);
  await later(t, 0);
  expect(fake.requests.at(-1)).toMatchObject({ method: "DELETE", path: vault });
  expect(await keys()).toMatchObject([{ revokedAt: expect.any(Number) }]);
  expect(await state()).toMatchObject({ balanceMicros: starting, session: { status: "closed", usedMicros: 0 } });
  expect(await billed(t)).toEqual([]);
});

test("relay passes finished lines beyond unfinished work, keeps its place at the work, skips people, redacts keys and writes each item once", async () => {
  const { t, pump, state } = await opened();
  const work = { id: "work", type: "command_execution", status: "in_progress", command: "build", output: "holo_ak_notARealKey" };
  fake.items.push(
    { id: "user", type: "message", role: "user", content: [{ type: "input_text", text: "duplicate" }] },
    { id: "first", type: "message", role: "assistant", content: [{ type: "output_text", text: "Building." }] },
    work,
    { id: "last", type: "message", role: "assistant", phase: "final_answer", content: [{ type: "output_text", text: "Done." }] },
  );
  await pump();
  expect((await sessionRow(t))!.cursor).toBe("first");
  expect((await lines(t)).slice(2)).toMatchObject([{ role: "agent", text: "Building." }, { role: "agent", text: "Done." }]);
  work.status = "completed";
  fake.items.splice(2, 0, { ...fake.items[1]! });
  await pump();
  expect(fake.requests.at(-1)!.url).toContain("after=first");
  await pump();
  expect((await sessionRow(t))!.cursor).toBe("last");
  expect((await lines(t)).slice(2)).toMatchObject([
    { role: "agent", text: "Building.", final: false },
    { role: "agent", text: "Done.", final: true },
    // The command shows; its answer stays with the agent (review 8, S2).
    { role: "work", text: "build", final: false },
  ]);
  expect(JSON.stringify(await state())).not.toContain("notARealKey");
});

test("each reading charges what it adds at once, and a balance below the floor stops the session", async () => {
  const { t, id, me, pump, state, keys } = await opened();
  await pump();
  expect(await state()).toMatchObject({ balanceMicros: starting - price(200_000), session: { status: "open", usedMicros: price(200_000) } });
  expect(replayBalances(await events(t)).get(id)).toBe(starting - price(200_000));
  // OpenAI now counts $3.70. The rise is charged at once and leaves less than the floor.
  fake.session.spend_control.consumed = 370;
  await pump();
  const left = starting - price(3_700_000);
  expect(left).toBeLessThan(floor);
  expect(await sessionRow(t)).toMatchObject({ status: "closing", closingReason: REASONS.balance, billedCostMicros: 3_700_000 });
  expect(await keys()).toMatchObject([{ revokedAt: expect.any(Number) }]);
  await later(t, 0);
  expect(await state()).toMatchObject({ balanceMicros: left, session: { status: "closed", usedMicros: price(3_700_000), shortfallMicros: 0 } });
  expect(await costs(t)).toEqual([200_000, 3_700_000]);
  expect(replayBalances(await events(t)).get(id)).toBe(left);
  expect((await lines(t)).at(-1)!.text).toBe(`Ended: ${REASONS.balance}. Its work cost $4.81.`);
  // Billing shows the session's charges as one row.
  const rows = (await me.query(api.billing.transactions, {}))!.rows.filter((r) => rowLabel(r) === "A session with the built-in agent");
  expect(rows.map((r) => r.micros)).toEqual([-price(3_700_000)]);
});

test("close charges once, and the log rebuilds the balance throughout", async () => {
  const { t, id, me, state, finish } = await opened();
  expect(replayBalances(await events(t)).get(id)).toBe(starting);
  await later(t, 0);
  const drawn = price(200_000);
  expect(await state()).toMatchObject({ balanceMicros: starting - drawn, session: { status: "open", usedMicros: drawn } });
  expect(replayBalances(await events(t)).get(id)).toBe(starting - drawn);
  await me.action(api.builtinAgent.close, { session: (await sessionRow(t))!._id });
  await later(t, 0);
  expect(await state()).toMatchObject({
    balanceMicros: starting - drawn, session: { status: "closed", closingReason: "you closed it", usedMicros: drawn, shortfallMicros: 0 },
  });
  const calls = fake.requests.length;
  await finish();
  expect(fake.requests).toHaveLength(calls);
  const log = await events(t);
  expect(log.filter((e) => e.kind === "agent.billed")).toHaveLength(1);
  expect(replayBalances(log).get(id)).toBe(starting - drawn);
  const books = replayBooks(log, { inviteOfMade: new Map(), paidOfFunded: new Map(), eventOfPayment: new Map() });
  expect(books.problems).toEqual([]);
  expect(books.spent).toBe(drawn);
  const billing = await me.query(api.billing.transactions, {});
  expect(billing!.rows.map(rowLabel)[0]).toBe("A session with the built-in agent");
  // The same charge appended again is refused: each charge carries on from the one before.
  const charge = log.find((e) => e.kind === "agent.billed")!;
  await expect(t.mutation(internal.log.append, {
    reality: "main", author: charge.author, kind: charge.kind, payload: charge.payload, visibility: "private",
  })).rejects.toThrow(/ALREADY_BILLED/);
});

test("a rise the balance cannot pay draws what is there and records the rest as shortfall, once", async () => {
  const { t, id, finish, state } = await opened();
  fake.session.spend_control.consumed = 450;
  await finish();
  const priced = price(4_500_000);
  expect(await state()).toMatchObject({ balanceMicros: 0, session: { status: "closed", usedMicros: priced, shortfallMicros: priced - starting } });
  expect((await billed(t)).map((e) => e.payload)).toMatchObject([{ costMicros: 4_500_000, priceMicros: priced, drawnMicros: starting, shortfallMicros: priced - starting }]);
  expect(replayBalances(await events(t)).get(id) ?? 0).toBe(0);
  expect((await lines(t)).at(-1)!.text).toContain("Your balance could not pay $0.85 of that.");
  await later(t, 0);
  expect(await billed(t)).toHaveLength(1);
});

test("send validates, uses the line id once, retires the old pump and explains a refused message", async () => {
  const { t, send, pump } = await opened();
  await answer(t);
  await expect(send("   ")).rejects.toThrow(/EMPTY_MESSAGE/);
  await expect(send("hi\u0000there")).rejects.toThrow(/BAD_CHARACTERS/);
  await expect(send("a".repeat(4001))).rejects.toThrow(/MESSAGE_TOO_LONG/);
  await send("  A tree\nplease.  ");
  const person = (await lines(t)).at(-1)!;
  expect(person).toMatchObject({ role: "person", text: "A tree\nplease." });
  expect(fake.requests.at(-1)!.headers["idempotency-key"]).toBe(person._id);
  expect(JSON.parse(fake.requests.at(-1)!.body).events[0].input[0].content[0].text).toBe(person.text);
  const calls = fake.requests.length;
  await pump();
  expect(fake.requests).toHaveLength(calls);
  expect(person.delivery).toBe("delivered");
  await answer(t);
  fake.failures.set(`POST ${remote}/events`, 400);
  await expect(send("Again.")).rejects.toThrow(/SEND_FAILED/);
  const notice = (await lines(t)).at(-1)!;
  expect(notice).toMatchObject({ role: "notice", text: expect.stringContaining("did not reach the agent") });
  expect(notice.text).not.toContain("sess_test");
  expect((await lines(t)).at(-2)).toMatchObject({ text: "Again.", delivery: "failed" });
  expect(await sessionRow(t)).toMatchObject({ inFlight: 0 });
});

test("review 6, blocker 4: a message whose answer says nothing is retried under the same key, then marked unconfirmed", async () => {
  const { t, send, state } = await opened();
  await answer(t);
  fake.failures.set(`POST ${remote}/events`, 500);
  const before = fake.requests.length;
  const sending = send("Unsure.").catch((e: Error) => e);
  await later(t, SEND_TRIES * READ_EVERY);
  expect(String(await sending)).toMatch(/SEND_UNCONFIRMED/);
  const tries = fake.requests.slice(before).filter((r) => r.path === `${remote}/events`);
  const line = (await lines(t)).find((l) => l.text === "Unsure.")!;
  expect(tries.map((r) => r.headers["idempotency-key"])).toEqual(Array(SEND_TRIES).fill(line._id));
  expect(line.delivery).toBe("unknown");
  expect(await sessionRow(t)).toMatchObject({ inFlight: 0, unknownSendAt: expect.any(Number) });
  // OpenAI may have taken it, so it holds the turn (review 8, blocker 2) until the session reads stopped past the grace.
  expect(await state()).toMatchObject({ session: { working: true, busy: true }, lines: expect.arrayContaining([expect.objectContaining({ text: "Unsure.", delivery: "unknown" })]) });
  await later(t, TURN_GRACE + 8000);
  expect(await state()).toMatchObject({ session: { working: false, busy: false } });
  // Closing soon after: a message OpenAI may still have is Holo's to absorb, marked for the operator.
  fake.failures.clear();
  await t.action(internal.builtinAgent.finish, { session: (await sessionRow(t))!._id, reason: "closed" });
  await later(t, 0);
  expect(await sessionRow(t)).toMatchObject({ status: "closed", unreconciled: UNRECONCILED.lateSend });
});

test("the session and chat are private to the citizen who started it", async () => {
  const { t, me, send } = await opened();
  await answer(t);
  await send("A private plan.");
  expect(await t.query(api.builtinAgent.state, {})).toEqual({ enabled: true, citizen: false });
  const { code } = await me.mutation(api.invites.make, {});
  const result = await t.mutation(api.claim.redeemInvite, { code, name: "bea" });
  if (result.status !== "complete") throw new Error("redeem failed");
  const other = t.withIdentity(sessionIdentity(result.tokens.accessToken));
  expect(await other.query(api.builtinAgent.state, {})).toMatchObject({ enabled: true, citizen: true, session: null, lines: [] });
  // Naming someone else's session reaches nothing.
  const theirs = (await sessionRow(t))!._id;
  await expect(other.action(api.builtinAgent.send, { session: theirs, text: "Hello" })).rejects.toThrow(/NOT_OPEN/);
  await other.action(api.builtinAgent.close, { session: theirs });
  expect(await sessionRow(t)).toMatchObject({ status: "open" });
});

test("five consecutive polling failures end the session; a successful read resets the count", async () => {
  const { pump, t } = await opened();
  fake.failures.set(`GET ${remote}`, 503);
  await pump();
  fake.failures.clear();
  await pump();
  fake.failures.set(`GET ${remote}`, 503);
  for (let i = 0; i < 4; i++) await pump();
  expect(await sessionRow(t)).toMatchObject({ status: "open", pumpFailures: 4 });
  await pump();
  expect(await sessionRow(t)).toMatchObject({ status: "closing", pumpFailures: 5, closingReason: REASONS.silent });
  await later(t, FINAL_READS * READ_EVERY);
  expect(await sessionRow(t)).toMatchObject({ status: "closed" });
});

test("a missing remote session settles from the last readings and still deletes the vault", async () => {
  const { t, pump, state } = await opened();
  await pump();
  fake.failures.set(`GET ${remote}`, 404);
  fake.failures.set(`DELETE ${remote}`, 404);
  await pump();
  await later(t, 0);
  expect(await state()).toMatchObject({
    session: { status: "closed", closingReason: "the session ended at OpenAI", usedMicros: price(200_000) },
  });
  expect(fake.requests.at(-1)).toMatchObject({ method: "DELETE", path: vault });
});

test("idle time starts at the last busy poll, and an old closed chat disappears", async () => {
  const { t, pump, state } = await opened();
  vi.setSystemTime(Date.now() + 21 * 60_000);
  fake.session.status = "in_progress";
  await pump();
  fake.session.status = "idle";
  vi.setSystemTime(Date.now() + 19 * 60_000);
  await pump();
  expect(await state()).toMatchObject({ session: { status: "open" } });
  vi.setSystemTime(Date.now() + 60_000);
  await pump();
  await later(t, 0);
  expect(await state()).toMatchObject({ session: { status: "closed", closingReason: "it sat idle for 20 minutes" } });
  vi.setSystemTime(Date.now() + 86_400_010);
  expect(await state()).toMatchObject({ session: null, lines: [] });
});

test("a failed deletion logs only the local session and why, does not strand the key, and is retried", async () => {
  const { t, session, finish, keys } = await opened();
  fake.failures.set(`DELETE ${vault}`, 500);
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    await finish();
    await later(t, 0);
    expect(warn.mock.calls).toEqual([[`Built-in agent session ${session}: the vault was not deleted (HTTP 500).`]]);
    expect(await sessionRow(t)).toMatchObject({ status: "closed", leftAtOpenAI: "vault_test", tidyTries: 1, billedMicros: price(200_000) });
    expect(await keys()).toMatchObject([{ revokedAt: expect.any(Number) }]);
    fake.failures.delete(`DELETE ${vault}`);
    await later(t, TIDY_AFTER_MINUTES[0]! * 60_000 + 1000);
    expect(fake.requests.filter((r) => r.method === "DELETE" && r.path === vault)).toHaveLength(2);
    expect(await sessionRow(t)).toMatchObject({ tidyTries: 2 });
    expect((await sessionRow(t))!.leftAtOpenAI).toBeUndefined();
  } finally {
    warn.mockRestore();
  }
});

test("retries of a failed deletion stop after a few", async () => {
  const { t, finish } = await opened();
  fake.failures.set(`DELETE ${vault}`, 500);
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    await finish();
    await later(t, TIDY_AFTER_MINUTES.reduce((a, b) => a + b, 0) * 60_000 + 60_000);
    // One attempt at once, then one after each wait.
    expect(fake.requests.filter((r) => r.method === "DELETE" && r.path === vault)).toHaveLength(1 + TIDY_AFTER_MINUTES.length);
    expect(await sessionRow(t)).toMatchObject({ leftAtOpenAI: "vault_test", tidyTries: 1 + TIDY_AFTER_MINUTES.length });
    expect(await scheduled(t, "tidy")).toHaveLength(0);
    // A check after the last attempt marks what is left for the operator (review 7, S5).
    await later(t, TIDY_CHECK_AFTER);
    expect(await sessionRow(t)).toMatchObject({ unreconciled: UNRECONCILED.leftOver });
    expect(JSON.stringify(warn.mock.calls)).not.toContain("vault_test");
  } finally {
    warn.mockRestore();
  }
});

test("switching the agent off still ends an open session and charges what it used", async () => {
  const { t, pump, state, keys, me } = await opened();
  vi.stubEnv("HOLO_BUILTIN_AGENT", undefined);
  await pump();
  await later(t, 0);
  expect(await keys()).toMatchObject([{ revokedAt: expect.any(Number) }]);
  expect(fake.requests.filter((r) => r.method === "DELETE").map((r) => r.path)).toEqual([remote, vault]);
  const row = await me.query(api.billing.transactions, {});
  expect(row!.rows.map(rowLabel)[0]).toBe("A session with the built-in agent");
  vi.stubEnv("HOLO_BUILTIN_AGENT", "1");
  expect(await state()).toMatchObject({
    balanceMicros: starting - price(200_000),
    session: { status: "closed", closingReason: "the built-in agent was switched off" },
  });
});

test("a trial from the command line founds its own citizen and runs the same session through to its close", async () => {
  const { t } = await citizen();
  const name = "trial-builder";
  const { citizen: id } = await t.mutation(internal.builtinAgent.trialCitizen, { name });
  const founded = await t.run((ctx) => ctx.db.get("citizens", id));
  expect(founded).toMatchObject({ name, role: "citizen" });
  expect(founded!.invitedBy).toBeDefined();
  await t.mutation(internal.tokens.grant, { name, usd: 5, memo: "trial balance" });
  const before = await t.query(internal.builtinAgent.trialRead, { name });
  expect(before.session).toBeNull();
  // The sovereign's invitation carries the law's gift while payments are open, so the grant comes on top of it.
  expect(before.balanceMicros).toBeGreaterThanOrEqual(starting);

  await t.action(internal.builtinAgent.trialStart, { name });
  await answer(t);
  await t.action(internal.builtinAgent.trialSend, { name, text: "Build one small sandcastle." });
  await later(t, 0);
  const open = await t.query(internal.builtinAgent.trialRead, { name });
  expect(open.session).toMatchObject({ status: "open", openaiSession: "sess_test", vault: "vault_test", keyRevoked: false });
  expect(open.lines.map((l) => l.text)).toContain("Build one small sandcastle.");
  expect(open.lines[0]!.text).toBe(buildPrompt("holo.build", "$HOLO_KEY"));

  await t.mutation(internal.builtinAgent.trialClose, { name });
  await later(t, 0);
  const drawn = price(200_000);
  const closed = await t.query(internal.builtinAgent.trialRead, { name });
  expect(closed).toMatchObject({
    balanceMicros: before.balanceMicros - drawn,
    session: { status: "closed", closingReason: "you closed it", consumedCents: 20, billedCostMicros: 200_000, billedMicros: drawn, shortfallMicros: 0, keyRevoked: true },
  });
  const keys = await t.run((ctx) => ctx.db.query("agentKeys").collect());
  expect(keys.filter((k) => k.citizen === id).every((k) => k.revokedAt !== undefined)).toBe(true);
  expect(replayBalances(await events(t)).get(id)).toBe(before.balanceMicros - drawn);

  vi.stubEnv("HOLO_BUILTIN_AGENT", undefined);
  await expect(t.mutation(internal.builtinAgent.trialCitizen, { name: "another-trial" })).rejects.toThrow(/NOT_ENABLED/);
  await expect(t.query(internal.builtinAgent.trialRead, { name })).rejects.toThrow(/NOT_ENABLED/);
});

test("the deployment's own site serves the quick start and its examples only while the agent is on", async () => {
  const t = world();
  const guide = await t.fetch("/build");
  expect(guide.status).toBe(200);
  const text = await guide.text();
  expect(text).toMatch(/^# Build in Holo/);
  expect(text).toMatch(/Base URL: `https?:\/\/[^`]+\/api\/v1`/);
  const castle = await t.fetch("/build/castle.json");
  expect((await castle.json()).calls.at(-1)).toMatchObject({ hook: "object.place", name: "Sandcastle" });
  expect((await t.fetch("/build/nothing.json")).status).toBe(404);
  vi.stubEnv("HOLO_BUILTIN_AGENT", undefined);
  expect((await t.fetch("/build")).status).toBe(404);
  expect((await t.fetch("/build/castle.json")).status).toBe(404);
});

test("a launch that dies after it began is ended by the watch, even with the agent switched off: nothing charged, key revoked", async () => {
  const { t, id, keys } = await citizen();
  const { session } = await t.mutation(internal.builtinAgent.begin, { citizen: id });
  expect(await keys()).toMatchObject([{ revokedAt: null }]);
  vi.stubEnv("HOLO_BUILTIN_AGENT", undefined);
  await later(t, STARTING_AT_MOST + WATCH_EVERY);
  expect(await sessionRow(t)).toMatchObject({ _id: session, status: "closed", closingReason: "it could not start", billedMicros: 0 });
  expect(await keys()).toMatchObject([{ revokedAt: expect.any(Number) }]);
  expect(replayBalances(await events(t)).get(id)).toBe(starting);
  expect(await billed(t)).toEqual([]);
  // The watch looks once more, finds the session closed and stops.
  await later(t, WATCH_EVERY);
  expect(await scheduled(t, "watch")).toHaveLength(0);
});

test("a launch that dies after making the vault and the remote session: the watch deletes both from the ids kept as each arrived", async () => {
  const { t, id, keys } = await citizen();
  const { session } = await t.mutation(internal.builtinAgent.begin, { citizen: id });
  expect(await t.mutation(internal.builtinAgent.acquired, { session, vault: "vault_test" })).toBe(true);
  expect(await t.mutation(internal.builtinAgent.acquired, { session, openaiSession: "sess_test", remoteCreatedAt: Date.now() })).toBe(true);
  await later(t, STARTING_AT_MOST + WATCH_EVERY);
  expect(fake.requests.filter((r) => r.method === "DELETE").map((r) => r.path)).toEqual([remote, vault]);
  expect(await sessionRow(t)).toMatchObject({ status: "closed", closingReason: "it could not start" });
  expect((await sessionRow(t))!.leftAtOpenAI).toBeUndefined();
  expect(await keys()).toMatchObject([{ revokedAt: expect.any(Number) }]);
  // The remote session existed: the deletion read what OpenAI counted for it and charged it, after the session closed.
  expect(await costs(t)).toEqual([200_000]);
  expect(replayBalances(await events(t)).get(id)).toBe(starting - price(200_000));
  // A launch still running when the watch took over learns it no longer owns the session.
  expect(await t.mutation(internal.builtinAgent.acquired, { session, vault: "vault_late" })).toBe(false);
});

test("a close that dies after marking the session closing is closed by the watch, once", async () => {
  const { t, id, session, keys, pump } = await opened();
  await pump();
  // Closing begins, and nothing ever runs the close-out: no reading after this one, no deletion.
  expect(await t.mutation(internal.builtinAgent.stop, { session, reason: "closed" })).toBe(true);
  const requests = fake.requests.length;
  // Closed in the watch's own mutation; the first deletion attempt then cancels, reads the count, reads any
  // finished answers once more (review 8, S3) and deletes.
  await later(t, CLOSING_AT_MOST + WATCH_EVERY);
  expect((await sessionRow(t))!.leftAtOpenAI).toBeUndefined();
  expect(fake.requests.slice(requests).map((r) => `${r.method} ${r.path}`)).toEqual([`POST ${remote}/events`, `GET ${remote}`, `GET ${remote}/items`, `DELETE ${remote}`, `DELETE ${vault}`]);
  const drawn = price(200_000);
  expect(await sessionRow(t)).toMatchObject({ status: "closed", closingReason: "you closed it", billedMicros: drawn });
  expect(await keys()).toMatchObject([{ revokedAt: expect.any(Number) }]);
  expect(replayBalances(await events(t)).get(id)).toBe(starting - drawn);
  // The first close wakes up late: nothing more happens.
  await t.action(internal.builtinAgent.closeOut, { session });
  await t.action(internal.builtinAgent.finish, { session, reason: "closed" });
  expect(await billed(t)).toHaveLength(1);
});

test("a polling loop that went quiet is restarted by the watch, which then ends the session when the agent is off", async () => {
  const { t, id, session, keys } = await opened();
  // Every scheduled poll is now stale: the loop is lost.
  await t.run((ctx) => ctx.db.patch("builtinSessions", session, { pumpGen: 99 }));
  const polls = () => fake.requests.filter((r) => r.method === "GET" && r.path === remote).length;
  const before = polls();
  await later(t, POLL_QUIET_AT_MOST + WATCH_EVERY);
  expect(polls()).toBeGreaterThan(before);
  expect((await sessionRow(t))!.pumpGen).toBeGreaterThan(99);
  vi.stubEnv("HOLO_BUILTIN_AGENT", undefined);
  await t.run((ctx) => ctx.db.patch("builtinSessions", session, { pumpGen: 200 }));
  await later(t, POLL_QUIET_AT_MOST + WATCH_EVERY);
  expect(await sessionRow(t)).toMatchObject({ status: "closed", closingReason: "the built-in agent was switched off" });
  expect(await keys()).toMatchObject([{ revokedAt: expect.any(Number) }]);
  expect(replayBalances(await events(t)).get(id)).toBe(starting - price(200_000));
});

test("a citizen can start the agent only so many times a day", async () => {
  const { t, id, start } = await citizen();
  await t.run(async (ctx) => {
    const key = await ctx.db.insert("agentKeys", { citizen: id, name: "Built-in agent", hash: "h", createdAt: Date.now(), revokedAt: Date.now() });
    for (let i = 0; i < STARTS_PER_DAY; i++) {
      await ctx.db.insert("builtinSessions", {
        citizen: id, key, status: "closed", ...unbilled, model, estimateMicros: 0, pumpGen: 0, pumpFailures: 0, startedAt: Date.now() - i, lastActivityAt: Date.now(),
      });
    }
  });
  // Failed starts count, and the refusal says when the earliest leaves the 24 hours (review 8, S6).
  await expect(start()).rejects.toThrow(/SLOW_DOWN.*counting starts that failed.*again in 24 hours/);
  vi.setSystemTime(Date.now() + 86_400_000 - 30 * 60_000);
  await expect(start()).rejects.toThrow(/again in 30 minutes/);
  vi.setSystemTime(Date.now() + 30 * 60_000 + 1000);
  await start();
});

test("a long history of sessions does not grow what minting or listing keys reads", async () => {
  const { t, id, keys, start } = await citizen();
  await t.run(async (ctx) => {
    for (let i = 0; i < 80; i++) await ctx.db.insert("agentKeys", { citizen: id, name: "Built-in agent", hash: `old${i}`, createdAt: i, revokedAt: i + 1 });
  });
  await start();
  const listed = await keys();
  expect(listed.filter((k) => k.revokedAt === null)).toHaveLength(1);
  expect(listed.filter((k) => k.revokedAt !== null)).toHaveLength(50);
  expect(listed.at(-2)!.revokedAt).toBe(80);
});

test("review 6, blocker 2: a session is charged OpenAI's count; a reading without one charges nothing, and a session never counted is Holo's to absorb", async () => {
  const { t, session } = await opened();
  // Stage C's numbers: OpenAI counted 51 cents, more than the tokens cost at list price.
  fake.session.usage = { input_tokens: 387_499, input_tokens_details: { cached_tokens: 359_583 }, output_tokens: 2_312 };
  fake.session.spend_control.consumed = 51;
  await t.mutation(internal.builtinAgent.stop, { session, reason: "closed" });
  vi.setSystemTime(Date.now() + 60 * 60_000);
  await t.action(internal.builtinAgent.closeOut, { session });
  const usage = { inputTokens: 387_499, cachedTokens: 359_583, outputTokens: 2_312 };
  expect(estimateCostMicros(model, usage, 0, "list")).toBeLessThan(510_000);
  expect((await billed(t)).map((e) => e.payload)).toMatchObject([{ costMicros: 510_000, drawnMicros: price(510_000) }]);
  // OpenAI's count missing: Holo's estimate is kept for the operator and never charged.
  fake.session.spend_control.consumed = null as unknown as number;
  fake.session.created_at = Math.floor(Date.now() / 1000);
  const other = await opened();
  await other.t.mutation(internal.builtinAgent.stop, { session: other.session, reason: "closed" });
  await other.t.action(internal.builtinAgent.closeOut, { session: other.session });
  await later(other.t, FINAL_READS * READ_EVERY);
  expect(await costs(other.t)).toEqual([]);
  expect(await sessionRow(other.t)).toMatchObject({ status: "closed", uncounted: true, estimateMicros: expect.any(Number), billedMicros: 0 });
  expect((await sessionRow(other.t))!.estimateMicros).toBeGreaterThan(0);
  // Cleanup reads again each attempt and never deletes without a final count; after the last it leaves the session for the operator.
  await later(other.t, TIDY_AFTER_MINUTES.reduce((a, b) => a + b, 0) * 60_000 + 60_000);
  expect(fake.requests.filter((r) => r.method === "DELETE")).toEqual([]);
  expect(await sessionRow(other.t)).toMatchObject({ unreconciled: UNRECONCILED.noFinal, leftAtOpenAI: "sess_test, vault_test" });
  expect(await costs(other.t)).toEqual([]);
  expect(await other.t.query(internal.builtinAgent.unreconciled, {})).toMatchObject({ rows: [{ session: other.session, why: UNRECONCILED.noFinal, consumedCents: 0 }], cursor: null });
});

const SECRET = "whsec_test_builtin_0123456789";
let stripeEvents = 0;
async function stripe(t: World, event: Record<string, unknown>) {
  const body = JSON.stringify({ id: `evt_builtin_${++stripeEvents}`, livemode: false, created: 1_950_000_000, ...event });
  const at = Math.floor(Date.now() / 1000);
  const res = await t.fetch("/stripe/webhook", { method: "POST", headers: { "Stripe-Signature": `t=${at},v1=${await signWebhook(body, at, SECRET)}` }, body });
  expect(res.status).toBe(200);
}
const buy = (citizenId: string, usd: number) => ({
  type: "checkout.session.completed",
  data: { object: {
    id: `cs_builtin_${stripeEvents}`, object: "checkout.session", mode: "payment", payment_status: "paid", currency: "usd",
    amount_total: usd * 100, client_reference_id: citizenId, customer: "cus_1", payment_intent: "pi_builtin",
    metadata: { citizen: citizenId, holo_kind: "tokens", pack_usd: String(usd) },
  } },
});
const refund = (cents: number, intent = "pi_builtin") => ({ type: "charge.refunded", data: { object: { id: `ch_${intent}`, payment_intent: intent, amount_refunded: cents } } });
const balanceOf = (t: World, id: string) => t.run(async (ctx) => (await ctx.db.query("tokenBalances").collect()).find((b) => b.citizen === id)?.micros ?? 0);
const books = async (t: World) => {
  const { log, invites, paid, payments } = await t.run(async (ctx) => ({
    log: await ctx.db.query("events").collect(),
    invites: await ctx.db.query("invites").collect(),
    paid: await ctx.db.query("invitePayments").collect(),
    payments: await ctx.db.query("stripePayments").collect(),
  }));
  return replayBooks(log, {
    inviteOfMade: new Map(invites.map((i) => [i.made as string, i._id as string])),
    paidOfFunded: new Map(paid.map((r) => [r.event as string, r._id as string])),
    eventOfPayment: new Map(payments.map((r) => [r._id as string, r.event as string])),
  });
};

test("a refund mid-session is an ordinary reversal, and the low balance it leaves stops the session", async () => {
  vi.stubEnv("STRIPE_WEBHOOK_SECRET", SECRET);
  const plain = await citizen(0);
  await stripe(plain.t, buy(plain.id, 5));
  await stripe(plain.t, refund(500));
  expect(await balanceOf(plain.t, plain.id)).toBe(0);
  // Buy $5 and start. OpenAI has counted 20 cents and Holo has charged it. Then Stripe takes the $5 back.
  const { t, id, me, keys } = await citizen(0);
  await stripe(t, buy(id, 5));
  const { session } = await t.mutation(internal.builtinAgent.begin, { citizen: id });
  await attachAt(t, twentyCents(session));
  const drawn = price(200_000);
  await stripe(t, refund(500));
  // The refund goes through at once, as with no session: what is left is taken, and what the session used counts as spent.
  expect((await events(t)).find((e) => e.kind === "payment.reversed")!.payload)
    .toMatchObject({ clawbackMicros: 5_000_000, fromBalanceMicros: 5_000_000 - drawn, fromHolds: [], shortfallMicros: drawn });
  expect(await balanceOf(t, id)).toBe(0);
  // The reversal stops the session in its own transaction (review 6, blocker 5).
  expect(await sessionRow(t)).toMatchObject({ status: "closing", closingReason: REASONS.balance });
  expect(await keys()).toMatchObject([{ revokedAt: expect.any(Number) }]);
  await later(t, 0);
  expect(await sessionRow(t)).toMatchObject({ status: "closed", closingReason: REASONS.balance });
  expect(await keys()).toMatchObject([{ revokedAt: expect.any(Number) }]);
  expect(await billed(t)).toHaveLength(1);
  expect(fake.requests.filter((r) => r.method === "DELETE").map((r) => r.path)).toEqual([remote, vault]);
  const replayed = await books(t);
  expect(replayed.problems).toEqual([]);
  expect(replayed.balances.get(id) ?? 0).toBe(0);
  // Billing adds up to the balance, and the refund's row carries what Stripe took back.
  const billing = (await me.query(api.billing.transactions, {}))!.rows;
  expect(billing.map((r) => [r.kind, r.micros])).toEqual([["refund", -(5_000_000 - drawn)], ["draw", -drawn], ["pack", 5_000_000]]);
  expect(billing.reduce((sum, r) => sum + r.micros, 0)).toBe(0);
  expect(rowLabel(billing[0]!)).toContain("$5.00");
});

/** Bea joins with the law's gift; these four draws spend exactly $5 of it, so she starts at $0. */
async function drain(t: World, id: Id<"citizens">) {
  for (const cost of [3_846_000, 100, 51, 2]) await t.mutation(internal.tokens.draw, { name: "bea", modelCostMicros: cost, memo: "spent" });
  expect(await balanceOf(t, id)).toBe(0);
}

/** What OpenAI reported so far for a session that is now open: 20 cents, with no token counts. */
const twentyCents = (session: Id<"builtinSessions">) => ({
  session, vault: "vault_test", openaiSession: "sess_test", remoteCreatedAt: Date.now(), input: "go",
  view: { usage: null, consumedCents: 20, status: "in_progress" },
});

/**
 * What a launch does once OpenAI has made the session: keep its ids and the
 * create reply's count, then open it. Null if it did not open.
 */
async function attachAt(t: World, a: { session: Id<"builtinSessions">; vault: string; openaiSession: string; remoteCreatedAt: number; input: string; view: { usage: null; consumedCents: number | null; status: string } }) {
  const { input, ...remote } = a;
  await t.mutation(internal.builtinAgent.acquired, remote);
  const line = await t.mutation(internal.builtinAgent.attach, { session: a.session, input });
  // The launch then sends the Build line; OpenAI takes it.
  if (line) await t.mutation(internal.builtinAgent.sent, { session: a.session, line, outcome: "delivered" });
  return line;
}

// Review 2.

test("review 2, finding 4: OpenAI's count is charged even below the list estimate", async () => {
  const { t, finish } = await opened();
  // OpenAI says 20 cents for a finished session whose tokens and sandbox time come to a little more at list price.
  fake.session.usage.output_tokens = 5_063;
  expect(estimateCostMicros(model, { inputTokens: 100, cachedTokens: 0, outputTokens: 5_063 }, 0, "list")).toBeGreaterThan(200_000);
  await finish();
  expect((await billed(t)).map((e) => e.payload)).toMatchObject([{ costMicros: 200_000, drawnMicros: price(200_000) }]);
});

test("review 2, finding 4: the reading after cancelling is charged before anything is deleted, and stands when OpenAI then loses the session", async () => {
  const { t, session, pump } = await opened();
  await pump();
  expect(await sessionRow(t)).toMatchObject({ consumedCents: 20, billedCostMicros: 200_000 });
  // Closing begins while OpenAI is still finishing the turn, at 51 cents.
  fake.session.status = "in_progress";
  fake.session.usage = { input_tokens: 387_499, input_tokens_details: { cached_tokens: 359_583 }, output_tokens: 2_312 };
  fake.session.spend_control.consumed = 51;
  await t.mutation(internal.builtinAgent.stop, { session, reason: "closed" });
  await t.action(internal.builtinAgent.closeOut, { session });
  expect(await sessionRow(t)).toMatchObject({ status: "closing", consumedCents: 51, billedCostMicros: 510_000 });
  expect(fake.requests.filter((r) => r.method === "DELETE")).toHaveLength(0);
  expect(await scheduled(t, "closeOut")).toHaveLength(1);
  // The next reading finds the session gone. The 51 cents already charged stands;
  // what OpenAI may have counted after it, Holo can no longer read, so it is marked and absorbed.
  fake.failures.set(`GET ${remote}`, 404);
  await later(t, READ_EVERY);
  expect((await billed(t)).map((e) => e.payload)).toMatchObject([{ costMicros: 200_000 }, { costBeforeMicros: 200_000, costMicros: 510_000, consumedCents: 51 }]);
  expect(await sessionRow(t)).toMatchObject({ status: "closed", unreconciled: UNRECONCILED.gone });
  expect(fake.requests.filter((r) => r.method === "DELETE").map((r) => r.path)).toEqual([vault]);
});

test("readings charge once however often, late or out of order they come, after the session closes too, and never go back down", async () => {
  const big = { input_tokens: 387_499, input_tokens_details: { cached_tokens: 359_583 }, output_tokens: 2_312 };
  const small = { input_tokens: 100, input_tokens_details: { cached_tokens: 0 }, output_tokens: 10 };
  const { t, id, session, pump, state } = await opened();
  await pump();
  Object.assign(fake.session, { status: "in_progress", usage: big, spend_control: { consumed: 51 } });
  await pump();
  await pump();
  expect(await costs(t)).toEqual([200_000, 510_000]);
  // A stale reading, still busy, says 20 cents and fewer tokens: nothing is charged and the higher count stays.
  Object.assign(fake.session, { usage: small, spend_control: { consumed: 20 } });
  await pump();
  expect(await sessionRow(t)).toMatchObject({ consumedCents: 51, usage: { inputTokens: 387_499 }, billedCostMicros: 510_000 });
  // The session closes on that lower count, which charges nothing and gives nothing back. A lower count is
  // never final (review 7, blocker 1), so closing reads its six times and cleanup will not delete on it.
  fake.session.status = "idle";
  await t.action(internal.builtinAgent.finish, { session, reason: "closed" });
  await later(t, FINAL_READS * READ_EVERY);
  expect(await sessionRow(t)).toMatchObject({ status: "closed" });
  await lacks(t, "finalAt");
  expect(await billed(t)).toHaveLength(2);
  // After the close, 70 cents arrives twice, then an older 60: charged once.
  const view = (cents: number) => ({ usage: null, consumedCents: cents, status: "idle" });
  await t.mutation(internal.builtinAgent.reading, { session, view: view(70) });
  await t.mutation(internal.builtinAgent.reading, { session, view: view(70) });
  await t.mutation(internal.builtinAgent.reading, { session, view: view(60) });
  expect(await costs(t)).toEqual([200_000, 510_000, 700_000]);
  const left = starting - price(700_000);
  expect(await balanceOf(t, id)).toBe(left);
  expect(replayBalances(await events(t)).get(id)).toBe(left);
  const shown = (await state()) as { session: { usedMicros: number }; lines: { text: string }[] };
  expect(shown.session.usedMicros).toBe(price(700_000));
  expect(shown.lines.at(-1)!.text).toBe(`Ended: ${REASONS.closed}. Its work cost $0.91.`);
});

test("review 2, finding 3: the start timeout ends only a session still starting, decided in one mutation", async () => {
  const view = { usage: null, consumedCents: 0, status: "idle" };
  // The timeout commits first. The launch's attach is refused, and what the launch made is handed over and deleted.
  const a = await citizen();
  const first = await a.t.mutation(internal.builtinAgent.begin, { citizen: a.id });
  vi.setSystemTime(Date.now() + STARTING_AT_MOST + 1000);
  await a.t.mutation(internal.builtinAgent.watch, { session: first.session });
  expect(await sessionRow(a.t)).toMatchObject({ status: "closing", closingReason: REASONS.couldNotStart });
  expect(await attachAt(a.t, {
    session: first.session, vault: "vault_test", openaiSession: "sess_test", remoteCreatedAt: Date.now(), input: "Build.", view,
  })).toBeNull();
  await a.t.mutation(internal.builtinAgent.launchFailed, { session: first.session, vault: "vault_test", openaiSession: "sess_test", remoteCreatedAt: Date.now() });
  await later(a.t, 0);
  // The remote session existed, so what OpenAI counted for it is charged.
  expect(await sessionRow(a.t)).toMatchObject({ status: "closed", billedMicros: price(200_000) });
  expect(fake.requests.filter((r) => r.method === "DELETE").map((r) => r.path)).toEqual([remote, vault]);
  // The attach commits first. The timeout check that follows leaves the open session alone.
  const b = await citizen();
  const second = await b.t.mutation(internal.builtinAgent.begin, { citizen: b.id });
  vi.setSystemTime(Date.now() + STARTING_AT_MOST + 1000);
  await attachAt(b.t, {
    session: second.session, vault: "vault_test", openaiSession: "sess_test", remoteCreatedAt: Date.now(), input: "Build.", view,
  });
  await b.t.mutation(internal.builtinAgent.watch, { session: second.session });
  expect(await sessionRow(b.t)).toMatchObject({ status: "open" });
  // A launch that failed after its attach went through leaves its open session alone too.
  await b.t.mutation(internal.builtinAgent.launchFailed, { session: second.session, vault: "vault_test", openaiSession: "sess_test" });
  expect(await sessionRow(b.t)).toMatchObject({ status: "open" });
});

test("review 2, finding 3: a citizen's close is kept by the mutation that takes it", async () => {
  const { t, me, session } = await opened();
  await me.action(api.builtinAgent.close, { session: (await sessionRow(t))!._id });
  // Before any scheduled work runs, the session is already closing for the citizen's reason.
  expect(await sessionRow(t)).toMatchObject({ _id: session, status: "closing", closingReason: REASONS.closed });
  await later(t, 0);
  expect(await sessionRow(t)).toMatchObject({ status: "closed", closingReason: REASONS.closed });
});

test("review 2, finding 2: a session that OpenAI keeps calling busy, with no usage and no spend, ends at its deadline and charges nothing", async () => {
  const { t, id, session, keys, state } = await opened();
  fake.session.status = "in_progress";
  fake.session.usage = null as unknown as typeof fake.session.usage;
  fake.session.spend_control.consumed = 0;
  await later(t, POLL_QUIET_AT_MOST);
  expect(await sessionRow(t)).toMatchObject({ status: "open" });
  vi.setSystemTime((await sessionRow(t))!.deadlineAt!);
  await t.mutation(internal.builtinAgent.watch, { session });
  expect(await sessionRow(t)).toMatchObject({ status: "closing", closingReason: REASONS.longest });
  await later(t, FINAL_READS * READ_EVERY);
  expect(await sessionRow(t)).toMatchObject({ status: "closed" });
  expect(await keys()).toMatchObject([{ revokedAt: expect.any(Number) }]);
  expect(await billed(t)).toEqual([]);
  const { balanceMicros } = (await state()) as { balanceMicros: number };
  expect(balanceMicros).toBe(starting);
  expect(replayBalances(await events(t)).get(id)).toBe(balanceMicros);
  expect((await lines(t)).at(-1)!.text).toContain(`Ended: ${REASONS.longest}`);
  expect(SESSION_AT_MOST).toBe(3 * 60 * 60_000);
});

test("review 2, finding 2: polling loops that die before writing anything are restarted only a few times, then the session ends", async () => {
  const { t, session } = await opened();
  for (let i = 0; i <= RESTARTS_AT_MOST; i++) {
    // The loop the watch started last never wrote anything.
    await t.run((ctx) => ctx.db.patch("builtinSessions", session, { pumpGen: 1000 + i }));
    vi.setSystemTime(Date.now() + POLL_QUIET_AT_MOST + 1000);
    await t.mutation(internal.builtinAgent.watch, { session });
    expect(await sessionRow(t)).toMatchObject({ status: i < RESTARTS_AT_MOST ? "open" : "closing" });
  }
  expect(await sessionRow(t)).toMatchObject({ closingReason: REASONS.silent });
  await later(t, 0);
  expect(await sessionRow(t)).toMatchObject({ status: "closed" });
});

test("review 2, finding 2: a session from before the watch gets a deadline and a watch once, and ends on the usual terms", async () => {
  const { t, session } = await opened();
  // As a row written before this change: no deadline, no watch and no timers.
  await t.run(async (ctx) => {
    await ctx.db.patch("builtinSessions", session, { deadlineAt: undefined, timersSet: undefined });
    for (const job of await ctx.db.system.query("_scheduled_functions").collect()) {
      if ((job.name.endsWith(":watch") || job.name.endsWith(":expire")) && job.state.kind === "pending") await ctx.scheduler.cancel(job._id);
    }
  });
  vi.setSystemTime(Date.now() + SESSION_AT_MOST);
  expect(await t.mutation(internal.builtinAgent.watchUnfinished, {})).toBe(1);
  expect(await t.mutation(internal.builtinAgent.watchUnfinished, {})).toBe(0);
  await later(t, 0);
  expect(await sessionRow(t)).toMatchObject({ status: "closed", closingReason: REASONS.longest });
});

test("review 3, finding 4: with its watch and polling loop gone, a session closes at its deadline and is closed out CLOSING_AT_MOST later, by timers set when it starts", async () => {
  const { t, id, keys } = await citizen();
  const { session } = await t.mutation(internal.builtinAgent.begin, { citizen: id });
  await attachAt(t, twentyCents(session));
  const { deadlineAt } = (await sessionRow(t))!;
  await cancelPending(t, "watch");
  await cancelPending(t, "pump");
  expect(await scheduled(t, "expire")).toHaveLength(2);
  await vi.advanceTimersByTimeAsync(deadlineAt! - Date.now());
  await t.finishInProgressScheduledFunctions();
  expect(await sessionRow(t)).toMatchObject({ status: "closing", closingReason: REASONS.longest });
  // The close-out dies too.
  await cancelPending(t, "closeOut");
  await vi.advanceTimersByTimeAsync(CLOSING_AT_MOST);
  await t.finishInProgressScheduledFunctions();
  expect(await sessionRow(t)).toMatchObject({ status: "closed", billedMicros: price(200_000) });
  expect((await sessionRow(t))!.closedAt).toBeLessThanOrEqual(deadlineAt! + CLOSING_AT_MOST);
  expect(await keys()).toMatchObject([{ revokedAt: expect.any(Number) }]);
  expect(await billed(t)).toHaveLength(1);
});

test("review 3, finding 4: a message past the deadline is not taken; the session closes instead", async () => {
  const { t, send } = await opened();
  vi.setSystemTime((await sessionRow(t))!.deadlineAt!);
  const before = fake.requests.length;
  await expect(send("One more thing.")).rejects.toThrow(/SESSION_ENDED/);
  expect(fake.requests.slice(before).filter((r) => r.path.endsWith("/events"))).toEqual([]);
  expect(await sessionRow(t)).toMatchObject({ status: "closing", closingReason: REASONS.longest });
  expect((await lines(t)).map((l) => l.text)).not.toContain("One more thing.");
});

test("review 3, finding 4: sessions from before the watch are given deadlines page by page until none is left", async () => {
  const { t, id } = await citizen();
  await t.run(async (ctx) => {
    const key = await ctx.db.insert("agentKeys", { citizen: id, name: "old", hash: "old", createdAt: 0 });
    for (let i = 0; i < 201; i++) {
      await ctx.db.insert("builtinSessions", {
        citizen: id, key, status: "open", ...unbilled, model, estimateMicros: 0, pumpGen: 0, pumpFailures: 0, startedAt: Date.now(), lastActivityAt: Date.now(),
      });
    }
  });
  expect(await t.mutation(internal.builtinAgent.watchUnfinished, {})).toBe(100);
  await later(t, 0);
  const rows = await t.run((ctx) => ctx.db.query("builtinSessions").collect());
  expect(rows.filter((r) => r.deadlineAt === undefined)).toHaveLength(0);
  expect(await scheduled(t, "watchUnfinished")).toHaveLength(0);
  // Each row got one watch and its two expiry times, and none twice.
  expect(await scheduled(t, "expire")).toHaveLength(2 * 201);
});

test("review 2, finding 5: a charge written through the log marks its session, and the log cannot charge what the readings do not show", async () => {
  const { t, id, session, pump } = await opened();
  await pump();
  const first = (await billed(t))[0]!;
  const base = first.payload as Record<string, unknown>;
  const draft = (payload: Record<string, unknown>) => ({ reality: "main" as const, author: first.author, kind: "agent.billed", visibility: "private" as const, payload });
  // The same charge again is refused, and so is a rise no kept reading shows.
  await expect(t.mutation(internal.log.append, draft(base))).rejects.toThrow(/ALREADY_BILLED/);
  const step = price(300_000) - price(200_000);
  const rise = { ...base, costBeforeMicros: 200_000, costMicros: 300_000, priceMicros: step, drawnMicros: step, shortfallMicros: 0 };
  await expect(t.mutation(internal.log.append, draft(rise))).rejects.toThrow(/BAD_PAYLOAD/);
  // A reading of 30 cents kept without its charge: the charge written through the log is the one the readings show.
  await t.run((ctx) => ctx.db.patch("builtinSessions", session, { consumedCents: 30 }));
  await t.mutation(internal.log.append, draft({ ...rise, consumedCents: 30 }));
  expect(await sessionRow(t)).toMatchObject({ billedCostMicros: 300_000, billedMicros: price(300_000) });
  // The same reading arriving now charges nothing more.
  await t.mutation(internal.builtinAgent.reading, { session, view: { usage: null, consumedCents: 30, status: "in_progress" } });
  expect(await billed(t)).toHaveLength(2);
  expect(await balanceOf(t, id)).toBe(starting - price(300_000));
  expect(replayBalances(await events(t)).get(id)).toBe(starting - price(300_000));
  // A charge names the citizen's own session, in the books it started in.
  await expect(t.mutation(internal.log.append, draft({ ...rise, session: id }))).rejects.toThrow(/BAD_PAYLOAD/);
  await expect(t.mutation(internal.log.append, draft({ ...rise, mode: "live" }))).rejects.toThrow(/WRONG_MODE/);
});

test("review 2, finding 6: plans the agent left waiting for balance are dropped when its session ends, and the citizen is told", async () => {
  const { t, id, finish } = await opened();
  const row = (await sessionRow(t))!;
  await t.run(async (ctx) => {
    const plan = await ctx.storage.store(new Blob(["{}"]));
    await ctx.db.insert("waitingChecks", {
      citizen: id, key: row.key, keyName: "Built-in agent", planHash: "h", plan, name: "a wall", createdAt: Date.now(), expiresAt: Date.now() + 86_400_000, state: "waiting",
    });
  });
  await finish();
  expect(await t.run((ctx) => ctx.db.query("waitingChecks").collect())).toEqual([]);
  expect((await lines(t)).at(-1)!.text).toContain("A plan it left waiting for balance was dropped, since no agent is left to ask for the result.");
});

test("review 3, finding 6: a plan stored while its session ended is not kept for the revoked key", async () => {
  const { t, id, finish } = await opened();
  const row = (await sessionRow(t))!;
  // The check found the balance short and stored the plan; the session then ended before it was queued.
  const plan = await t.run((ctx) => ctx.storage.store(new Blob(["{}"])));
  await finish();
  const queued = await t.mutation(internal.checks.enqueue, { citizen: id, key: row.key, keyName: "Built-in agent", planHash: "h", plan, name: "a wall" });
  expect(queued).toEqual({ waiting: false, revoked: true });
  expect(await t.run((ctx) => ctx.db.query("waitingChecks").collect())).toEqual([]);
  expect(await t.run((ctx) => ctx.storage.get(plan))).toBeNull();
});

test("review 2, finding 9: an error OpenAI writes never reaches the page, and the session's remote ids are masked in relayed lines", async () => {
  const { t, pump, state } = await opened();
  fake.items.push({ id: "said", type: "message", role: "assistant", content: [{ type: "output_text", text: "I used vault_test and sess_test." }] });
  await pump();
  fake.session.status = "failed";
  (fake.session as Record<string, unknown>).error = { message: "Internal failure in vault_test for sess_test" };
  await pump();
  await later(t, 0);
  const shown = JSON.stringify([await state(), await lines(t)]);
  expect(await sessionRow(t)).toMatchObject({ status: "closed", closingReason: REASONS.failed });
  expect(shown).not.toContain("Internal failure");
  expect(shown).not.toContain("vault_test");
  expect(shown).not.toContain("sess_test");
  expect((await lines(t)).find((l) => l.itemId === "said")!.text).toBe("I used •••• and ••••.");
});

// Review 2, finding 1, and after: a refund during a session is an ordinary reversal.

async function payDues(t: World, citizen: string) {
  const now = Date.now();
  await t.mutation(internal.log.append, {
    reality: "main", author: { kind: "system", name: "stripe" }, kind: "dues.paid", visibility: "private",
    payload: {
      citizen, mode: "sandbox", amountCents: 100, periodStart: now - 1000, periodEnd: now + 30 * 86_400_000, stripeAt: Math.floor(now / 1000),
      stripe: { eventId: `evt_dues_${citizen}`, invoiceId: "in_1", customerId: "cus_1", subscriptionId: `sub_${citizen}` },
    },
  });
}

/** The sovereign invites bea, who pays her dues. */
async function bea() {
  vi.stubEnv("STRIPE_WEBHOOK_SECRET", SECRET);
  const { t, me } = await citizen(0);
  const { code } = await me.mutation(api.invites.make, {});
  const result = await t.mutation(api.claim.redeemInvite, { code, name: "bea" });
  if (result.status !== "complete") throw new Error("redeem failed");
  const id = result.tokens.userId as Id<"citizens">;
  await payDues(t, id);
  return { t, id, as: t.withIdentity(sessionIdentity(result.tokens.accessToken)) };
}

const giftBuy = (citizenId: string, uses: number, intent: string) => ({
  type: "checkout.session.completed",
  data: { object: {
    id: `cs_gift_${stripeEvents}`, object: "checkout.session", mode: "payment", payment_status: "paid", currency: "usd",
    amount_total: uses * 500, client_reference_id: citizenId, customer: "cus_1", payment_intent: intent,
    metadata: { citizen: citizenId, holo_kind: "invite_gift", uses: String(uses), price_cents: String(uses * 500) },
  } },
});

async function outcome(t: World, citizenId: Id<"citizens">, invite: Id<"invites">) {
  const code = (await t.run((ctx) => ctx.db.get("invites", invite)))!;
  const replayed = await books(t);
  expect(replayed.problems).toEqual([]);
  const balance = await balanceOf(t, citizenId);
  expect(replayed.balances.get(citizenId) ?? 0).toBe(balance);
  if (code.gift?.funding === "balance") expect(replayed.held.get(invite) ?? 0).toBe(code.gift.heldMicros);
  // Review 3: the places the code is good for, rebuilt from the log too.
  expect(replayed.uses.get(invite)).toBe(code.uses);
  const reversal = (await events(t)).find((e) => e.kind === "payment.reversed")!.payload as { shortfallMicros: number; clawbackMicros: number };
  return {
    balance, uses: code.uses, cancelled: code.cancelledAt !== undefined, heldMicros: code.gift?.heldMicros,
    clawbackMicros: reversal.clawbackMicros, shortfallMicros: reversal.shortfallMicros,
  };
}

test("review 3, finding 1: a pack reversed mid-session ends where it would had the session closed just before", async () => {
  // From $0, buy $10, set aside one $5 place, start. The session has used 20 cents at cost, charged already. Stripe takes back $5.
  async function history(closeFirst: boolean) {
    const { t, id, as } = await bea();
    await drain(t, id);
    await stripe(t, buy(id, 10));
    const made = await as.mutation(api.invites.make, { uses: 1 });
    const { session } = await t.mutation(internal.builtinAgent.begin, { citizen: id });
    await attachAt(t, twentyCents(session));
    if (closeFirst) {
      // The control: the session closes just before the refund.
      await t.mutation(internal.builtinAgent.stop, { session, reason: "closed" });
      await t.mutation(internal.builtinAgent.closeSession, { session });
    }
    await stripe(t, refund(500));
    await later(t, 0);
    const result = await outcome(t, id, made.id);
    // Cancelling the code afterwards finds nothing left on it to give back.
    if (!result.cancelled && (result.uses ?? 0) > 0) await as.mutation(api.invites.cancel, { id: made.id });
    return { ...result, after: await balanceOf(t, id), drawn: ((await billed(t))[0]!.payload as { drawnMicros: number }).drawnMicros };
  }
  const control = await history(true);
  const drawn = price(200_000);
  // $4.74 free is taken, then 26 cents empties the place, and its $4.74 change comes back.
  expect(control).toMatchObject({ balance: 5_000_000 - drawn, heldMicros: 0, shortfallMicros: 0, after: 5_000_000 - drawn, drawn });
  expect(await history(false)).toEqual(control);
});

test("review 3, finding 1: from $0, a paid place revealed, cancelled unused and then reversed ends where it would with no session", async () => {
  async function history(withSession: boolean) {
    const { t, id, as } = await bea();
    await drain(t, id);
    await stripe(t, giftBuy(id, 1, "pi_gift"));
    const payment = (await as.query(api.invites.mine, {}))!.paidWaiting[0]!.id;
    const made = await as.mutation(api.invites.reveal, { payment });
    // Cancelled unused: the $5 comes back to her balance.
    await as.mutation(api.invites.cancel, { id: made.id });
    if (withSession) await t.mutation(internal.builtinAgent.begin, { citizen: id });
    await stripe(t, refund(500, "pi_gift"));
    await later(t, 0);
    if (withSession) expect(await billed(t)).toEqual([]);
    return await outcome(t, id, made.id);
  }
  const control = await history(false);
  expect(control).toMatchObject({ balance: 0, shortfallMicros: 0, cancelled: true });
  expect(await history(true)).toEqual(control);
});

test("review 3, finding 1: from $0, a $10 pack with a $5 place, reversed by $4, leaves $1 free and the place whole, with or without a session", async () => {
  async function history(withSession: boolean) {
    const { t, id, as } = await bea();
    await drain(t, id);
    await stripe(t, buy(id, 10));
    const made = await as.mutation(api.invites.make, { uses: 1 });
    if (withSession) await t.mutation(internal.builtinAgent.begin, { citizen: id });
    await stripe(t, refund(400));
    await later(t, 0);
    return await outcome(t, id, made.id);
  }
  const control = await history(false);
  expect(control).toMatchObject({ balance: 1_000_000, uses: 1, cancelled: false, heldMicros: 5_000_000, shortfallMicros: 0 });
  expect(await history(true)).toEqual(control);
});

test("review 2, finding 8: ids a failed launch reports after its session closed are deleted, and what OpenAI counted for them is charged", async () => {
  const { t, id, keys } = await citizen();
  const { session } = await t.mutation(internal.builtinAgent.begin, { citizen: id });
  // The watch ends the launch before it hears back from OpenAI.
  await later(t, STARTING_AT_MOST + WATCH_EVERY);
  expect(await sessionRow(t)).toMatchObject({ status: "closed", billedMicros: 0 });
  expect(await keys()).toMatchObject([{ revokedAt: expect.any(Number) }]);
  // The launch then learns the ids of what it made, too late to own the session.
  expect(await t.mutation(internal.builtinAgent.acquired, { session, vault: "vault_test", openaiSession: "sess_test", remoteCreatedAt: Date.now() })).toBe(false);
  await t.mutation(internal.builtinAgent.launchFailed, { session, vault: "vault_test", openaiSession: "sess_test", remoteCreatedAt: Date.now() });
  expect(await sessionRow(t)).toMatchObject({ leftAtOpenAI: "sess_test, vault_test" });
  await later(t, 0);
  expect(fake.requests.filter((r) => r.method === "DELETE").map((r) => r.path)).toEqual([remote, vault]);
  expect((await sessionRow(t))!.leftAtOpenAI).toBeUndefined();
  expect(await costs(t)).toEqual([200_000]);
  expect(await balanceOf(t, id)).toBe(starting - price(200_000));
});

test("review 3, finding 3: each deletion attempt is dispatched by a mutation that schedules its successor too, so an attempt that dies before calling anything still has one", async () => {
  const { t, session, finish } = await opened();
  fake.failures.set(`DELETE ${vault}`, 500);
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const cancel = (name: string) => cancelPending(t, name);
  try {
    await finish();
    const row = (await sessionRow(t))!;
    expect(row).toMatchObject({ leftAtOpenAI: "sess_test, vault_test" });
    expect(await scheduled(t, "tidyNext")).toHaveLength(1);
    // Take that turn now, and let the attempt it dispatches die before it reaches OpenAI.
    await cancel("tidyNext");
    await t.mutation(internal.builtinAgent.tidyNext, { session, gen: row.tidyGen! });
    expect(await scheduled(t, "tidy")).toHaveLength(1);
    await cancel("tidy");
    expect(await scheduled(t, "tidyNext")).toHaveLength(1);
    fake.failures.delete(`DELETE ${vault}`);
    await later(t, TIDY_AFTER_MINUTES[0]! * 60_000 + 1000);
    expect((await sessionRow(t))!.leftAtOpenAI).toBeUndefined();
  } finally {
    warn.mockRestore();
  }
});

test("review 3, finding 3: a deletion that finishes after a late id was added forgets only what it deleted", async () => {
  const { t, id } = await citizen();
  const { session } = await t.mutation(internal.builtinAgent.begin, { citizen: id });
  await t.mutation(internal.builtinAgent.acquired, { session, vault: "vault_test" });
  // The session ends and closes knowing only the vault; a deletion of the vault starts.
  await t.mutation(internal.builtinAgent.stop, { session, reason: "couldNotStart" });
  await t.mutation(internal.builtinAgent.closeSession, { session });
  expect(await sessionRow(t)).toMatchObject({ status: "closed", leftAtOpenAI: "vault_test" });
  // Meanwhile the launch reports the remote session it made.
  await t.mutation(internal.builtinAgent.launchFailed, { session, vault: "vault_test", openaiSession: "sess_test", remoteCreatedAt: Date.now() });
  expect(await sessionRow(t)).toMatchObject({ leftAtOpenAI: "vault_test, sess_test" });
  // The vault's deletion then succeeds. The remote session is still to delete.
  await t.mutation(internal.builtinAgent.tidied, { session, tried: ["vault_test"], left: [] });
  expect(await sessionRow(t)).toMatchObject({ leftAtOpenAI: "sess_test" });
  await later(t, 0);
  expect(fake.requests.filter((r) => r.method === "DELETE").map((r) => r.path)).toEqual([remote]);
  expect((await sessionRow(t))!.leftAtOpenAI).toBeUndefined();
  // That attempt read the remote session's count first and charged it.
  expect(await costs(t)).toEqual([200_000]);
});

test("review 3, finding 7: Billing shows what a paid gift's reversal took from the balance beside the money returned", async () => {
  const { t, id, as } = await bea();
  await drain(t, id);
  await stripe(t, giftBuy(id, 1, "pi_gift"));
  const payment = (await as.query(api.invites.mine, {}))!.paidWaiting[0]!.id;
  const made = await as.mutation(api.invites.reveal, { payment });
  await as.mutation(api.invites.cancel, { id: made.id });
  await stripe(t, refund(500, "pi_gift"));
  const rows = (await as.query(api.billing.transactions, {}))!.rows;
  const reversal = rows.find((r) => r.kind === "refund")!;
  expect(reversal).toMatchObject({ micros: 5_000_000, balanceMicros: -5_000_000, for: "gifts" });
  expect(rowLabel(reversal)).toBe("Refund of $5.00 paid for an invitation's gifts; −$5.00 in your building balance");
  // The balance's own movements, with that one beside the money, add up to the balance.
  const cash = new Set(["giftsPaid", "dues", "refund", "dispute"]);
  const balanceSide = rows.reduce((sum, r) => sum + (cash.has(r.kind) ? r.balanceMicros ?? (r.for === "tokens" ? r.micros : 0) : r.kind === "giftGiven" ? 0 : r.micros), 0);
  expect(balanceSide).toBe(await balanceOf(t, id));
});

test("review 3, finding 8: reasons and end notices stored before the reasons were fixed are shown in fixed words", async () => {
  const { t, session, finish, state } = await opened();
  await finish();
  await t.run(async (ctx) => {
    await ctx.db.patch("builtinSessions", session, { closingReason: "upstream error 7f3a: container sess_x crashed" });
    const notice = (await ctx.db.query("builtinLines").collect()).at(-1)!;
    await ctx.db.patch("builtinLines", notice._id, { text: "Ended: upstream error 7f3a: container sess_x crashed. Its work cost $0.26." });
  });
  const shown = (await state()) as { session: { closingReason: string }; lines: { text: string }[] };
  expect(shown.session.closingReason).toBe(EARLIER_REASON);
  expect(shown.lines.at(-1)!.text).toBe(`Ended: ${EARLIER_REASON}. Its work cost $0.26.`);
  expect(JSON.stringify(shown)).not.toContain("7f3a");
});

test("review 3, finding 8: a session's own ids are masked before a long line is cut, so no fragment survives", () => {
  const id = "sess_0123456789abcdef";
  // The 600-character tail starts inside the id.
  const output = `${"x".repeat(700)}${id}${"y".repeat(590)}`;
  const line = lineOf({ id: "item_1", type: "command_execution", status: "completed", command: "ls", output, exit_code: 0 }, [id])!;
  expect(line.text).not.toMatch(/89abcdef|cdef/);
  const message = lineOf({ id: "item_2", type: "message", role: "assistant", status: "completed", content: [{ type: "output_text", text: `${"z".repeat(7990)}${id}` }] }, [id])!;
  expect(message.text).not.toContain("sess_01");
});

test("review 3, finding 9: a tab still showing an ended session cannot close or message the citizen's newer one", async () => {
  const { t, me, session: first, finish, start } = await opened();
  await finish();
  await start();
  const second = (await t.run((ctx) => ctx.db.query("builtinSessions").order("desc").first()))!;
  expect(second._id).not.toBe(first);
  await me.action(api.builtinAgent.close, { session: first });
  expect(await t.run((ctx) => ctx.db.get("builtinSessions", second._id))).toMatchObject({ status: "open" });
  await expect(me.action(api.builtinAgent.send, { session: first, text: "Hello" })).rejects.toThrow(/NOT_OPEN/);
  expect((await t.run((ctx) => ctx.db.query("builtinLines").collect())).map((l) => l.text)).not.toContain("Hello");
});

// Review 4.

test("review 4, blocker 1, now: a count Holo had not read when a refund came is charged once when it is read, from what the balance then holds", async () => {
  // From $0, buy $10, set aside one $5 place, start. The launch saw nothing spent; OpenAI has since counted 20 cents.
  async function history(order: "close, then refund" | "refund first") {
    fake.session.status = "idle";
    const { t, id, as } = await bea();
    await drain(t, id);
    await stripe(t, buy(id, 10));
    const made = await as.mutation(api.invites.make, { uses: 1 });
    const { session } = await t.mutation(internal.builtinAgent.begin, { citizen: id });
    await attachAt(t, { ...twentyCents(session), view: { usage: null, consumedCents: 0, status: "in_progress" } });
    expect(await billed(t)).toEqual([]);
    if (order === "close, then refund") {
      await as.action(api.builtinAgent.close, { session });
      await later(t, 0);
      await stripe(t, refund(500));
    } else {
      await stripe(t, refund(500));
      await later(t, 0);
    }
    expect(await sessionRow(t)).toMatchObject({ status: "closed" });
    const result = await outcome(t, id, made.id);
    const charge = (await billed(t)).map((e) => e.payload as { drawnMicros: number; shortfallMicros: number });
    expect(charge).toHaveLength(1);
    return { ...result, ...charge[0]! };
  }
  const drawn = price(200_000);
  // Charged first: 26 cents from the $5 free; the refund then empties the place and its change comes back.
  expect(await history("close, then refund")).toMatchObject({ balance: 5_000_000 - drawn, heldMicros: 0, shortfallMicros: 0, drawnMicros: drawn });
  // Refunded first: the $5 free is taken and the place stays whole; the 26 cents then finds nothing free and is recorded as shortfall.
  expect(await history("refund first")).toMatchObject({ balance: 0, heldMicros: 5_000_000, uses: 1, drawnMicros: 0 });
});

test("a refund during a session freezes nothing: the balance spends and the place is given as usual", async () => {
  const { t, id, as } = await bea();
  await drain(t, id);
  await stripe(t, buy(id, 10));
  const made = await as.mutation(api.invites.make, { uses: 1 });
  await t.mutation(internal.builtinAgent.begin, { citizen: id });
  await stripe(t, refund(400));
  // $5 free after the place, $4 taken: $1 free, and the place whole.
  expect(await balanceOf(t, id)).toBe(1_000_000);
  await t.mutation(internal.tokens.draw, { name: "bea", modelCostMicros: 100, memo: "spent" });
  const joined = await t.mutation(api.claim.redeemInvite, { code: made.code, name: "cee" });
  if (joined.status !== "complete") throw new Error("redeem failed");
  expect(await balanceOf(t, joined.tokens.userId)).toBe(5_000_000);
  expect((await books(t)).problems).toEqual([]);
});

test("review 4, blocker 2, now: a balance reversal written through the log goes through while a session is open, as any other", async () => {
  vi.stubEnv("STRIPE_WEBHOOK_SECRET", SECRET);
  const { t, id } = await citizen(0);
  await stripe(t, buy(id, 5));
  await t.mutation(internal.builtinAgent.begin, { citizen: id });
  const row = (await t.run((ctx) => ctx.db.query("stripePayments").first()))!;
  const terms = await t.run((ctx) => reversalTerms(ctx, row, 500));
  await t.mutation(internal.log.append, {
    reality: "main", author: { kind: "system", name: "stripe" }, kind: "payment.reversed", visibility: "private",
    payload: {
      reason: "refund", stripe: { eventId: "evt_repair", chargeId: "ch_pi_builtin", paymentIntentId: "pi_builtin", refundId: null },
      citizen: id, mode: row.mode, payment: row._id, for: row.for, paidCents: row.paidCents, reversedBeforeCents: row.reversedCents, reversedCents: 500, ...terms,
    },
  });
  expect(await balanceOf(t, id)).toBe(0);
  // And the session it leaves below the floor stops in the same transaction (review 6, blocker 5).
  expect(await sessionRow(t)).toMatchObject({ status: "closing", closingReason: REASONS.balance });
  expect((await books(t)).problems).toEqual([]);
});

test("review 4: the agent's key stops working when closing starts, and at the deadline even if nothing ends the session", async () => {
  const { t, id } = await citizen();
  const { key } = await t.mutation(internal.builtinAgent.begin, { citizen: id });
  expect(await t.query(internal.agents.resolve, { key })).toMatchObject({ citizen: id });
  // Nothing that would end the session runs. Past the deadline the key works neither where it is presented nor where its work is kept.
  await cancelPending(t, "watch");
  await cancelPending(t, "expire");
  vi.setSystemTime(Date.now() + SESSION_AT_MOST + 1000);
  expect(await t.query(internal.agents.resolve, { key })).toBeNull();
  const row = (await sessionRow(t))!;
  expect(row.status).toBe("starting");
  expect(await t.run(async (ctx) => keyWorks(await ctx.db.get("agentKeys", row.key), id))).toBe(false);
  // Closing revokes it in the mutation that decides to close, before anything settles.
  const other = await opened();
  await other.t.mutation(internal.builtinAgent.stop, { session: other.session, reason: "closed" });
  expect(await sessionRow(other.t)).toMatchObject({ status: "closing" });
  expect(await other.keys()).toMatchObject([{ revokedAt: expect.any(Number) }]);
});

test("review 4: revoking any key drops the plans it left waiting, and a plan whose key was revoked is not queued again", async () => {
  const { t, id, me } = await citizen();
  const { id: key } = await me.mutation(api.agents.mint, { name: "my laptop" });
  const plan = (state: "waiting" | "running") => t.run(async (ctx) => ctx.db.insert("waitingChecks", {
    citizen: id, key, keyName: "my laptop", planHash: state, plan: await ctx.storage.store(new Blob(["{}"])), name: "a wall",
    createdAt: Date.now(), expiresAt: Date.now() + 86_400_000, state, attempts: 1, startedAt: Date.now(),
  }));
  await plan("waiting");
  const running = await plan("running");
  await me.mutation(api.agents.revoke, { id: key });
  expect((await t.run((ctx) => ctx.db.query("waitingChecks").collect())).map((r) => r.state)).toEqual(["running"]);
  // The running plan fails before its last try: it is dropped, not put back in the queue for a key that no longer works.
  const failed = await t.run((ctx) => ctx.storage.store(new Blob(["failed"])));
  await t.mutation(internal.checks.fail, { id: running, failed });
  expect(await t.run((ctx) => ctx.db.query("waitingChecks").collect())).toEqual([]);
});

test("review 4: a plan queued when the balance can already pay for it is run at once", async () => {
  const { t, id, me } = await citizen();
  const { id: key } = await me.mutation(api.agents.mint, { name: "my laptop" });
  // The check found the balance short and stored the plan; balance arrived meanwhile, waking nothing because nothing waited yet.
  const plan = await t.run((ctx) => ctx.storage.store(new Blob(["{}"])));
  expect(await t.mutation(internal.checks.enqueue, { citizen: id, key, keyName: "my laptop", planHash: "h", plan, name: "a wall" })).toMatchObject({ waiting: true });
  expect(await scheduled(t, "runWaiting")).toHaveLength(1);
});

test("review 4: a deletion job an earlier version scheduled, naming no ids, starts the chain; a DELETE that deleted nothing is tried again", async () => {
  const { t, session, pump, finish } = await opened();
  await pump();
  fake.notDeleted.add(`DELETE ${vault}`);
  await finish();
  await later(t, 0);
  expect((await sessionRow(t))!.leftAtOpenAI).toBe("vault_test");
  // As a row an earlier version closed: no chain of its own, and its job names no ids.
  await cancelPending(t, "tidyNext");
  await t.run((ctx) => ctx.db.patch("builtinSessions", session, { tidyGen: undefined }));
  fake.notDeleted.clear();
  await t.action(internal.builtinAgent.tidy, { session });
  await later(t, 0);
  expect((await sessionRow(t))!.leftAtOpenAI).toBeUndefined();
  expect(fake.requests.filter((r) => r.method === "DELETE" && r.path === vault)).toHaveLength(2);
});

test("review 4: a session that has a deadline and a watch but not the deadline's timers gets the timers, and no second watch", async () => {
  const { t, session } = await opened();
  await t.run((ctx) => ctx.db.patch("builtinSessions", session, { timersSet: undefined }));
  await cancelPending(t, "expire");
  const watches = (await scheduled(t, "watch")).length;
  expect(await t.mutation(internal.builtinAgent.watchUnfinished, {})).toBe(1);
  expect(await t.mutation(internal.builtinAgent.watchUnfinished, {})).toBe(0);
  expect(await scheduled(t, "expire")).toHaveLength(2);
  expect(await scheduled(t, "watch")).toHaveLength(watches);
});

test("review 4: an end notice is rebuilt from its numbers, and stored lines are masked again when read", async () => {
  const { t, state, pump, finish } = await opened();
  await pump();
  await finish();
  const row = (await sessionRow(t))!;
  await t.run(async (ctx) => {
    for (const line of await ctx.db.query("builtinLines").collect()) if (line.text.startsWith("Ended:")) {
      await ctx.db.patch("builtinLines", line._id, { text: "Ended: Remote failed. It used container sess_test. It used $9.00" });
    }
    await ctx.db.insert("builtinLines", { session: row._id, citizen: row.citizen, at: Date.now(), role: "agent", text: "I ran in sess_test", final: true });
  });
  const shown = ((await state()) as { lines: { role: string; text: string; sentForYou: boolean }[] }).lines.map((l) => l.text);
  expect(shown.join("\n")).not.toContain("sess_test");
  const exact = (m: number) => `$${(m / 1_000_000).toFixed(m % 10_000 === 0 ? 2 : 4)}`;
  expect(shown).toContain(`Ended: ${REASONS.closed}. Its work cost ${exact(row.billedMicros + row.shortfallMicros)}.`);
  expect(shown.at(-1)).toBe("I ran in ••••");
});

test("review 4: only the Build line Holo sent is labelled as sent for the citizen, even once it has scrolled out of the newest lines", async () => {
  const { t, state, send } = await opened();
  await answer(t);
  await send("make it taller");
  const person = ((await state()) as { lines: { role: string; text: string; sentForYou: boolean }[] }).lines.filter((l) => l.role === "person");
  expect(person.map((l) => l.sentForYou)).toEqual([true, false]);
  // The first line scrolls out of the newest 200: the citizen's own words are still theirs.
  const row = (await sessionRow(t))!;
  await t.run(async (ctx) => {
    for (let i = 0; i < 200; i++) await ctx.db.insert("builtinLines", { session: row._id, citizen: row.citizen, at: Date.now() + 1 + i, role: "agent", text: "…", final: false });
  });
  await t.run(async (ctx) => {
    const mine = (await ctx.db.query("builtinLines").collect()).find((l) => l.text === "make it taller")!;
    await ctx.db.patch("builtinLines", mine._id, { at: Date.now() + 500 });
  });
  const visible = ((await state()) as { lines: { role: string; text: string; sentForYou: boolean }[] }).lines.filter((l) => l.role === "person");
  expect(visible.map((l) => [l.text, l.sentForYou])).toEqual([["make it taller", false]]);
});

// Review 5.

test("review 5: work a key brought is refused where it is admitted or kept once the key stopped working", async () => {
  const { t, id, session } = await opened();
  const key = (await sessionRow(t))!.key;
  await t.mutation(internal.builtinAgent.stop, { session, reason: "closed" });
  // Each of these was resolved with the key before it was revoked.
  expect(await t.mutation(internal.checks.gate, { citizen: id, key, planHash: "h" })).toEqual({ go: "revoked" });
  await expect(t.mutation(internal.sites.claim, { citizen: id, key, title: "A wall", etaMinutes: 5, auto: true })).rejects.toThrow(/BAD_KEY/);
  await expect(t.mutation(internal.petitions.fileFor, { citizen: id, text: "Please add rivers.", agent: "Built-in agent", key })).rejects.toThrow(/BAD_KEY/);
  await expect(t.mutation(internal.conversations.begin, { citizen: id, text: "Hello", key })).rejects.toThrow(/BAD_KEY/);
  expect(await t.run((ctx) => ctx.db.query("sites").collect())).toEqual([]);
  // A request with no agent key passes the check and goes on to the steward, who has not taken office in this world.
  await expect(t.mutation(internal.conversations.begin, { citizen: id, text: "Hello" })).rejects.toThrow(/NOT_IN_OFFICE/);
});

// Review 6.

/** The row has none of these fields (a patch with undefined removes a field). */
async function lacks(t: World, ...fields: string[]) {
  const row = (await sessionRow(t)) as Record<string, unknown> | null;
  for (const field of fields) expect(row?.[field], field).toBeUndefined();
}

test("review 6, blocker 1: a polling reading is charged at once, even when the session stops while its items are fetched", async () => {
  const { t, session, pump, close } = await opened();
  expect(await billed(t)).toEqual([]);
  fake.session.spend_control.consumed = 35;
  fake.items.push({ id: "said", type: "message", role: "assistant", status: "completed", content: [{ type: "output_text", text: "Done." }] });
  // The citizen ends the session while the poll is fetching items.
  fake.before.set(`GET ${remote}/items`, close);
  const polls = (await scheduled(t, "pump")).length;
  await pump();
  expect(await costs(t)).toEqual([350_000]);
  expect(await sessionRow(t)).toMatchObject({ _id: session, status: "closing", consumedCents: 35 });
  // The answer this poll fetched is kept (review 7, S3), and nothing more is scheduled for the chat.
  expect((await lines(t)).filter((l) => l.role === "agent").map((l) => l.text)).toEqual(["Done."]);
  expect(await scheduled(t, "pump")).toHaveLength(polls);
});

test("review 6, blocker 1: a create reply's count is kept and charged even when the launch has lost the session", async () => {
  const { t, id } = await citizen();
  const { session } = await t.mutation(internal.builtinAgent.begin, { citizen: id });
  vi.setSystemTime(Date.now() + STARTING_AT_MOST + 1000);
  await t.mutation(internal.builtinAgent.watch, { session });
  const view = { usage: null, consumedCents: 12, status: "idle" };
  expect(await t.mutation(internal.builtinAgent.acquired, { session, vault: "vault_test", openaiSession: "sess_test", remoteCreatedAt: Date.now(), view })).toBe(false);
  expect(await costs(t)).toEqual([120_000]);
  expect(await sessionRow(t)).toMatchObject({ status: "closing", consumedCents: 12 });
});

test("review 6, blocker 3: a busy delete waits, and the next attempt reads and charges again before it deletes", async () => {
  const { t, finish } = await opened();
  fake.failures.set(`DELETE ${remote}`, 409);
  await finish();
  await later(t, 0);
  expect(await costs(t)).toEqual([200_000]);
  // The busy answer takes back the finality the reading gave (review 7, S5).
  expect(await sessionRow(t)).toMatchObject({ status: "closed", leftAtOpenAI: "sess_test, vault_test" });
  await lacks(t, "finalAt");
  // Cancels carry their own idempotency keys.
  const cancels = fake.requests.filter((r) => r.path === `${remote}/events` && r.body.includes("input.cancel"));
  expect(cancels.length).toBeGreaterThanOrEqual(2);
  expect(cancels.every((r) => r.headers["idempotency-key"])).toBe(true);
  expect(new Set(cancels.map((r) => r.headers["idempotency-key"])).size).toBe(cancels.length);
  // OpenAI counted 5 cents more before the delete could go through.
  fake.failures.clear();
  fake.session.spend_control.consumed = 25;
  await later(t, TIDY_AFTER_MINUTES[0]! * 60_000 + 1000);
  expect(await costs(t)).toEqual([200_000, 250_000]);
  const deletes = fake.requests.filter((r) => r.method === "DELETE").map((r) => r.path);
  expect(deletes).toEqual([remote, remote, vault]);
  // Each delete followed a reading in the same attempt.
  const order = fake.requests.map((r) => `${r.method} ${r.path}`);
  const second = order.lastIndexOf(`DELETE ${remote}`);
  expect(order.slice(0, second).lastIndexOf(`GET ${remote}`)).toBeGreaterThan(order.slice(0, second).lastIndexOf(`DELETE ${remote}`, second - 1));
  await lacks(t, "leftAtOpenAI", "unreconciled");
});

test("review 6, blocker 3: a session whose turn will not stop is never deleted, and is left for the operator", async () => {
  const { t, finish } = await opened();
  fake.session.status = "in_progress";
  await finish();
  await later(t, FINAL_READS * READ_EVERY + TIDY_AFTER_MINUTES.reduce((a, b) => a + b, 0) * 60_000 + 60_000);
  expect(await costs(t)).toEqual([200_000]);
  expect(fake.requests.filter((r) => r.method === "DELETE")).toEqual([]);
  expect(await sessionRow(t)).toMatchObject({ status: "closed", unreconciled: UNRECONCILED.noFinal });
  await lacks(t, "finalAt");
});

test("review 6, blocker 4: a create whose reply is lost is looked up by its Holo id, then read, charged and deleted", async () => {
  // Found at once: the launch goes on with it.
  fake.failures.set(`POST ${sessions}`, 503);
  fake.found.push({ ...fake.session, spend_control: { consumed: 0 } });
  const a = await citizen();
  await a.start();
  expect(await sessionRow(a.t)).toMatchObject({ status: "open", openaiSession: "sess_test" });
  await lacks(a.t, "lostCreate");
  expect(fake.requests.find((r) => r.path === sessions && r.method === "GET")!.url).toContain("metadata%5Bholo_session%5D=");
  // Not found yet: the launch fails, and cleanup keeps looking; once found, the count is charged before the delete.
  fake.found.length = 0;
  const b = await citizen();
  await expect(b.start()).rejects.toThrow(/START_FAILED/);
  await later(b.t, 0);
  expect(await sessionRow(b.t)).toMatchObject({ status: "closed", lostCreate: true, leftAtOpenAI: "vault_test" });
  expect(fake.requests.filter((r) => r.method === "DELETE")).toEqual([]);
  fake.found.push(fake.session);
  await later(b.t, TIDY_AFTER_MINUTES[0]! * 60_000 + 1000);
  expect(await costs(b.t)).toEqual([200_000]);
  expect(await sessionRow(b.t)).toMatchObject({ openaiSession: "sess_test" });
  await lacks(b.t, "lostCreate", "leftAtOpenAI", "unreconciled");
  expect(fake.requests.filter((r) => r.method === "DELETE").map((r) => r.path)).toEqual([remote, vault]);
});

test("review 6, blocker 4: a create never found is Holo's cost, marked for the operator, and charges the citizen nothing", async () => {
  fake.failures.set(`POST ${sessions}`, 503);
  const { t, start } = await citizen();
  await expect(start()).rejects.toThrow(/START_FAILED/);
  await later(t, TIDY_AFTER_MINUTES.reduce((a, b) => a + b, 0) * 60_000 + 60_000);
  expect(await costs(t)).toEqual([]);
  // The vault stays, with the mark, for the operator: a session made with it may still exist (review 7, S1).
  expect(await sessionRow(t)).toMatchObject({ status: "closed", unreconciled: UNRECONCILED.lostCreate, billedMicros: 0, leftAtOpenAI: "vault_test" });
  expect(fake.requests.filter((r) => r.method === "DELETE")).toEqual([]);
});

test("review 6, blocker 5: any debit that leaves the balance below the floor stops the session in the same transaction", async () => {
  const { t, keys } = await opened();
  await t.mutation(internal.tokens.draw, { name: "andy", modelCostMicros: 3_800_000, memo: "a big build elsewhere" });
  expect(await balanceOf(t, (await sessionRow(t))!.citizen)).toBeLessThan(floor);
  expect(await sessionRow(t)).toMatchObject({ status: "closing", closingReason: REASONS.balance });
  expect(await keys()).toMatchObject([{ revokedAt: expect.any(Number) }]);
});

test("review 6, blocker 5: a session whose key was retired or whose balance fell is never opened", async () => {
  const { t, id } = await citizen();
  const { session } = await t.mutation(internal.builtinAgent.begin, { citizen: id });
  // Retired by a path that does not stop the session.
  await t.run(async (ctx) => {
    const { retireKey } = await import("../convex/agents");
    await retireKey(ctx, (await ctx.db.get("agentKeys", (await ctx.db.get("builtinSessions", session))!.key))!);
  });
  expect(await attachAt(t, twentyCents(session))).toBeNull();
  expect(await sessionRow(t)).toMatchObject({ status: "closing", closingReason: REASONS.revoked });
});

test("revoking the session's key on Profile stops the session", async () => {
  const { t, me, keys } = await opened();
  const key = (await keys())[0]!;
  await me.mutation(api.agents.revoke, { id: key.id });
  expect(await sessionRow(t)).toMatchObject({ status: "closing", closingReason: REASONS.revoked });
  await later(t, 0);
  expect(await sessionRow(t)).toMatchObject({ status: "closed" });
});

test("a count read while the deployment keeps other books is charged when its books are back, and the session stops", async () => {
  const { t, pump } = await opened();
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_live_builtin_not_a_real_key");
  await pump();
  expect(await costs(t)).toEqual([]);
  expect(await sessionRow(t)).toMatchObject({ status: "closing", closingReason: REASONS.books, otherBooks: true, consumedCents: 20 });
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_builtin_not_a_real_key");
  await later(t, REBILL_EVERY + 1000);
  expect(await costs(t)).toEqual([200_000]);
  await lacks(t, "otherBooks");
});

test("the page still shows a session, and End, when a launch setting goes missing", async () => {
  const { state } = await opened();
  vi.stubEnv("HOLO_SITE_URL", undefined);
  expect(await state()).toMatchObject({ session: { status: "open", working: true } });
});

test("with the agent off, Profile lists every key, as before the agent existed", async () => {
  const { t, id, keys } = await citizen();
  await t.run(async (ctx) => {
    for (let i = 0; i < 60; i++) await ctx.db.insert("agentKeys", { citizen: id, name: "old", hash: `old${i}`, createdAt: i, revokedAt: i + 1 });
  });
  expect(await keys()).toHaveLength(50);
  vi.stubEnv("HOLO_BUILTIN_AGENT", undefined);
  expect(await keys()).toHaveLength(60);
});

// Review 7.

/** A create whose reply is lost and whose session the first lookup does not find, so the launch fails. */
async function lostCreate() {
  fake.failures.set(`POST ${sessions}`, 503);
  const who = await citizen();
  await expect(who.start()).rejects.toThrow(/START_FAILED/);
  await later(who.t, 0);
  expect(await sessionRow(who.t)).toMatchObject({ status: "closed", lostCreate: true });
  return who;
}

for (const later404 of ["no count", "a lower count", "gone"] as const) {
  test(`review 7, blocker 1: the count a late lookup carries is charged when the session is found, and a later reading with ${later404} deletes nothing`, async () => {
    const { t } = await lostCreate();
    // The lookup finds the session with 20 cents counted; the reading after the cancel says otherwise.
    fake.found.push({ ...fake.session, spend_control: { consumed: 20 } });
    if (later404 === "no count") fake.session.spend_control = { consumed: null as unknown as number };
    if (later404 === "a lower count") fake.session.spend_control = { consumed: 0 };
    if (later404 === "gone") fake.failures.set(`GET ${remote}`, 404);
    await later(t, TIDY_AFTER_MINUTES[0]! * 60_000 + 1000);
    expect(await costs(t)).toEqual([200_000]);
    expect(await sessionRow(t)).toMatchObject({ openaiSession: "sess_test", consumedCents: 20, billedCostMicros: 200_000 });
    await lacks(t, "finalAt");
    // No Build line was ever sent, and still no reading without a full count is final.
    expect(fake.requests.filter((r) => r.method === "DELETE" && r.path === remote)).toEqual([]);
    if (later404 === "gone") expect(await sessionRow(t)).toMatchObject({ unreconciled: UNRECONCILED.gone });
    else expect(await sessionRow(t)).toMatchObject({ leftAtOpenAI: expect.stringContaining("sess_test") });
  });
}

test("review 7, blocker 2: a retry is admitted afresh, so a stop during its wait sends nothing more, and closing cancels at once", async () => {
  const { t, me, send, keys } = await opened();
  await answer(t);
  const key = (await keys())[0]!;
  const posts = () => fake.requests.filter((r) => r.path === `${remote}/events` && r.body.includes("input.message"));
  const before = posts().length;
  // The first attempt gets no clear answer; while it is out, the citizen revokes the key.
  fake.failures.set(`POST ${remote}/events`, 500);
  fake.before.set(`POST ${remote}/events`, () => me.mutation(api.agents.revoke, { id: key.id }));
  const sending = send("One more thing.").catch((e: Error) => e);
  await later(t, 1000);
  // Closing has already cancelled, while the message was still unresolved.
  fake.failures.clear();
  const cancels = () => fake.requests.filter((r) => r.path === `${remote}/events` && r.body.includes("input.cancel"));
  expect(await sessionRow(t)).toMatchObject({ closingReason: REASONS.revoked, inFlight: 1 });
  expect(cancels().length).toBeGreaterThanOrEqual(1);
  await later(t, SEND_TRIES * READ_EVERY);
  expect(String(await sending)).toMatch(/SEND_UNCONFIRMED/);
  // Only the first attempt went out; the retry after the stop was withheld.
  expect(posts().length - before).toBe(1);
  expect((await lines(t)).find((l) => l.text === "One more thing.")).toMatchObject({ delivery: "unknown" });
  await later(t, FINAL_READS * READ_EVERY);
  expect(await sessionRow(t)).toMatchObject({ status: "closed", unreconciled: UNRECONCILED.lateSend });
});

test("review 7, blocker 2: once the session stops, a message taken before is not admitted, and is withheld rather than sent", async () => {
  const { t, session } = await opened();
  await answer(t);
  // Taken while the session was open; the session stops before the action sends it.
  const taken = await t.mutation(internal.builtinAgent.outgoing, { citizen: (await sessionRow(t))!.citizen, session, text: "Late." });
  if ("ended" in taken) throw new Error("not taken");
  await t.mutation(internal.builtinAgent.stop, { session, reason: "closed" });
  const before = fake.requests.length;
  const admitted = await t.query(internal.builtinAgent.admits, { session });
  expect(admitted).toBe(false);
  await t.mutation(internal.builtinAgent.sent, { session, line: taken.line, outcome: "withheld" });
  expect(fake.requests).toHaveLength(before);
  expect((await lines(t)).find((l) => l.text === "Late.")).toMatchObject({ delivery: "failed" });
  expect((await lines(t)).at(-1)!.text).toContain("not sent because the session stopped");
});

test("review 7, S4: a change of books stops the session even when OpenAI's count has not risen, and nothing more is sent", async () => {
  const { t, pump, send } = await opened();
  await pump();
  expect(await costs(t)).toEqual([200_000]);
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_live_builtin_not_a_real_key");
  await expect(send("Still there?")).rejects.toThrow(/SESSION_ENDED/);
  expect(await sessionRow(t)).toMatchObject({ status: "closing", closingReason: REASONS.books });
  await lacks(t, "otherBooks");
});

// Review 8.

test("review 8, blocker 1: a mixed lookup page keeps its readable match, and a later stale zero takes nothing back or deletes", async () => {
  const { t, start } = await citizen();
  // The create reply is lost. The list holds this session with 20 cents counted, then an entry Holo cannot read.
  fake.failures.set(`POST ${sessions}`, 503);
  fake.found.push({ ...fake.session, spend_control: { consumed: 20 } }, { id: "sess_broken", status: "idle", metadata: { holo_session: "another" } });
  await start();
  expect(await costs(t)).toEqual([200_000]);
  expect(await sessionRow(t)).toMatchObject({ status: "open", openaiSession: "sess_test", consumedCents: 20 });
  // Later lookups and readings show the same session at zero, and idle: nothing is given back or deleted on that.
  fake.found.length = 0;
  fake.found.push({ ...fake.session, spend_control: { consumed: 0 } });
  Object.assign(fake.session, { status: "idle", spend_control: { consumed: 0 } });
  const session = (await sessionRow(t))!._id;
  await t.action(internal.builtinAgent.finish, { session, reason: "closed" });
  await later(t, FINAL_READS * READ_EVERY + TIDY_AFTER_MINUTES[0]! * 60_000 + 1000);
  expect(await costs(t)).toEqual([200_000]);
  await lacks(t, "finalAt");
  expect(fake.requests.filter((r) => r.method === "DELETE" && r.path === remote)).toEqual([]);
});

test("review 8, blocker 1: a lookup with two matches adopts neither, charges the higher count and marks the session", async () => {
  const { t, start } = await citizen();
  fake.failures.set(`POST ${sessions}`, 503);
  fake.found.push({ ...fake.session, spend_control: { consumed: 20 } }, { ...fake.session, id: "sess_twin", spend_control: { consumed: 35 } });
  await expect(start()).rejects.toThrow(/START_FAILED/);
  await later(t, 0);
  expect(await costs(t)).toEqual([350_000]);
  expect(await sessionRow(t)).toMatchObject({ status: "closed", unreconciled: UNRECONCILED.unclear, leftAtOpenAI: "vault_test" });
  await lacks(t, "openaiSession");
  // Cleanup finds the same two and still guesses at neither: nothing is deleted, the vault included.
  await later(t, TIDY_AFTER_MINUTES.reduce((a, b) => a + b, 0) * 60_000 + TIDY_CHECK_AFTER);
  expect(await costs(t)).toEqual([350_000]);
  expect(fake.requests.filter((r) => r.method === "DELETE")).toEqual([]);
});

test("review 8, blocker 2: one turn at a time, from any tab, so no message waits in OpenAI's queue to start after a stop", async () => {
  const { t, send, state, session } = await opened();
  const posts = () => fake.requests.filter((r) => r.path === `${remote}/events` && r.body.includes("input.message"));
  // The Build line's turn is outstanding: a second message, from this tab or another, is refused before anything is sent.
  expect(await state()).toMatchObject({ session: { busy: true, working: true } });
  const sent = posts().length;
  const tabs = await Promise.allSettled([send("From one tab."), send("From another.")]);
  expect(tabs.map((r) => r.status)).toEqual(["rejected", "rejected"]);
  expect(String((tabs[0] as PromiseRejectedResult).reason)).toMatch(/BUSY/);
  expect(posts()).toHaveLength(sent);
  expect((await lines(t)).filter((l) => l.role === "person")).toHaveLength(1);
  // The floor stop then finds nothing queued behind the running turn: cancelling it ends all work.
  await t.action(internal.builtinAgent.finish, { session, reason: "closed" });
  await later(t, FINAL_READS * READ_EVERY);
  expect(posts()).toHaveLength(sent);
  expect(await sessionRow(t)).toMatchObject({ status: "closed" });
  await lacks(t, "turn");
});

test("review 8, blocker 2 and review 9, blocker 1: a turn is freed only by a status read after it settled, and at once when OpenAI plainly did not take the message", async () => {
  const { t, send, state } = await opened();
  const row = () => sessionRow(t);
  const poll = async () => {
    vi.setSystemTime(Date.now() + 10);
    await t.action(internal.builtinAgent.pump, { session: (await row())!._id, gen: (await row())!.pumpGen });
  };
  // Delivered, and the next reading says idle before any work shows: not yet evidence, since the turn may not have started.
  await poll();
  expect((await row())!.turn).toMatchObject({ settledAt: expect.any(Number) });
  expect(await state()).toMatchObject({ session: { busy: true } });
  // OpenAI works on it, then reads idle: over.
  fake.session.status = "in_progress";
  await poll();
  expect((await row())!.turn).toMatchObject({ seen: true });
  fake.session.status = "idle";
  await poll();
  await lacks(t, "turn");

  // Review 9: an older poll read idle; then message A goes, and its delivery is left unknown.
  const before = (await row())!;
  const oldSample = Date.now();
  vi.setSystemTime(Date.now() + 10);
  fake.failures.set(`POST ${remote}/events`, 500);
  const a = send("A.").catch((e: Error) => e);
  await later(t, SEND_TRIES * READ_EVERY);
  expect(String(await a)).toMatch(/SEND_UNCONFIRMED/);
  fake.failures.clear();
  const settled = (await row())!;
  // Unknown settles like a delivery: a fresh loop takes over.
  expect(settled.pumpGen).toBeGreaterThan(before.pumpGen);
  expect(settled.turn).toMatchObject({ settledAt: expect.any(Number) });
  // The older poll's idle status arrives now, with A's first commentary: it frees nothing, from either loop.
  const commentary = [{ itemId: "a_commentary", role: "agent" as const, text: "Starting A.", final: false }];
  for (const gen of [before.pumpGen, settled.pumpGen]) {
    await t.mutation(internal.builtinAgent.record, { session: settled._id, gen, status: "idle", sampledAt: oldSample, lines: commentary });
    expect((await row())!.turn).toMatchObject({ line: settled.turn!.line });
  }
  // So a second tab's message is still refused: nothing waits in OpenAI's queue behind A.
  await expect(send("B.")).rejects.toThrow(/BUSY/);
  // An older poll's count is still charged.
  await t.mutation(internal.builtinAgent.reading, { session: settled._id, view: { usage: null, consumedCents: 30, status: "idle" } });
  expect((await costs(t)).at(-1)).toBe(300_000);
  // A status read after A settled, once OpenAI has worked on it and reads idle, frees it.
  fake.session.status = "in_progress";
  await poll();
  fake.session.status = "idle";
  await poll();
  await lacks(t, "turn");

  // A message OpenAI refuses frees the turn straight away.
  fake.failures.set(`POST ${remote}/events`, 400);
  await expect(send("Refused.")).rejects.toThrow(/SEND_FAILED/);
  await lacks(t, "turn");
});

test("review 8, S1: a send whose action died is settled as unknown once, and a refused retry does not erase an earlier doubt", async () => {
  const { t, session, send } = await opened();
  await answer(t);
  // A message is taken, and its sending action dies before it reports.
  const taken = await t.mutation(internal.builtinAgent.outgoing, { citizen: (await sessionRow(t))!.citizen, session, text: "Lost sender." });
  if ("ended" in taken) throw new Error("not taken");
  expect(await sessionRow(t)).toMatchObject({ inFlight: 1 });
  await later(t, SENDS_AT_MOST);
  expect((await lines(t)).find((l) => l.text === "Lost sender.")).toMatchObject({ delivery: "unknown" });
  expect(await sessionRow(t)).toMatchObject({ inFlight: 0, unknownSendAt: expect.any(Number) });
  // A report arriving after that changes nothing more.
  await t.mutation(internal.builtinAgent.sent, { session, line: taken.line, outcome: "delivered" });
  expect(await sessionRow(t)).toMatchObject({ inFlight: 0 });

  // The first attempt of the next message gets no clear answer, and the retry finds the session gone: still unknown.
  await later(t, TURN_GRACE + 8000);
  await lacks(t, "turn");
  fake.failures.set(`POST ${remote}/events`, 500);
  fake.before.set(`POST ${remote}/events`, async () => {
    fake.before.set(`POST ${remote}/events`, async () => fake.failures.set(`POST ${remote}/events`, 404));
  });
  const sending = send("Maybe.").catch((e: Error) => e);
  await later(t, SEND_TRIES * READ_EVERY);
  expect(String(await sending)).toMatch(/SEND_UNCONFIRMED/);
  expect((await lines(t)).find((l) => l.text === "Maybe.")).toMatchObject({ delivery: "unknown" });
});

test("review 8, S3 and review 9: a paid answer is kept when the session closes under its poll, and cleanup deletes only after reading every finished answer", async () => {
  const { t, pump, finish } = await opened();
  await pump();
  // A finished answer and a reading arrive together; the session closes entirely before the poll's items return.
  fake.items.push({ id: "late", type: "message", role: "assistant", status: "completed", phase: "final_answer", content: [{ type: "output_text", text: "Your bench is built." }] });
  fake.session.spend_control.consumed = 21;
  fake.before.set(`GET ${remote}/items`, async () => {
    await finish();
    expect(await sessionRow(t)).toMatchObject({ status: "closed" });
  });
  await pump();
  // The poll's own answer is kept even though the session closed under it (review 9).
  expect((await lines(t)).filter((l) => l.text === "Your bench is built.")).toHaveLength(1);
  // Another answer is listed that no poll saw, and cleanup's read of the answers fails.
  fake.items.push({ id: "lamp", type: "message", role: "assistant", status: "completed", phase: "final_answer", content: [{ type: "output_text", text: "And a lamp." }] });
  fake.failures.set(`GET ${remote}/items`, 503);
  await later(t, 0);
  // Cleanup could not read the answers to the end, so it deletes nothing yet.
  expect(fake.requests.filter((r) => r.method === "DELETE" && r.path === remote)).toHaveLength(0);
  expect((await lines(t)).map((l) => l.text)).not.toContain("And a lamp.");
  fake.failures.delete(`GET ${remote}/items`);
  await later(t, TIDY_AFTER_MINUTES[0]! * 60_000 + 1000);
  // The next attempt reads it, keeps each answer once, then deletes.
  expect((await lines(t)).filter((l) => l.text === "And a lamp.")).toHaveLength(1);
  expect((await lines(t)).filter((l) => l.text === "Your bench is built.")).toHaveLength(1);
  expect(fake.requests.filter((r) => r.method === "DELETE" && r.path === remote)).toHaveLength(1);
  expect(await costs(t)).toEqual([200_000, 210_000]);
});

test("review 8, S4: a session's key works only in its own books, so a change of books admits no keyed check before any poll", async () => {
  const { t, id } = await opened();
  const works = () => t.run(async (ctx) => {
    const row = (await ctx.db.query("builtinSessions").collect())[0]!;
    return keyWorks(await ctx.db.get("agentKeys", row.key), id);
  });
  expect(await works()).toBe(true);
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_live_builtin_not_a_real_key");
  expect(await works()).toBe(false);
  vi.stubEnv("STRIPE_SECRET_KEY", undefined);
  expect(await works()).toBe(false);
});

test("review 8, S5: a final count whose remote session cannot be deleted is marked as such, not as a missing count", async () => {
  const { t, finish } = await opened();
  fake.failures.set(`DELETE ${remote}`, 500);
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    await finish();
    await later(t, TIDY_AFTER_MINUTES.reduce((a, b) => a + b, 0) * 60_000 + TIDY_CHECK_AFTER);
    expect(await sessionRow(t)).toMatchObject({ status: "closed", finalAt: expect.any(Number), unreconciled: UNRECONCILED.notDeleted });
  } finally {
    warn.mockRestore();
  }
});

// Review 9.

for (const [label, counts] of [["0 then 20", [0, 20]], ["20 then 0", [20, 0]], ["no count then 20", [null, 20]]] as const) {
  test(`review 9, blocker 2: the same session listed twice (${label}) is adopted at its highest count, and a zero reading after deletes nothing`, async () => {
    const { t } = await lostCreate();
    for (const consumed of counts) fake.found.push({ ...fake.session, spend_control: consumed === null ? {} : { consumed } });
    // The reading after the cancel says idle at zero.
    Object.assign(fake.session, { status: "idle", spend_control: { consumed: 0 } });
    await later(t, TIDY_AFTER_MINUTES[0]! * 60_000 + 1000);
    expect(await costs(t)).toEqual([200_000]);
    expect(await sessionRow(t)).toMatchObject({ openaiSession: "sess_test", consumedCents: 20 });
    await lacks(t, "finalAt");
    expect(fake.requests.filter((r) => r.method === "DELETE" && r.path === remote)).toEqual([]);
  });
}

test("review 9: a final count kept, then a last cleanup attempt that cannot read, is marked as not deleted", async () => {
  const { t, finish } = await opened();
  fake.failures.set(`DELETE ${remote}`, 500);
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    await finish();
    await later(t, 0);
    expect(await sessionRow(t)).toMatchObject({ finalAt: expect.any(Number) });
    // Every later read fails: the reason comes from the finality kept, not from the last attempt alone.
    fake.failures.set(`GET ${remote}`, 500);
    await later(t, TIDY_AFTER_MINUTES.reduce((a, b) => a + b, 0) * 60_000 + TIDY_CHECK_AFTER);
    expect(await sessionRow(t)).toMatchObject({ unreconciled: UNRECONCILED.notDeleted });
  } finally {
    warn.mockRestore();
  }
});

test("review 9: once 20 idle minutes have passed, a new message is refused and the session stops, even before a poll notices", async () => {
  const { t, send } = await opened();
  await answer(t);
  // The polling loop is lost, so no poll observes the idle time.
  await cancelPending(t, "pump");
  vi.setSystemTime(Date.now() + IDLE_AT_MOST + 1000);
  await expect(send("Still there?")).rejects.toThrow(/SESSION_ENDED/);
  expect(await sessionRow(t)).toMatchObject({ status: "closing", closingReason: REASONS.idle });
});
