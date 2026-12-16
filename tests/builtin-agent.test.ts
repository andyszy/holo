import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { estimateCostMicros, lineOf, settle, spendLimitCents } from "../convex/builtin";
import {
  CLOSING_AT_MOST, EARLIER_REASON, FINAL_READS, POLL_QUIET_AT_MOST, READ_EVERY, REASONS, RESTARTS_AT_MOST, SESSION_AT_MOST, STARTING_AT_MOST, STARTS_PER_DAY,
  TIDY_AFTER_MINUTES, WATCH_EVERY,
} from "../convex/builtinAgent";
import { keyWorks } from "../convex/agents";
import { neededToStart } from "../convex/checks";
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
const hold = LAW.civil.money.builtinAgentHoldUsd * 1_000_000;
const starting = 5_000_000;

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
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    const path = url.pathname;
    requests.push({ url: url.href, method, path, headers: Object.fromEntries(new Headers(init?.headers)), body: String(init?.body ?? "") });
    const route = `${method} ${path}`;
    const failure = failures.get(route);
    if (failure) return Response.json({ error: { message: "Internal detail sess_test" } }, { status: failure });
    switch (route) {
      case "POST /v1/vaults": return Response.json({ id: "vault_test" });
      case `POST ${vault}/credentials`: return Response.json({ id: "cred_test" });
      case `POST ${sessions}`: return Response.json({ ...session, usage: null, spend_control: { consumed: 0 } });
      case `GET ${remote}`: return Response.json(session);
      case `POST ${remote}/events`: return Response.json({ accepted: true });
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
  return { requests, session, items, failures, notDeleted, fetch };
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
  const start = () => me.action(api.builtinAgent.start, {});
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
    citizen, key, status: "closed", holdMicros: 0, model, estimateMicros: 0, pumpGen: 0, pumpFailures: 0, startedAt: 0, lastActivityAt: 0,
  });
  await ctx.db.delete("builtinSessions", id);
  await ctx.db.delete("agentKeys", key);
  return id;
});
const sessionRow = (t: World) => t.run((ctx) => ctx.db.query("builtinSessions").unique());
const lines = (t: World) => t.run((ctx) => ctx.db.query("builtinLines").collect());

async function opened() {
  const who = await citizen();
  await who.start();
  const row = (await sessionRow(who.t))!;
  const session = row._id;
  const pump = (gen = row.pumpGen) => who.t.action(internal.builtinAgent.pump, { session, gen });
  const finish = () => who.t.action(internal.builtinAgent.finish, { session, reason: "closed" });
  return { ...who, session, pump, finish };
}

test("off means no session, key, hold, scheduled work or network", async () => {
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

test("a missing setting or unknown price refuses before reserving", async () => {
  const { start, keys } = await citizen();
  vi.stubEnv("OPENAI_API_KEY", undefined);
  await expect(start()).rejects.toThrow(/OPENAI_API_KEY/);
  vi.stubEnv("OPENAI_API_KEY", "test");
  vi.stubEnv("HOLO_BUILTIN_MODEL", "unpriced");
  await expect(start()).rejects.toThrow(/NOT_CONFIGURED/);
  expect(await keys()).toEqual([]);
  expect(fake.requests).toHaveLength(0);
});

test("start holds exactly the limit; only the vault credential receives the ordinary key", async () => {
  const { t, session, keys, state, start } = await opened();
  expect(await keys()).toMatchObject([{ name: "Built-in agent", revokedAt: null }]);
  const input = buildPrompt("holo.build", "$HOLO_KEY");
  expect(await state()).toMatchObject({
    enabled: true, citizen: true, holdMicros: hold, balanceMicros: starting - hold,
    session: { id: session, status: "open" },
    lines: [{ role: "person", text: input }, { role: "notice", text: expect.stringContaining("$2.00") }],
  });
  await expect(start()).rejects.toThrow(/ALREADY_OPEN/);
  expect(fake.requests.map((r) => r.url)).toEqual([`${origin}/v1/vaults`, `${origin}${vault}/credentials`, `${origin}${sessions}`]);
  const [made, credential, launch] = fake.requests;
  expect(JSON.parse(made!.body).metadata).toEqual({ external_user_id: session });
  const body = JSON.parse(credential!.body);
  const key: string = body.auth.secret_value;
  expect(key).toMatch(/^holo_ak_/);
  expect(body.auth.secret_name).toBe("HOLO_KEY");
  expect(body.auth.networking.allowed_hosts).toEqual(["holo.build"]);
  delete body.auth.secret_value;
  expect(JSON.stringify({ ...credential, body }).includes(key)).toBe(false);
  expect(JSON.parse(launch!.body)).toMatchObject({
    agent: { model }, input, vault_ids: ["vault_test"], metadata: { holo_session: session },
    environment: { container_size: "small", network: { access: "restricted", allowed_domains: ["holo.build", "holo-test.convex.cloud"] } },
    spend_control: { limit: spendLimitCents(hold, surcharge) }, expires_after: { minutes: 60 },
  });
  const stored = await t.run(async (ctx) => [
    await ctx.db.query("builtinSessions").collect(), await ctx.db.query("builtinLines").collect(),
    await ctx.db.query("agentKeys").collect(), await ctx.db.query("events").collect(),
    await ctx.db.system.query("_scheduled_functions").collect(),
  ]);
  expect(JSON.stringify([stored, await state(), ...fake.requests.filter((r) => r !== credential)]).includes(key)).toBe(false);
  expect(JSON.stringify([made, body, launch])).not.toContain("andy");
});

test("a short balance rolls back the key and the session before any request", async () => {
  const { t, start, keys } = await citizen(1);
  await expect(start()).rejects.toThrow(/NEEDS_BALANCE/);
  expect(await sessionRow(t)).toBeNull();
  expect(await keys()).toEqual([]);
  expect(fake.requests).toHaveLength(0);
});

test("a failed launch deletes the vault, revokes the key and returns the entire hold", async () => {
  fake.failures.set(`POST ${sessions}`, 503);
  const { t, start, state, keys } = await citizen();
  await expect(start()).rejects.toThrow(/START_FAILED/);
  await later(t, 0);
  expect(fake.requests.at(-1)).toMatchObject({ method: "DELETE", path: vault });
  expect(await keys()).toMatchObject([{ revokedAt: expect.any(Number) }]);
  expect(await state()).toMatchObject({ balanceMicros: starting, session: { status: "closed", returnedMicros: hold } });
  expect((await events(t)).at(-1)).toMatchObject({ kind: "agent.settled", payload: { costMicros: 0 } });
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
    { role: "work", text: "build\nholo_ak_••••", final: false },
  ]);
  expect(JSON.stringify(await state())).not.toContain("notARealKey");
});

test("the local estimate stops a busy session even if OpenAI's spend reading lags", async () => {
  const { t, pump, state, keys } = await opened();
  fake.session.status = "in_progress";
  fake.session.usage.output_tokens = 37_000;
  await pump();
  // OpenAI never says the session stopped, so after the last reading Holo settles on what it kept.
  await later(t, FINAL_READS * READ_EVERY);
  expect(fake.requests.filter((r) => r.method === "GET" && r.path === remote)).toHaveLength(1 + FINAL_READS);
  // The cautious estimate stopped it; OpenAI's lagging 20 cents was never final and is below what the tokens cost at list price, so that is charged.
  const cost = estimateCostMicros(model, { inputTokens: 100, cachedTokens: 0, outputTokens: 37_000 }, 0, "list");
  const drawn = priceMicros(cost, surcharge);
  expect(fake.requests.filter((r) => r.method === "DELETE").map((r) => r.path)).toEqual([remote, vault]);
  expect(await keys()).toMatchObject([{ revokedAt: expect.any(Number) }]);
  expect((await events(t)).at(-1)).toMatchObject({ kind: "agent.settled", payload: { costMicros: cost, drawnMicros: drawn } });
  expect(await state()).toMatchObject({ balanceMicros: starting - drawn, session: { status: "closed", spentMicros: drawn } });
  expect((await lines(t)).at(-1)).toMatchObject({ role: "notice", text: expect.stringContaining("it reached the most this session may spend") });
});

test("close settles once, bills only usage, and the log rebuilds the balance throughout", async () => {
  const { t, id, me, state, finish } = await opened();
  expect(replayBalances(await events(t)).get(id)).toBe(starting - hold);
  await later(t, 0);
  const drawn = priceMicros(200_000, surcharge);
  expect(await state()).toMatchObject({ session: { spentMicros: drawn } });
  expect(replayBalances(await events(t)).get(id)).toBe(starting - hold);
  await me.action(api.builtinAgent.close, { session: (await sessionRow(t))!._id });
  await later(t, 0);
  expect(await state()).toMatchObject({
    balanceMicros: starting - drawn,
    session: { status: "closed", closingReason: "you closed it", spentMicros: drawn, drawnMicros: drawn, returnedMicros: hold - drawn },
  });
  const calls = fake.requests.length;
  await finish();
  expect(fake.requests).toHaveLength(calls);
  const log = await events(t);
  expect(log.filter((e) => e.kind === "agent.settled")).toHaveLength(1);
  expect(replayBalances(log).get(id)).toBe(starting - drawn);
  const books = replayBooks(log, { inviteOfMade: new Map(), paidOfFunded: new Map(), eventOfPayment: new Map() });
  expect(books.problems).toEqual([]);
  expect(books.spent).toBe(drawn);
  const billing = await me.query(api.billing.transactions, {});
  expect(billing!.rows.map(rowLabel).slice(0, 2)).toEqual([
    "The built-in agent's unused hold, back in your balance (it used $0.26)",
    "Held for a session with the built-in agent",
  ]);
  const settled = log.find((e) => e.kind === "agent.settled")!;
  await expect(t.mutation(internal.log.append, {
    reality: "main", author: settled.author, kind: settled.kind, payload: settled.payload, visibility: "private",
  })).rejects.toThrow(/ALREADY_SETTLED/);
});

test("Holo absorbs the overrun without another draw or a zero credit", async () => {
  const { t, finish, state } = await opened();
  fake.session.spend_control.consumed = 250;
  await finish();
  expect(await state()).toMatchObject({ balanceMicros: starting - hold, session: { drawnMicros: hold, returnedMicros: 0 } });
  expect((await events(t)).at(-1)).toMatchObject({ kind: "agent.settled", payload: { overrunMicros: priceMicros(2_500_000, surcharge) - hold } });
  expect(await t.run((ctx) => ctx.db.query("tokenEntries").collect())).toHaveLength(2);
});

test("send validates, uses the line id once, retires the old pump and explains a refused message", async () => {
  const { t, send, pump } = await opened();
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
  fake.failures.set(`POST ${remote}/events`, 500);
  await expect(send("Again.")).rejects.toThrow(/SEND_FAILED/);
  const notice = (await lines(t)).at(-1)!;
  expect(notice).toMatchObject({ role: "notice", text: expect.stringContaining("did not reach the agent") });
  expect(notice.text).not.toContain("sess_test");
});

test("the session and chat are private to the citizen who started it", async () => {
  const { t, me, send } = await opened();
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
    session: { status: "closed", closingReason: "the session ended at OpenAI", drawnMicros: priceMicros(200_000, surcharge) },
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

test("a failed deletion logs only the local session and why, does not strand the key or hold, and is retried", async () => {
  const { t, session, finish, keys } = await opened();
  fake.failures.set(`DELETE ${vault}`, 500);
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    await finish();
    expect(warn.mock.calls).toEqual([[`Built-in agent session ${session}: the vault was not deleted (HTTP 500).`]]);
    expect(await sessionRow(t)).toMatchObject({ status: "closed", leftAtOpenAI: "vault_test", returnedMicros: hold - priceMicros(200_000, surcharge) });
    expect(await keys()).toMatchObject([{ revokedAt: expect.any(Number) }]);
    fake.failures.delete(`DELETE ${vault}`);
    await later(t, TIDY_AFTER_MINUTES[0]! * 60_000 + 1000);
    expect(fake.requests.filter((r) => r.method === "DELETE" && r.path === vault)).toHaveLength(2);
    expect(await sessionRow(t)).toMatchObject({ tidyTries: 1 });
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
    expect(fake.requests.filter((r) => r.method === "DELETE" && r.path === vault)).toHaveLength(1 + TIDY_AFTER_MINUTES.length);
    expect(await sessionRow(t)).toMatchObject({ leftAtOpenAI: "vault_test", tidyTries: TIDY_AFTER_MINUTES.length });
    expect(await scheduled(t, "tidy")).toHaveLength(0);
    expect(JSON.stringify(warn.mock.calls)).not.toContain("vault_test");
  } finally {
    warn.mockRestore();
  }
});

test("switching the agent off still ends an open session and returns its unused hold", async () => {
  const { t, pump, state, keys, me } = await opened();
  vi.stubEnv("HOLO_BUILTIN_AGENT", undefined);
  await pump();
  await later(t, 0);
  expect(await keys()).toMatchObject([{ revokedAt: expect.any(Number) }]);
  expect(fake.requests.filter((r) => r.method === "DELETE").map((r) => r.path)).toEqual([remote, vault]);
  const row = await me.query(api.billing.transactions, {});
  expect(row!.rows.map(rowLabel)[0]).toContain("unused hold, back in your balance");
  vi.stubEnv("HOLO_BUILTIN_AGENT", "1");
  expect(await state()).toMatchObject({
    balanceMicros: starting - priceMicros(200_000, surcharge),
    session: { status: "closed", closingReason: "the built-in agent was switched off" },
  });
});

test("a trial from the command line founds its own citizen and runs the same session through to settlement", async () => {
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
  await t.action(internal.builtinAgent.trialSend, { name, text: "Build one small sandcastle." });
  await later(t, 0);
  const open = await t.query(internal.builtinAgent.trialRead, { name });
  expect(open.session).toMatchObject({ status: "open", openaiSession: "sess_test", vault: "vault_test", holdMicros: hold, keyRevoked: false });
  expect(open.lines.map((l) => l.text)).toContain("Build one small sandcastle.");
  expect(open.lines[0]!.text).toBe(buildPrompt("holo.build", "$HOLO_KEY"));

  await t.mutation(internal.builtinAgent.trialClose, { name });
  await later(t, 0);
  const drawn = priceMicros(200_000, surcharge);
  const closed = await t.query(internal.builtinAgent.trialRead, { name });
  expect(closed).toMatchObject({
    balanceMicros: before.balanceMicros - drawn,
    session: { status: "closed", closingReason: "you closed it", consumedCents: 20, drawnMicros: drawn, returnedMicros: hold - drawn, keyRevoked: true },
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

const settledOnce = async (t: World) => (await events(t)).filter((e) => e.kind === "agent.settled");

test("a launch that dies after the hold is taken is ended by the watch, even with the agent switched off: hold back, key revoked", async () => {
  const { t, id, keys } = await citizen();
  const { session } = await t.mutation(internal.builtinAgent.begin, { citizen: id });
  expect(await keys()).toMatchObject([{ revokedAt: null }]);
  vi.stubEnv("HOLO_BUILTIN_AGENT", undefined);
  await later(t, STARTING_AT_MOST + WATCH_EVERY);
  expect(await sessionRow(t)).toMatchObject({ _id: session, status: "closed", closingReason: "it could not start", returnedMicros: hold });
  expect(await keys()).toMatchObject([{ revokedAt: expect.any(Number) }]);
  expect(replayBalances(await events(t)).get(id)).toBe(starting);
  expect(await settledOnce(t)).toHaveLength(1);
  // The watch looks once more, finds the session settled and stops.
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
  expect(await settledOnce(t)).toHaveLength(1);
  // A launch still running when the watch took over learns it no longer owns the session.
  expect(await t.mutation(internal.builtinAgent.acquired, { session, vault: "vault_late" })).toBe(false);
});

test("a close that dies after marking the session closing is settled by the watch from what the row kept, once", async () => {
  const { t, id, session, keys, pump } = await opened();
  await pump();
  // Closing begins, and nothing ever runs the close-out: no reading after this one, no deletion.
  expect(await t.mutation(internal.builtinAgent.stop, { session, reason: "closed" })).toBe(true);
  const requests = fake.requests.length;
  // Settled in the watch's own mutation; deleting at OpenAI is left to the retries, the first a minute later.
  await later(t, CLOSING_AT_MOST + WATCH_EVERY + TIDY_AFTER_MINUTES[0]! * 60_000);
  expect((await sessionRow(t))!.leftAtOpenAI).toBeUndefined();
  expect(fake.requests.slice(requests).map((r) => `${r.method} ${r.path}`)).toEqual([`POST ${remote}/events`, `DELETE ${remote}`, `DELETE ${vault}`]);
  const drawn = priceMicros(200_000, surcharge);
  expect(await sessionRow(t)).toMatchObject({ status: "closed", closingReason: "you closed it", drawnMicros: drawn, returnedMicros: hold - drawn });
  expect(await keys()).toMatchObject([{ revokedAt: expect.any(Number) }]);
  expect(replayBalances(await events(t)).get(id)).toBe(starting - drawn);
  // The first close wakes up late: nothing more happens.
  await t.action(internal.builtinAgent.closeOut, { session });
  await t.action(internal.builtinAgent.finish, { session, reason: "closed" });
  expect(await settledOnce(t)).toHaveLength(1);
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
  expect(replayBalances(await events(t)).get(id)).toBe(starting - priceMicros(200_000, surcharge));
});

test("starting needs the hold and one check besides, so the agent's first check never waits", async () => {
  const short = await citizen(hold / 1_000_000);
  await expect(short.start()).rejects.toThrow(/NEEDS_BALANCE/);
  expect(await sessionRow(short.t)).toBeNull();
  const enough = await citizen((hold + neededToStart()) / 1_000_000);
  await enough.start();
  expect(await enough.state()).toMatchObject({ session: { status: "open" }, balanceMicros: neededToStart() });
});

test("a citizen can start the agent only so many times a day", async () => {
  const { t, id, start } = await citizen();
  await t.run(async (ctx) => {
    const key = await ctx.db.insert("agentKeys", { citizen: id, name: "Built-in agent", hash: "h", createdAt: Date.now(), revokedAt: Date.now() });
    for (let i = 0; i < STARTS_PER_DAY; i++) {
      await ctx.db.insert("builtinSessions", {
        citizen: id, key, status: "closed", holdMicros: hold, model, estimateMicros: 0, pumpGen: 0, pumpFailures: 0, startedAt: Date.now() - i, lastActivityAt: Date.now(),
      });
    }
  });
  await expect(start()).rejects.toThrow(/SLOW_DOWN/);
  vi.setSystemTime(Date.now() + 86_400_000 + 1000);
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

test("settling charges OpenAI's final count; without one, never below list price, with the sandbox clock stopped when closing began", async () => {
  const { t, session } = await opened();
  // Stage C's numbers: OpenAI counted 51 cents; the cautious estimate was higher.
  fake.session.usage = { input_tokens: 387_499, input_tokens_details: { cached_tokens: 359_583 }, output_tokens: 2_312 };
  fake.session.spend_control.consumed = 51;
  await t.mutation(internal.builtinAgent.stop, { session, reason: "closed" });
  vi.setSystemTime(Date.now() + 60 * 60_000);
  await t.action(internal.builtinAgent.closeOut, { session });
  const usage = { inputTokens: 387_499, cachedTokens: 359_583, outputTokens: 2_312 };
  expect(estimateCostMicros(model, usage, 0)).toBeGreaterThan(510_000);
  expect(estimateCostMicros(model, usage, 0, "list")).toBeLessThan(510_000);
  expect((await settledOnce(t))[0]!.payload).toMatchObject({ costMicros: 510_000, drawnMicros: priceMicros(510_000, surcharge) });
  // OpenAI's count missing: list price, for five minutes of sandbox, though the cleanup took an hour.
  fake.session.spend_control.consumed = null as unknown as number;
  fake.session.created_at = Math.floor(Date.now() / 1000);
  const other = await opened();
  await other.t.mutation(internal.builtinAgent.stop, { session: other.session, reason: "closed" });
  vi.setSystemTime(Date.now() + 60 * 60_000);
  await other.t.action(internal.builtinAgent.closeOut, { session: other.session });
  await later(other.t, FINAL_READS * READ_EVERY);
  expect((await settledOnce(other.t))[0]!.payload).toMatchObject({ costMicros: estimateCostMicros(model, usage, 0, "list") });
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

test("a refund while the hold is out waits for the session to end and settle: buy $5, start, refund ends where a refund with no session does", async () => {
  vi.stubEnv("STRIPE_WEBHOOK_SECRET", SECRET);
  // With no session.
  const plain = await citizen(0);
  await stripe(plain.t, buy(plain.id, 5));
  await stripe(plain.t, refund(500));
  const noSession = await balanceOf(plain.t, plain.id);
  expect(noSession).toBe(0);
  // With the hold out when the refund comes: the refund waits, the session ends the usual way, and its settlement applies the refund.
  const { t, id, me, state, keys } = await citizen(0);
  await stripe(t, buy(id, 5));
  const { session } = await t.mutation(internal.builtinAgent.begin, { citizen: id });
  await stripe(t, refund(500));
  expect((await events(t)).some((e) => e.kind === "payment.reversed")).toBe(false);
  expect(await t.run((ctx) => ctx.db.query("heldReversals").collect())).toHaveLength(1);
  await later(t, 0);
  expect(await t.run((ctx) => ctx.db.query("heldReversals").collect())).toEqual([]);
  const log = await events(t);
  const settledAt = log.findIndex((e) => e.kind === "agent.settled");
  const reversedAt = log.findIndex((e) => e.kind === "payment.reversed");
  expect(settledAt).toBeGreaterThan(-1);
  expect(settledAt).toBeLessThan(reversedAt);
  expect(log[settledAt]!.payload).toMatchObject({ returnedMicros: hold });
  expect(log[reversedAt]!.payload).toMatchObject({ clawbackMicros: 5_000_000, fromBalanceMicros: 5_000_000, fromHolds: [], shortfallMicros: 0 });
  expect(await sessionRow(t)).toMatchObject({ status: "closed", closingReason: REASONS.reversal });
  expect(await keys()).toMatchObject([{ revokedAt: expect.any(Number) }]);
  // The launch that was still under way finds its session gone; nothing more is settled.
  await t.action(internal.builtinAgent.finish, { session, reason: "couldNotStart" });
  expect(await settledOnce(t)).toHaveLength(1);
  expect(await balanceOf(t, id)).toBe(noSession);
  const replayed = await books(t);
  expect(replayed.problems).toEqual([]);
  expect(replayed.balances.get(id) ?? 0).toBe(noSession);
  expect((await lines(t)).at(-1)!.text).toContain(`Ended: ${REASONS.reversal}.`);
  expect(await state()).toMatchObject({ session: { returnedMicros: hold } });
  // Billing adds up to the balance, and the refund's row carries what Stripe took back.
  const billing = (await me.query(api.billing.transactions, {}))!.rows;
  expect(billing.map((r) => [r.kind, r.micros])).toEqual([["refund", -5_000_000], ["giftBack", hold], ["draw", -hold], ["pack", 5_000_000]]);
  expect(billing.reduce((sum, r) => sum + r.micros, 0)).toBe(await balanceOf(t, id));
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

test("a refund while a session spends: what it used counts as spent, and Stripe's shortfall is recorded, not left as a claim", async () => {
  vi.stubEnv("STRIPE_WEBHOOK_SECRET", SECRET);
  const { t, id } = await citizen(0);
  await stripe(t, buy(id, 5));
  const { session } = await t.mutation(internal.builtinAgent.begin, { citizen: id });
  await t.mutation(internal.builtinAgent.attach, twentyCents(session));
  await stripe(t, refund(500));
  await later(t, 0);
  const drawn = priceMicros(200_000, surcharge);
  expect((await settledOnce(t))[0]!.payload).toMatchObject({ drawnMicros: drawn, returnedMicros: hold - drawn });
  const reversal = (await events(t)).find((e) => e.kind === "payment.reversed")!.payload;
  expect(reversal).toMatchObject({ fromBalanceMicros: 5_000_000 - drawn, fromHolds: [], shortfallMicros: drawn });
  expect(await balanceOf(t, id)).toBe(0);
  const replayed = await books(t);
  expect(replayed.problems).toEqual([]);
  expect(replayed.balances.get(id) ?? 0).toBe(0);
  // The remote session was cancelled, read and deleted.
  expect(fake.requests.filter((r) => r.method === "DELETE").map((r) => r.path)).toEqual([remote, vault]);
});

// Review 2.

test("review 2, finding 4: OpenAI's final count is charged even below the list estimate", async () => {
  const { t, finish } = await opened();
  // OpenAI says 20 cents for a finished session whose tokens and sandbox time come to a little more at list price.
  fake.session.usage.output_tokens = 5_063;
  expect(estimateCostMicros(model, { inputTokens: 100, cachedTokens: 0, outputTokens: 5_063 }, 0, "list")).toBeGreaterThan(200_000);
  await finish();
  expect((await settledOnce(t))[0]!.payload).toMatchObject({ costMicros: 200_000, drawnMicros: priceMicros(200_000, surcharge) });
  expect(await sessionRow(t)).toMatchObject({ reconciled: true });
});

test("review 2, finding 4: the reading after cancelling is kept before anything is deleted, and settles the session when OpenAI then loses it", async () => {
  const { t, session, pump } = await opened();
  await pump();
  expect(await sessionRow(t)).toMatchObject({ consumedCents: 20 });
  // Closing begins while OpenAI is still finishing the turn, at 51 cents.
  fake.session.status = "in_progress";
  fake.session.usage = { input_tokens: 387_499, input_tokens_details: { cached_tokens: 359_583 }, output_tokens: 2_312 };
  fake.session.spend_control.consumed = 51;
  await t.mutation(internal.builtinAgent.stop, { session, reason: "closed" });
  await t.action(internal.builtinAgent.closeOut, { session });
  expect(await sessionRow(t)).toMatchObject({ status: "closing", consumedCents: 51, reconciled: false });
  expect(fake.requests.filter((r) => r.method === "DELETE")).toHaveLength(0);
  expect(await scheduled(t, "closeOut")).toHaveLength(1);
  // The next reading finds the session gone. The kept 51 cents is charged, not the 20 known before closing.
  fake.failures.set(`GET ${remote}`, 404);
  await later(t, READ_EVERY);
  expect((await settledOnce(t))[0]!.payload).toMatchObject({ costMicros: 510_000, consumedCents: 51 });
  const settled = (await events(t)).findIndex((e) => e.kind === "agent.settled");
  expect(settled).toBeGreaterThan(-1);
  expect(fake.requests.filter((r) => r.method === "DELETE").map((r) => r.path)).toEqual([remote, vault]);
});

test("review 3, finding 2: a later reading that is lower is not kept unless the session has stopped, and an unknown status is not stopped", async () => {
  const big = { input_tokens: 387_499, input_tokens_details: { cached_tokens: 359_583 }, output_tokens: 2_312 };
  const small = { input_tokens: 100, input_tokens_details: { cached_tokens: 0 }, output_tokens: 10 };
  async function closing() {
    const run = await opened();
    await run.pump();
    // Closing begins while OpenAI is still finishing the turn, at 51 cents.
    Object.assign(fake.session, { status: "in_progress", usage: big, spend_control: { consumed: 51 } });
    await run.t.mutation(internal.builtinAgent.stop, { session: run.session, reason: "closed" });
    await run.t.action(internal.builtinAgent.closeOut, { session: run.session });
    expect(await sessionRow(run.t)).toMatchObject({ consumedCents: 51, usage: { inputTokens: 387_499 } });
    return run;
  }
  // A stale reading, still busy, says 20 cents and fewer tokens; then OpenAI loses the session.
  {
    const { t } = await closing();
    Object.assign(fake.session, { status: "in_progress", usage: small, spend_control: { consumed: 20 } });
    await later(t, READ_EVERY);
    expect(await sessionRow(t)).toMatchObject({ status: "closing", consumedCents: 51, usage: { inputTokens: 387_499 }, reconciled: false });
    fake.failures.set(`GET ${remote}`, 404);
    await later(t, READ_EVERY);
    expect((await settledOnce(t))[0]!.payload).toMatchObject({ costMicros: 510_000, consumedCents: 51 });
  }
  fake = fakeAgents();
  vi.stubGlobal("fetch", fake.fetch);
  // A status Holo does not know is read again; a stopped session's own count then stands, even below what came before.
  {
    const { t } = await closing();
    Object.assign(fake.session, { status: "paused", usage: small, spend_control: { consumed: 20 } });
    await later(t, READ_EVERY);
    expect(await sessionRow(t)).toMatchObject({ status: "closing", consumedCents: 51, reconciled: false });
    fake.session.status = "idle";
    await later(t, READ_EVERY);
    expect((await settledOnce(t))[0]!.payload).toMatchObject({ costMicros: 200_000, consumedCents: 20 });
  }
});

test("review 2, finding 3: the start timeout ends only a session still starting, decided in one mutation", async () => {
  const view = { usage: null, consumedCents: 0, status: "idle" };
  // The timeout commits first. The launch's attach is refused, and what the launch made is handed over and deleted.
  const a = await citizen();
  const first = await a.t.mutation(internal.builtinAgent.begin, { citizen: a.id });
  vi.setSystemTime(Date.now() + STARTING_AT_MOST + 1000);
  await a.t.mutation(internal.builtinAgent.watch, { session: first.session });
  expect(await sessionRow(a.t)).toMatchObject({ status: "closing", closingReason: REASONS.couldNotStart });
  await expect(a.t.mutation(internal.builtinAgent.attach, {
    session: first.session, vault: "vault_test", openaiSession: "sess_test", remoteCreatedAt: Date.now(), input: "Build.", view,
  })).rejects.toThrow();
  await a.t.mutation(internal.builtinAgent.launchFailed, { session: first.session, vault: "vault_test", openaiSession: "sess_test", remoteCreatedAt: Date.now() });
  await later(a.t, 0);
  // The remote session existed, so what OpenAI counted for it is charged.
  expect(await sessionRow(a.t)).toMatchObject({ status: "closed", returnedMicros: hold - priceMicros(200_000, surcharge) });
  expect(fake.requests.filter((r) => r.method === "DELETE").map((r) => r.path)).toEqual([remote, vault]);
  // The attach commits first. The timeout check that follows leaves the open session alone.
  const b = await citizen();
  const second = await b.t.mutation(internal.builtinAgent.begin, { citizen: b.id });
  vi.setSystemTime(Date.now() + STARTING_AT_MOST + 1000);
  await b.t.mutation(internal.builtinAgent.attach, {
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

test("review 2, finding 2: a session that OpenAI keeps calling busy, with no usage and no spend, ends at its deadline and returns its hold", async () => {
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
  expect(await settledOnce(t)).toHaveLength(1);
  const { balanceMicros } = (await state()) as { balanceMicros: number };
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
  expect(await settledOnce(t)).toHaveLength(1);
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
  expect(await settledOnce(t)).toHaveLength(1);
});

test("review 3, finding 4: with its watch and polling loop gone, a session closes at its deadline and settles CLOSING_AT_MOST later, by timers set with the hold", async () => {
  const { t, id, keys } = await citizen();
  const { session } = await t.mutation(internal.builtinAgent.begin, { citizen: id });
  await t.mutation(internal.builtinAgent.attach, twentyCents(session));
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
  expect(await sessionRow(t)).toMatchObject({ status: "closed", drawnMicros: priceMicros(200_000, surcharge) });
  expect((await sessionRow(t))!.closedAt).toBeLessThanOrEqual(deadlineAt! + CLOSING_AT_MOST);
  expect(await keys()).toMatchObject([{ revokedAt: expect.any(Number) }]);
  expect(await settledOnce(t)).toHaveLength(1);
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
        citizen: id, key, status: "open", holdMicros: hold, model, estimateMicros: 0, pumpGen: 0, pumpFailures: 0, startedAt: Date.now(), lastActivityAt: Date.now(),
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

test("review 2, finding 5: a settlement written through the log marks its session, so the close-out credits nothing more", async () => {
  const { t, id, session, pump } = await opened();
  await pump();
  const reserve = (await events(t)).find((e) => e.kind === "agent.reserved")!;
  const amounts = settle({ holdMicros: hold, costMicros: 200_000, surcharge });
  const repair = {
    reality: "main" as const, author: reserve.author, kind: "agent.settled", visibility: "private" as const,
    payload: {
      citizen: id, session, reserveEvent: reserve._id, reservedMicros: hold, costMicros: 200_000, ...amounts,
      consumedCents: 20, usage: null, model, mode: (reserve.payload as { mode: string }).mode,
    },
  };
  // Review 3, finding 5: a session still taking work cannot be settled this way.
  await expect(t.mutation(internal.log.append, repair)).rejects.toThrow(/NOT_CLOSING/);
  await t.mutation(internal.builtinAgent.stop, { session, reason: "closed" });
  await t.mutation(internal.log.append, repair);
  expect((await sessionRow(t))!.settleEvent).toBeDefined();
  await t.action(internal.builtinAgent.closeOut, { session });
  expect(await settledOnce(t)).toHaveLength(1);
  expect(await sessionRow(t)).toMatchObject({ status: "closed", drawnMicros: amounts.drawnMicros, returnedMicros: amounts.returnedMicros });
  expect(await balanceOf(t, id)).toBe(starting - amounts.drawnMicros);
  expect(replayBalances(await events(t)).get(id)).toBe(starting - amounts.drawnMicros);
  // A hold must name a new session of the citizen's own, for that session's amount.
  const hold2 = { reality: "main" as const, author: reserve.author, kind: "agent.reserved", visibility: "private" as const };
  const mode = (reserve.payload as { mode: string }).mode;
  await expect(t.mutation(internal.log.append, { ...hold2, payload: { citizen: id, session, reservedMicros: hold, mode, model } })).rejects.toThrow(/BAD_PAYLOAD/);
  await expect(t.mutation(internal.log.append, { ...hold2, payload: { citizen: id, session: id, reservedMicros: hold, mode, model } })).rejects.toThrow(/BAD_PAYLOAD/);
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

// Review 2, finding 1: a session's hold counts as balance in a reversal, before any place on a code.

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

test("review 3, finding 1: a pack reversed while a session that spent holds part of it ends as if the session had closed just before", async () => {
  // From $0, buy $10, set aside one $5 place, hold $2. The session has used 20 cents at cost. Stripe takes back $5.
  async function history(closeFirst: boolean) {
    const { t, id, as } = await bea();
    await drain(t, id);
    await stripe(t, buy(id, 10));
    const made = await as.mutation(api.invites.make, { uses: 1 });
    const { session } = await t.mutation(internal.builtinAgent.begin, { citizen: id });
    await t.mutation(internal.builtinAgent.attach, twentyCents(session));
    if (closeFirst) {
      // The control: the session closes and settles from what it kept, just before the refund.
      await t.mutation(internal.builtinAgent.stop, { session, reason: "closed" });
      await t.mutation(internal.builtinAgent.settleSession, { session });
    }
    await stripe(t, refund(500));
    await later(t, 0);
    const result = await outcome(t, id, made.id);
    // Cancelling the code afterwards finds nothing left on it to give back.
    if (!result.cancelled && (result.uses ?? 0) > 0) await as.mutation(api.invites.cancel, { id: made.id });
    return { ...result, after: await balanceOf(t, id), drawn: ((await settledOnce(t))[0]!.payload as { drawnMicros: number }).drawnMicros };
  }
  const control = await history(true);
  const drawn = priceMicros(200_000, surcharge);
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
    if (withSession) expect((await settledOnce(t))[0]!.payload).toMatchObject({ drawnMicros: 0, returnedMicros: hold });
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

test("review 2, finding 8: ids a failed launch reports after its session was settled are added to the deletions and deleted", async () => {
  const { t, id, keys } = await citizen();
  const { session } = await t.mutation(internal.builtinAgent.begin, { citizen: id });
  // The watch ends and settles the launch before it hears back from OpenAI.
  await later(t, STARTING_AT_MOST + WATCH_EVERY);
  expect(await sessionRow(t)).toMatchObject({ status: "closed", returnedMicros: hold });
  expect(await keys()).toMatchObject([{ revokedAt: expect.any(Number) }]);
  // The launch then learns the ids of what it made, too late to own the session.
  expect(await t.mutation(internal.builtinAgent.acquired, { session, vault: "vault_test", openaiSession: "sess_test", remoteCreatedAt: Date.now() })).toBe(false);
  await t.mutation(internal.builtinAgent.launchFailed, { session, vault: "vault_test", openaiSession: "sess_test", remoteCreatedAt: Date.now() });
  expect(await sessionRow(t)).toMatchObject({ leftAtOpenAI: "sess_test, vault_test" });
  await later(t, 0);
  expect(fake.requests.filter((r) => r.method === "DELETE").map((r) => r.path)).toEqual([remote, vault]);
  expect((await sessionRow(t))!.leftAtOpenAI).toBeUndefined();
  expect(await settledOnce(t)).toHaveLength(1);
});

test("review 3, finding 3: each deletion attempt is dispatched by a mutation that schedules its successor too, so an attempt that dies before calling anything still has one", async () => {
  const { t, session, finish } = await opened();
  fake.failures.set(`DELETE ${vault}`, 500);
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const cancel = (name: string) => cancelPending(t, name);
  try {
    await finish();
    const row = (await sessionRow(t))!;
    expect(row).toMatchObject({ leftAtOpenAI: "vault_test" });
    expect(await scheduled(t, "tidyNext")).toHaveLength(1);
    // Take that turn now, and let the attempt it dispatches die before it reaches OpenAI.
    await cancel("tidyNext");
    await t.mutation(internal.builtinAgent.tidyNext, { session, gen: row.tidyGen! });
    expect(await scheduled(t, "tidy")).toHaveLength(1);
    await cancel("tidy");
    expect(await scheduled(t, "tidyNext")).toHaveLength(1);
    fake.failures.delete(`DELETE ${vault}`);
    await later(t, TIDY_AFTER_MINUTES[1]! * 60_000 + 1000);
    expect((await sessionRow(t))!.leftAtOpenAI).toBeUndefined();
  } finally {
    warn.mockRestore();
  }
});

test("review 3, finding 3: a deletion that finishes after a late id was added forgets only what it deleted", async () => {
  const { t, id } = await citizen();
  const { session } = await t.mutation(internal.builtinAgent.begin, { citizen: id });
  await t.mutation(internal.builtinAgent.acquired, { session, vault: "vault_test" });
  // The session ends and settles knowing only the vault; a deletion of the vault starts.
  await t.mutation(internal.builtinAgent.stop, { session, reason: "couldNotStart" });
  await t.mutation(internal.builtinAgent.settleSession, { session });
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
    await ctx.db.patch("builtinLines", notice._id, { text: "Ended: upstream error 7f3a: container sess_x crashed. It used $0.26 of the $2.00 held; $1.74 is back in your balance." });
  });
  const shown = (await state()) as { session: { closingReason: string }; lines: { text: string }[] };
  expect(shown.session.closingReason).toBe(EARLIER_REASON);
  expect(shown.lines.at(-1)!.text).toBe(`Ended: ${EARLIER_REASON}. It used $0.26 of the $2.00 held; $1.74 is back in your balance.`);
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

test("review 4, blocker 1: a refund waits for the session's final reading, so a count Holo has not read yet is charged, whichever comes first", async () => {
  // From $0, buy $10, set aside one $5 place, hold $2. The launch saw nothing spent; OpenAI has since counted 20 cents.
  async function history(order: "close, then refund" | "refund first" | "refund while closing reads") {
    fake.session.status = "idle";
    const { t, id, as } = await bea();
    await drain(t, id);
    await stripe(t, buy(id, 10));
    const made = await as.mutation(api.invites.make, { uses: 1 });
    const { session } = await t.mutation(internal.builtinAgent.begin, { citizen: id });
    await t.mutation(internal.builtinAgent.attach, { ...twentyCents(session), view: { usage: null, consumedCents: 0, status: "in_progress" } });
    expect((await sessionRow(t))!.consumedCents).toBe(0);
    if (order === "close, then refund") {
      await as.action(api.builtinAgent.close, { session });
      await later(t, 0);
      await stripe(t, refund(500));
    } else if (order === "refund first") {
      await stripe(t, refund(500));
      await later(t, 0);
    } else {
      // Closing has read once while the turn was still finishing, and waits to read again when the refund commits.
      fake.session.status = "in_progress";
      await as.action(api.builtinAgent.close, { session });
      await later(t, 0);
      expect(await sessionRow(t)).toMatchObject({ status: "closing", consumedCents: 20 });
      await stripe(t, refund(500));
      expect((await events(t)).some((e) => e.kind === "payment.reversed")).toBe(false);
      fake.session.status = "idle";
      await later(t, READ_EVERY);
    }
    const result = await outcome(t, id, made.id);
    const drawn = ((await settledOnce(t))[0]!.payload as { drawnMicros: number }).drawnMicros;
    return { ...result, drawn };
  }
  const drawn = priceMicros(200_000, surcharge);
  const control = await history("close, then refund");
  expect(control).toMatchObject({ balance: 5_000_000 - drawn, heldMicros: 0, shortfallMicros: 0, drawn });
  expect(await history("refund first")).toEqual(control);
  expect(await history("refund while closing reads")).toEqual(control);
});

test("review 4, blocker 1: while a refund waits, the balance is not spent and no place is given; both resume once it is applied", async () => {
  const { t, id, as } = await bea();
  await drain(t, id);
  await stripe(t, buy(id, 10));
  const made = await as.mutation(api.invites.make, { uses: 1 });
  await t.mutation(internal.builtinAgent.begin, { citizen: id });
  const key = (await sessionRow(t))!.key;
  await stripe(t, refund(400));
  await expect(t.mutation(internal.tokens.draw, { name: "bea", modelCostMicros: 100, memo: "spent" })).rejects.toThrow(/TRY_AGAIN_SOON/);
  await expect(t.mutation(api.claim.redeemInvite, { code: made.code, name: "cee" })).rejects.toThrow(/TRY_AGAIN_SOON/);
  expect(await t.mutation(internal.checks.gate, { citizen: id, key, planHash: "h" })).toMatchObject({ go: "short", balanceMicros: 0 });
  await later(t, 0);
  // $5 free after the place, the $2 hold back, $4 taken: $1 free, and the place whole.
  expect(await balanceOf(t, id)).toBe(1_000_000);
  const joined = await t.mutation(api.claim.redeemInvite, { code: made.code, name: "cee" });
  if (joined.status !== "complete") throw new Error("redeem failed");
  expect(await balanceOf(t, joined.tokens.userId)).toBe(5_000_000);
  await t.mutation(internal.tokens.draw, { name: "bea", modelCostMicros: 100, memo: "spent" });
  expect((await books(t)).problems).toEqual([]);
});

test("review 4, blocker 2: a balance reversal written through the log is refused while the citizen's session in those books has not settled", async () => {
  vi.stubEnv("STRIPE_WEBHOOK_SECRET", SECRET);
  const { t, id } = await citizen(0);
  await stripe(t, buy(id, 5));
  const { session } = await t.mutation(internal.builtinAgent.begin, { citizen: id });
  const draft = async () => {
    const row = (await t.run((ctx) => ctx.db.query("stripePayments").first()))!;
    const terms = await t.run((ctx) => reversalTerms(ctx, row, 500));
    return {
      reality: "main" as const, author: { kind: "system" as const, name: "stripe" as const }, kind: "payment.reversed", visibility: "private" as const,
      payload: {
        reason: "refund", stripe: { eventId: "evt_repair", chargeId: "ch_pi_builtin", paymentIntentId: "pi_builtin", refundId: null },
        citizen: id, mode: row.mode, payment: row._id, for: row.for, paidCents: row.paidCents, reversedBeforeCents: row.reversedCents, reversedCents: 500, ...terms,
      },
    };
  };
  // With the hold out, the terms would take $3 and leave $2 short, and the hold would come back after.
  await expect(t.mutation(internal.log.append, await draft())).rejects.toThrow(/SESSION_UNSETTLED/);
  await t.action(internal.builtinAgent.finish, { session, reason: "closed" });
  await t.mutation(internal.log.append, await draft());
  expect(await balanceOf(t, id)).toBe(0);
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
  expect((await sessionRow(t))!.leftAtOpenAI).toBe("vault_test");
  // As a row an earlier version settled: no chain of its own, and its job names no ids.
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
  expect(shown).toContain(`Ended: ${REASONS.closed}. It used ${exact(row.drawnMicros!)} of the $2.00 held; ${exact(row.returnedMicros!)} is back in your balance.`);
  expect(shown.at(-1)).toBe("I ran in ••••");
});

test("review 4: only the Build line Holo sent is labelled as sent for the citizen, even once it has scrolled out of the newest lines", async () => {
  const { t, state, pump, send } = await opened();
  await pump();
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
