import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, internal } from "../convex/_generated/api";
import { estimateCostMicros, spendLimitCents } from "../convex/builtin";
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
  await t.mutation(internal.tokens.grant, { name: "andy", usd, memo: "test balance" });
  const state = () => me.query(api.builtinAgent.state, {});
  const start = () => me.action(api.builtinAgent.start, {});
  const keys = () => me.query(api.agents.list, {});
  const send = (text: string) => me.action(api.builtinAgent.send, { text });
  return { t, id, me, state, start, keys, send };
}

const events = (t: World) => t.run((ctx) => ctx.db.query("events").collect());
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
  const cost = estimateCostMicros(model, { inputTokens: 100, cachedTokens: 0, outputTokens: 37_000 }, 0);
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

test("a failed deletion records only the resource id and does not strand the key or hold", async () => {
  const { t, finish, keys } = await opened();
  fake.failures.set(`DELETE ${vault}`, 500);
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    await finish();
    expect(warn.mock.calls).toEqual([["vault_test"]]);
    expect(await sessionRow(t)).toMatchObject({ status: "closed", leftAtOpenAI: "vault_test", returnedMicros: hold - priceMicros(200_000, surcharge) });
    expect(await keys()).toMatchObject([{ revokedAt: expect.any(Number) }]);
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
