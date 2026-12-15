import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, internal } from "../convex/_generated/api";
import { estimateCostMicros, spendLimitCents } from "../convex/builtin";
import { CLOSING_AT_MOST, POLL_QUIET_AT_MOST, STARTING_AT_MOST, STARTS_PER_DAY, TIDY_AFTER_MINUTES, WATCH_EVERY } from "../convex/builtinAgent";
import { neededToStart } from "../convex/checks";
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
      case `DELETE ${vault}`: return Response.json({ deleted: true });
      default: return Response.json({ error: { message: "Unexpected route" } }, { status: 400 });
    }
  };
  return { requests, session, items, failures, fetch };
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
  const send = (text: string) => me.action(api.builtinAgent.send, { text });
  return { t, id, me, state, start, keys, send };
}

const events = (t: World) => t.run((ctx) => ctx.db.query("events").collect());
const scheduled = (t: World, name: string) =>
  t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).filter((j) => j.name.endsWith(`:${name}`) && j.state.kind === "pending"));

/** Lets time pass a second at a time, running whatever falls due, including work scheduled to run at once. */
async function later(t: World, ms: number) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    await vi.advanceTimersByTimeAsync(Math.min(1000, until - Date.now()));
    await t.finishInProgressScheduledFunctions();
  }
  // Work the last step scheduled to run at once.
  for (let i = 0; i < 3; i++) {
    await vi.advanceTimersByTimeAsync(0);
    await t.finishInProgressScheduledFunctions();
  }
}
const sessionRow = (t: World) => t.run((ctx) => ctx.db.query("builtinSessions").unique());
const lines = (t: World) => t.run((ctx) => ctx.db.query("builtinLines").collect());

async function opened() {
  const who = await citizen();
  await who.start();
  const row = (await sessionRow(who.t))!;
  const session = row._id;
  const pump = (gen = row.pumpGen) => who.t.action(internal.builtinAgent.pump, { session, gen });
  const finish = () => who.t.action(internal.builtinAgent.finish, { session, reason: "test ended" });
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
  await expect(me.action(api.builtinAgent.close, {})).resolves.toBeNull();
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
  // The cautious estimate stopped it; OpenAI's lagging 20 cents is below what the tokens cost at list price, so that is charged.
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
  vi.runOnlyPendingTimers();
  await t.finishInProgressScheduledFunctions();
  const drawn = priceMicros(200_000, surcharge);
  expect(await state()).toMatchObject({ session: { spentMicros: drawn } });
  expect(replayBalances(await events(t)).get(id)).toBe(starting - hold);
  await me.action(api.builtinAgent.close, {});
  vi.runOnlyPendingTimers();
  await t.finishInProgressScheduledFunctions();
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
  await expect(other.action(api.builtinAgent.send, { text: "Hello" })).rejects.toThrow(/NOT_OPEN/);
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
  expect(await sessionRow(t)).toMatchObject({ status: "closed", pumpFailures: 5 });
});

test("a missing remote session settles from the last readings and still deletes the vault", async () => {
  const { pump, state } = await opened();
  await pump();
  fake.failures.set(`GET ${remote}`, 404);
  fake.failures.set(`DELETE ${remote}`, 404);
  await pump();
  expect(await state()).toMatchObject({
    session: { status: "closed", closingReason: "the session ended at OpenAI", drawnMicros: priceMicros(200_000, surcharge) },
  });
  expect(fake.requests.at(-1)).toMatchObject({ method: "DELETE", path: vault });
});

test("idle time starts at the last busy poll, and an old closed chat disappears", async () => {
  const { pump, state } = await opened();
  vi.setSystemTime(Date.now() + 21 * 60_000);
  fake.session.status = "in_progress";
  await pump();
  fake.session.status = "idle";
  vi.setSystemTime(Date.now() + 19 * 60_000);
  await pump();
  expect(await state()).toMatchObject({ session: { status: "open" } });
  vi.setSystemTime(Date.now() + 60_000);
  await pump();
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
  const { pump, state, keys, me } = await opened();
  vi.stubEnv("HOLO_BUILTIN_AGENT", undefined);
  await pump();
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
  vi.runOnlyPendingTimers();
  await t.finishInProgressScheduledFunctions();
  const open = await t.query(internal.builtinAgent.trialRead, { name });
  expect(open.session).toMatchObject({ status: "open", openaiSession: "sess_test", vault: "vault_test", holdMicros: hold, keyRevoked: false });
  expect(open.lines.map((l) => l.text)).toContain("Build one small sandcastle.");
  expect(open.lines[0]!.text).toBe(buildPrompt("holo.build", "$HOLO_KEY"));

  await t.mutation(internal.builtinAgent.trialClose, { name });
  vi.runOnlyPendingTimers();
  await t.finishInProgressScheduledFunctions();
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

test("a close that dies after marking the session closing is finished by the watch, once", async () => {
  const { t, id, session, keys } = await opened();
  await t.mutation(internal.builtinAgent.closing, { session, reason: "you closed it" });
  await later(t, CLOSING_AT_MOST + WATCH_EVERY);
  const drawn = priceMicros(200_000, surcharge);
  expect(await sessionRow(t)).toMatchObject({ status: "closed", closingReason: "you closed it", drawnMicros: drawn, returnedMicros: hold - drawn });
  expect(await keys()).toMatchObject([{ revokedAt: expect.any(Number) }]);
  expect(replayBalances(await events(t)).get(id)).toBe(starting - drawn);
  // The first close wakes up late: nothing more happens.
  await t.action(internal.builtinAgent.rescue, { session });
  await t.action(internal.builtinAgent.finish, { session, reason: "late" });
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

test("settling charges OpenAI's own count, never below list price, with the sandbox clock stopped when closing began", async () => {
  const { t, session } = await opened();
  // Stage C's numbers: OpenAI counted 51 cents; the cautious estimate was higher.
  fake.session.usage = { input_tokens: 387_499, input_tokens_details: { cached_tokens: 359_583 }, output_tokens: 2_312 };
  fake.session.spend_control.consumed = 51;
  await t.mutation(internal.builtinAgent.closing, { session, reason: "you closed it" });
  vi.setSystemTime(Date.now() + 60 * 60_000);
  await t.action(internal.builtinAgent.rescue, { session });
  const usage = { inputTokens: 387_499, cachedTokens: 359_583, outputTokens: 2_312 };
  expect(estimateCostMicros(model, usage, 0)).toBeGreaterThan(510_000);
  expect(estimateCostMicros(model, usage, 0, "list")).toBeLessThan(510_000);
  expect((await settledOnce(t))[0]!.payload).toMatchObject({ costMicros: 510_000, drawnMicros: priceMicros(510_000, surcharge) });
  // OpenAI's count missing: list price, for five minutes of sandbox, though the cleanup took an hour.
  fake.session.spend_control.consumed = null as unknown as number;
  fake.session.created_at = Math.floor(Date.now() / 1000);
  const other = await opened();
  await other.t.mutation(internal.builtinAgent.closing, { session: other.session, reason: "you closed it" });
  vi.setSystemTime(Date.now() + 60 * 60_000);
  await other.t.action(internal.builtinAgent.rescue, { session: other.session });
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
const refund = (cents: number) => ({ type: "charge.refunded", data: { object: { id: "ch_builtin", payment_intent: "pi_builtin", amount_refunded: cents } } });
const balanceOf = (t: World, id: string) => t.run(async (ctx) => (await ctx.db.query("tokenBalances").collect()).find((b) => b.citizen === id)?.micros ?? 0);
const books = async (t: World) => replayBooks(await events(t), { inviteOfMade: new Map(), paidOfFunded: new Map(), eventOfPayment: new Map() });

test("a refund while the hold is out takes back the unused hold too: buy $5, start, refund, failed launch ends where a refund with no session does", async () => {
  vi.stubEnv("STRIPE_WEBHOOK_SECRET", SECRET);
  // With no session.
  const plain = await citizen(0);
  await stripe(plain.t, buy(plain.id, 5));
  await stripe(plain.t, refund(500));
  const noSession = await balanceOf(plain.t, plain.id);
  expect(noSession).toBe(0);
  // With the hold out when the refund comes, and the launch then failing.
  const { t, id } = await citizen(0);
  await stripe(t, buy(id, 5));
  const { session } = await t.mutation(internal.builtinAgent.begin, { citizen: id });
  await stripe(t, refund(500));
  const reversal = (await events(t)).find((e) => e.kind === "payment.reversed")!.payload;
  expect(reversal).toMatchObject({ clawbackMicros: 5_000_000, fromBalanceMicros: 5_000_000 - hold, fromHolds: [{ session, takenMicros: hold }], shortfallMicros: 0 });
  await t.action(internal.builtinAgent.finish, { session, reason: "it could not start" });
  expect((await settledOnce(t))[0]!.payload).toMatchObject({ returnedMicros: hold, claimMicros: hold, reclaimedMicros: hold });
  expect(await balanceOf(t, id)).toBe(noSession);
  const replayed = await books(t);
  expect(replayed.problems).toEqual([]);
  expect(replayed.balances.get(id) ?? 0).toBe(noSession);
  expect(await sessionRow(t)).toMatchObject({ status: "closed" });
  expect((await lines(t)).at(-1)!.text).toContain("went to a payment Stripe took back");
});

test("a refund while a session spends: what it used counts as spent, the rest pays the refund", async () => {
  vi.stubEnv("STRIPE_WEBHOOK_SECRET", SECRET);
  const { t, id } = await citizen(0);
  await stripe(t, buy(id, 5));
  const { session } = await t.mutation(internal.builtinAgent.begin, { citizen: id });
  await t.mutation(internal.builtinAgent.acquired, { session, vault: "vault_test", openaiSession: "sess_test", remoteCreatedAt: Date.now() });
  await stripe(t, refund(500));
  await t.action(internal.builtinAgent.finish, { session, reason: "you closed it" });
  const drawn = priceMicros(200_000, surcharge);
  expect((await settledOnce(t))[0]!.payload).toMatchObject({ drawnMicros: drawn, returnedMicros: hold - drawn, claimMicros: hold, reclaimedMicros: hold - drawn });
  expect(await balanceOf(t, id)).toBe(0);
  const replayed = await books(t);
  expect(replayed.problems).toEqual([]);
  expect(replayed.balances.get(id) ?? 0).toBe(0);
});
