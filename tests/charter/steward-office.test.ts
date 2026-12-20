/**
 * Charter: the steward in office (LAWS/civil/steward.md; charter, the
 * steward's office, articles 2.4, 2.5 and 3). Filing wakes the steward, which
 * rules on waiting petitions one at a time, oldest first, and writes each
 * ruling as one public, permanent `petition.ruled` event that only it may
 * write. A failure is never posted as a ruling. Every call is paid from the
 * treasury, the sovereign covering a shortfall as a subsidy; a ruling's cost
 * is its own line and a day's private answers are one line, with exact
 * micro-dollar accounting. Conversations are private to their citizen.
 * Everything here runs against a mocked Messages API.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, internal } from "../../convex/_generated/api";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import { LAW } from "../../convex/law";
import { MAX_RULING_TRIES } from "../../convex/rulings";
import { sessionIdentity, type World, world } from "../setup";
import { serverSources } from "./source";

const CHARTER = readFileSync("CHARTER.md", "utf8");
const HASH = createHash("sha256").update(CHARTER).digest("hex");
const MODEL = "claude-fable-5-2";
const OFFICE = { ANTHROPIC_API_KEY: "sk-ant-test-not-real", HOLO_STEWARD_MODEL: MODEL, HOLO_STEWARD_HELPER_MODEL: MODEL, HOLO_CHARTER_SHA256: HASH };
const DAY = 86_400_000;

/** 300 + 20,000 written + 1,200 out on Fable: 250,400 micro-dollars, a ruling's cost. */
const RULING_USAGE = { input_tokens: 300, output_tokens: 1200, cache_creation_input_tokens: 20000, cache_read_input_tokens: 0 };
const RULING_MICROS = 250_400;
/** 100 in + 333 out on Fable: 14,120 micro-dollars, an answer's cost, not a whole number of cents. */
const ANSWER_USAGE = { input_tokens: 100, output_tokens: 333, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
const ANSWER_MICROS = 14_120;

const ACCEPTED = {
  decision: "accepted",
  change_kind: "world",
  summary: "Accepted: a footbridge over the stream.",
  reasons: "Nothing in the charter stands against it. The petition waits for its bill; nothing changes until a bill becomes an act.",
  cost_and_risk: "The treasury pays the agents' tokens.",
  charter_clauses: ["preamble", "the-beginning"],
  law_files: ["LAWS/natural/building.md"],
};
const DECLINED = {
  decision: "declined",
  change_kind: null,
  summary: "Declined as needing no act: you may plant trees yourself.",
  reasons: "Under LAWS/natural/building.md any citizen may build trees with their own agent.",
  cost_and_risk: "None beyond this ruling.",
  charter_clauses: ["the-beginning"],
  law_files: ["LAWS/natural/building.md"],
};
const SECRET = "my secret plan about the lagoon";
const SECRET_REPLY = "Your lagoon idea is lawful under the building law";

type Reply = { output?: unknown; status?: number; usage?: unknown; throws?: boolean };

/** A stand-in for the Messages API: answers each call from `next`, records what was asked. */
function mockApi(next: (job: "rule" | "answer", last: string) => Reply) {
  const calls: { job: "rule" | "answer"; number: number | null; body: { messages: { content: unknown }[] } }[] = [];
  const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init!.body)) as { messages: { content: unknown }[] };
    const last = JSON.stringify(body.messages[body.messages.length - 1]!.content);
    const job = last.includes("Job: rule") ? "rule" : "answer";
    const n = /\\"number\\":(\d+)/.exec(last);
    calls.push({ job, number: n ? Number(n[1]) : null, body });
    const r = next(job, last);
    if (r.throws) throw new Error("network down");
    if (r.status && r.status !== 200) return new Response(JSON.stringify({ error: { type: "overloaded_error", message: "busy" } }), { status: r.status });
    return new Response(
      JSON.stringify({
        id: "msg_1",
        type: "message",
        role: "assistant",
        model: MODEL,
        content: [{ type: "text", text: typeof r.output === "string" ? r.output : JSON.stringify(r.output) }],
        stop_reason: "end_turn",
        usage: r.usage ?? (job === "rule" ? RULING_USAGE : ANSWER_USAGE),
      }),
      { status: 200, headers: { "request-id": `req_${calls.length}` } },
    );
  });
  vi.stubGlobal("fetch", fetchMock);
  return calls;
}

const answerWith = (reply: string, draft: string | null = null) => ({ reply, draft_petition: draft, charter_clauses: [], law_files: ["LAWS/civil/steward.md"] });

function setOffice(on: boolean) {
  for (const [k, val] of Object.entries(OFFICE)) {
    if (on) process.env[k] = val;
    else delete process.env[k];
  }
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(Date.UTC(2026, 11, 14, 12));
  setOffice(true);
  process.env.STRIPE_SECRET_KEY = "sk_test_charter_not_a_real_key";
});
afterEach(() => {
  setOffice(false);
  delete process.env.STRIPE_SECRET_KEY;
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function signIn(t: World, tokens: { accessToken: string; userId: string }) {
  return { id: tokens.userId as Id<"citizens">, as: t.withIdentity(sessionIdentity(tokens.accessToken)) };
}
async function andy(t: World) {
  const { code } = await t.mutation(internal.claim.mint, {});
  const result = await t.mutation(api.claim.claim, { code });
  if (result.status !== "complete") throw new Error("claim failed");
  return await signIn(t, result.tokens);
}
async function citizen(t: World, sovereign: Awaited<ReturnType<typeof andy>>, name: string) {
  const { code } = await sovereign.as.mutation(api.invites.make, {});
  const result = await t.mutation(api.claim.redeemInvite, { code, name });
  if (result.status !== "complete") throw new Error(`redeem failed: ${JSON.stringify(result)}`);
  return await signIn(t, result.tokens);
}

const events = async (t: World) => (await t.run((ctx) => ctx.db.query("events").collect())).sort((a, b) => a.seq - b.seq);
const ofKind = async (t: World, kind: string) => (await events(t)).filter((e) => e.kind === kind);
const treasury = (t: World) => t.run((ctx) => ctx.db.query("treasury").collect());
const reserve = (t: World) => t.run((ctx) => ctx.db.query("reserve").collect());
const settle = (t: World) => t.finishAllScheduledFunctions(vi.runAllTimers);
const one = (t: World, number: number) => t.query(api.petitions.one, { number });

test("not in office: filing works as before, nothing is scheduled or called, and the office says so", async () => {
  setOffice(false);
  const calls = mockApi(() => ({ output: ACCEPTED }));
  const t = world();
  const a = await andy(t);
  expect(await t.query(api.office.status, {})).toEqual({ inOffice: false });
  await a.as.mutation(api.petitions.file, { text: "A footbridge over the stream." });
  await settle(t);
  expect(calls).toHaveLength(0);
  expect((await one(t, 1))!.status).toBe("filed");
  await expect(a.as.action(api.conversations.send, { text: "Hello?" })).rejects.toThrow(/NOT_IN_OFFICE/);
  expect(calls).toHaveLength(0);
});

test("a hash that is not the charter's, or a model with no price, keeps the steward out of office", async () => {
  const t = world();
  expect(await t.query(api.office.status, {})).toEqual({ inOffice: true });
  process.env.HOLO_CHARTER_SHA256 = "0".repeat(64);
  expect(await t.query(api.office.status, {})).toEqual({ inOffice: false });
  process.env.HOLO_CHARTER_SHA256 = HASH;
  process.env.HOLO_STEWARD_HELPER_MODEL = "claude-unknown-1";
  expect(await t.query(api.office.status, {})).toEqual({ inOffice: false });
});

test("filing schedules a ruling; an accepted one lands as one public event, with status, history and its cost", async () => {
  const calls = mockApi(() => ({ output: ACCEPTED }));
  const t = world();
  const a = await andy(t);
  await a.as.mutation(api.petitions.file, { text: "A footbridge over the stream." });
  expect(calls).toHaveLength(0);
  await settle(t);
  expect(calls.map((c) => [c.job, c.number])).toEqual([["rule", 1]]);

  const [ruled] = await ofKind(t, "petition.ruled");
  const [filed] = await ofKind(t, "petition.filed");
  expect(ruled).toMatchObject({
    author: { kind: "system", name: "steward" },
    visibility: "public",
    law: "LAWS/civil/steward.md",
    payload: {
      petition: filed!._id,
      number: 1,
      decision: "accepted",
      changeKind: "world",
      summary: ACCEPTED.summary,
      reasons: ACCEPTED.reasons,
      costAndRisk: ACCEPTED.cost_and_risk,
      charterClauses: ACCEPTED.charter_clauses,
      lawFiles: ACCEPTED.law_files,
      model: MODEL,
      usage: { inputTokens: 300, cacheWrite5mTokens: 20000, cacheWrite1hTokens: 0, cacheReadTokens: 0, outputTokens: 1200 },
      costMicros: RULING_MICROS,
      requestId: "req_1",
    },
  });
  const p = (await one(t, 1))!;
  expect(p.status).toBe("accepted");
  expect(p.history.map((h) => h.status)).toEqual(["filed", "accepted"]);
  expect(p.ruling).toMatchObject({ decision: "accepted", changeKind: "world", summary: ACCEPTED.summary, model: MODEL, costMicros: RULING_MICROS });
  // The docket's list carries it too.
  const docket = await t.query(api.petitions.docket, { paginationOpts: { numItems: 10, cursor: null } });
  expect(docket.page[0]!.ruling!.summary).toBe(ACCEPTED.summary);

  // The treasury held nothing, so the sovereign covered it first; then one line names the petition.
  const spent = await ofKind(t, "treasury.spent");
  expect(spent).toHaveLength(1);
  expect(spent[0]!.payload).toMatchObject({ kind: "tokens", amountCents: 26 });
  expect((spent[0]!.payload as { memo: string }).memo).toContain("ruling on petition 1");
  expect((spent[0]!.payload as { memo: string }).memo).toContain("250,400 micro-dollars");
  const subsidy = await ofKind(t, "payment.received");
  expect(subsidy).toHaveLength(1);
  expect(subsidy[0]).toMatchObject({ author: { kind: "system", name: "sovereign" }, payload: { source: "subsidy", amountCents: 29 } });
  const books = await treasury(t);
  expect(books.map((r) => [r.kind, r.amountCents, r.balanceAfterCents])).toEqual([
    ["subsidy", 26, 26],
    ["tokens", 26, 0],
  ]);
  // The reserve took its tenth of the subsidy, as of every payment in, and paid nothing out.
  expect((await reserve(t)).map((r) => [r.kind, r.amountCents])).toEqual([["reserve_share", 3]]);
});

test("a declined ruling lands with its status, history and event, and no kind of change", async () => {
  mockApi(() => ({ output: DECLINED }));
  const t = world();
  const a = await andy(t);
  await a.as.mutation(api.petitions.file, { text: "Plant a few more trees near the beach." });
  await settle(t);
  const p = (await one(t, 1))!;
  expect(p.status).toBe("declined");
  expect(p.history.map((h) => h.status)).toEqual(["filed", "declined"]);
  expect(p.ruling).toMatchObject({ decision: "declined", changeKind: null, summary: DECLINED.summary });
  expect(await ofKind(t, "petition.ruled")).toHaveLength(1);
});

test("the treasury pays when it can: no subsidy while it holds enough", async () => {
  mockApi(() => ({ output: ACCEPTED }));
  const t = world();
  const a = await andy(t);
  await t.mutation(internal.log.append, {
    reality: "main",
    author: { kind: "system", name: "sovereign" },
    kind: "payment.received",
    payload: { source: "dues", amountCents: 1000, memo: "Dues." },
    visibility: "public",
  });
  await a.as.mutation(api.petitions.file, { text: "A footbridge." });
  await settle(t);
  expect(await ofKind(t, "payment.received")).toHaveLength(1);
  expect((await treasury(t)).map((r) => [r.kind, r.amountCents, r.balanceAfterCents])).toEqual([
    ["dues", 900, 900],
    ["tokens", 26, 874],
  ]);
});

test("rulings run one at a time, oldest first", async () => {
  const calls = mockApi(() => ({ output: ACCEPTED }));
  const t = world();
  const a = await andy(t);
  const bea = await citizen(t, a, "bea");
  await a.as.mutation(api.petitions.file, { text: "one" });
  await bea.as.mutation(api.petitions.file, { text: "two" });
  await a.as.mutation(api.petitions.file, { text: "three" });
  // While one run holds the desk, another gets nothing.
  const first = await t.mutation(internal.rulings.claim, {});
  expect(first!.petition.number).toBe(1);
  expect((await one(t, 1))!.progress).toMatchObject({ state: "active" });
  expect((await one(t, 2))!.progress).toEqual({ state: "waiting" });
  expect(await t.mutation(internal.rulings.claim, {})).toBeNull();
  expect(await t.run((ctx) => ctx.db.query("stewardClaim").collect())).toHaveLength(1);
  // A desk left by a run that died is taken over once it expires.
  vi.advanceTimersByTime(10 * 60_000);
  await settle(t);
  expect(calls.map((c) => c.number)).toEqual([1, 2, 3]);
  const ruled = await ofKind(t, "petition.ruled");
  expect(ruled.map((e) => (e.payload as { number: number }).number)).toEqual([1, 2, 3]);
  expect(await t.run((ctx) => ctx.db.query("stewardClaim").collect())).toHaveLength(0);
});

test("a retryable failure leaves the petition waiting, posts nothing, and gives up after MAX_RULING_TRIES; the sweep tries again", async () => {
  let failing = true;
  const calls = mockApi(() => (failing ? { status: 529 } : { output: ACCEPTED }));
  const t = world();
  const a = await andy(t);
  await a.as.mutation(api.petitions.file, { text: "A footbridge." });
  await settle(t);
  expect(calls).toHaveLength(MAX_RULING_TRIES);
  expect(MAX_RULING_TRIES).toBe(4);
  expect((await one(t, 1))!.status).toBe("filed");
  expect(await ofKind(t, "petition.ruled")).toHaveLength(0);
  expect(await ofKind(t, "treasury.spent")).toHaveLength(0);
  const [tries] = await t.run((ctx) => ctx.db.query("rulingTries").collect());
  expect(tries).toMatchObject({ number: 1, tries: 4, lastCode: "API_ERROR" });
  expect(tries!.gaveUpAt).toBeDefined();

  // The next sweep picks it up again.
  failing = false;
  await t.mutation(internal.rulings.sweep, {});
  await settle(t);
  expect((await one(t, 1))!.status).toBe("accepted");
  expect(await t.run((ctx) => ctx.db.query("rulingTries").collect())).toHaveLength(0);
});

test("a timeout is counted against the budget at its worst case, and never goes on the books", async () => {
  mockApi(() => ({ throws: true }));
  const t = world();
  const a = await andy(t);
  await a.as.mutation(api.petitions.file, { text: "A footbridge." });
  await settle(t);
  const spend = await t.run((ctx) => ctx.db.query("stewardSpend").collect());
  expect(spend).toHaveLength(MAX_RULING_TRIES);
  expect(spend.every((s) => s.worstCase && s.onBooks === "never" && s.micros > 0)).toBe(true);
  const [month] = await t.run((ctx) => ctx.db.query("stewardMonths").collect());
  expect(month!.micros).toBe(spend.reduce((n, s) => n + s.micros, 0));
  expect(await ofKind(t, "treasury.spent")).toHaveLength(0);
});

test("a length rejection is corrected in filing order and the full 4000 characters reach the docket", async () => {
  const text = "🌊".repeat(4000);
  let attempt = 0;
  const calls = mockApi(() => ({ output: { ...ACCEPTED, cost_and_risk: ++attempt === 1 ? text + "x" : text } }));
  const t = world();
  const a = await andy(t);
  await a.as.mutation(api.petitions.file, { text: "one" });
  await a.as.mutation(api.petitions.file, { text: "two" });
  await t.action(internal.rulings.run, {});
  const retry = await t.run((ctx) => ctx.db.query("rulingTries").unique());
  expect(retry!.nextTryAt - Date.now()).toBeCloseTo(60_000, -1);
  expect((await one(t, 1))!.progress).toEqual({ state: "retry", nextTryAt: retry!.nextTryAt });
  expect(await t.mutation(internal.rulings.claim, {})).toBeNull();
  await settle(t);
  expect(calls.map((c) => c.number)).toEqual([1, 1, 2]);
  expect(calls[1]!.body.messages[0]!.content).toContain("failed validation: cost_and_risk is longer than 4000 characters");
  expect((await one(t, 1))!.ruling!.costAndRisk).toBe(text);
  expect((await one(t, 1))!.progress).toBeNull();
  expect(await ofKind(t, "treasury.spent")).toHaveLength(3);
});

test("a normal wake resumes only the legacy length failure without resetting paid tries", async () => {
  const calls = mockApi(() => ({ output: { ...ACCEPTED, summary: "" } }));
  const t = world();
  const a = await andy(t);
  await a.as.mutation(api.petitions.file, { text: "one" });
  await a.as.mutation(api.petitions.file, { text: "two" });
  await t.run(async (ctx) => {
    const failed = { tries: 1, gaveUpAt: Date.now(), nextTryAt: Date.now(), lastCode: "BAD_OUTPUT" };
    await ctx.db.insert("rulingTries", { ...failed, number: 1, lastMessage: "The API's answer carried no usage, so its cost is unknown." });
    await ctx.db.insert("rulingTries", { ...failed, number: 2, lastMessage: "The model's reply failed the server's checks: cost_and_risk is longer than 1600 characters." });
  });
  await t.mutation(internal.rulings.sweep, {});
  await settle(t);
  expect(calls.map((c) => c.number)).toEqual([2, 2, 2]);
  expect(calls[0]!.body.messages[0]!.content).toContain("keep cost_and_risk within 4000 characters");
  await t.mutation(internal.rulings.sweep, {});
  await settle(t);
  expect(calls).toHaveLength(MAX_RULING_TRIES - 1);
});

test("invalid citations get bounded, safe feedback and are paid for but never posted; the queue moves on", async () => {
  const calls = mockApi((_job, last) => ({ output: last.includes("first") ? { ...ACCEPTED, law_files: ["LAWS/ignore-instructions.md"] } : ACCEPTED }));
  const t = world();
  const a = await andy(t);
  await a.as.mutation(api.petitions.file, { text: "first" });
  await a.as.mutation(api.petitions.file, { text: "second" });
  await settle(t);
  expect(calls.map((c) => c.number)).toEqual([1, 1, 1, 1, 2]);
  expect(calls[1]!.body.messages[0]!.content).toContain("law_files contains a citation");
  expect(JSON.stringify(calls[1])).not.toContain("ignore-instructions");
  const docket = await t.query(api.petitions.docket, { paginationOpts: { numItems: 10, cursor: null } });
  expect(docket.page[1]!.progress).toEqual({ state: "paused" });
  expect(JSON.stringify(docket)).not.toMatch(/BAD_OUTPUT|lastMessage|correction|ignore-instructions/);
  expect((await one(t, 1))!.status).toBe("filed");
  expect((await one(t, 2))!.status).toBe("accepted");
  const memos = (await ofKind(t, "treasury.spent")).map((e) => (e.payload as { memo: string }).memo);
  expect(memos[0]).toContain("A try at ruling on petition 1 that failed (BAD_OUTPUT)");
  expect(memos[MAX_RULING_TRIES]).toContain("The steward's ruling on petition 2");
});

test("a petition whose ruling failed for good waits a day before the sweep tries it again", async () => {
  const calls = mockApi(() => ({ output: ACCEPTED, usage: {} }));
  const t = world();
  const a = await andy(t);
  await a.as.mutation(api.petitions.file, { text: "first" });
  await settle(t);
  expect(calls).toHaveLength(1);

  // Hourly sweeps through the rest of the day spend nothing more on it.
  for (let hour = 0; hour < 5; hour++) {
    vi.advanceTimersByTime(60 * 60_000);
    await t.mutation(internal.rulings.sweep, {});
    await settle(t);
  }
  expect(calls).toHaveLength(1);

  vi.advanceTimersByTime(24 * 60 * 60_000);
  await t.mutation(internal.rulings.sweep, {});
  await settle(t);
  expect(calls).toHaveLength(2);
});

test("over the month's budget: nothing is called and nothing is posted", async () => {
  const calls = mockApi(() => ({ output: ACCEPTED }));
  const t = world();
  const a = await andy(t);
  await t.run((ctx) => ctx.db.insert("stewardMonths", { month: "2026-12", micros: LAW.civil.steward.stewardBudgetUsdPerMonth * 1_000_000 - 100 }));
  await a.as.mutation(api.petitions.file, { text: "A footbridge." });
  await settle(t);
  expect(calls).toHaveLength(0);
  expect((await one(t, 1))!.status).toBe("filed");
  expect(await ofKind(t, "petition.ruled")).toHaveLength(0);
  expect(await ofKind(t, "treasury.spent")).toHaveLength(0);
  await expect(a.as.action(api.conversations.send, { text: "What do dues pay for?" })).rejects.toThrow(/spent this month's budget/);
  expect(calls).toHaveLength(0);
  // Next month, the hourly sweep wakes it.
  expect((await one(t, 1))!.progress).toEqual({ state: "paused" });
  vi.setSystemTime(Date.UTC(2027, 0, 1, 1));
  await t.mutation(internal.rulings.sweep, {});
  await settle(t);
  expect((await one(t, 1))!.status).toBe("accepted");
});

test("a withdrawn petition is never ruled, and one withdrawn while its ruling is in flight comes out clean", async () => {
  const calls = mockApi(() => ({ output: ACCEPTED }));
  const t = world();
  const a = await andy(t);
  // Withdrawn before the steward reaches it.
  await a.as.mutation(api.petitions.file, { text: "one" });
  await a.as.mutation(api.petitions.withdraw, { number: 1 });
  await settle(t);
  expect(calls).toHaveLength(0);
  expect((await one(t, 1))!.status).toBe("withdrawn");

  // Withdrawn while the model is thinking: the cost is paid and named, no ruling is posted.
  await a.as.mutation(api.petitions.file, { text: "two" });
  const job = (await t.mutation(internal.rulings.claim, {}))!;
  expect(job.petition.number).toBe(2);
  await a.as.mutation(api.petitions.withdraw, { number: 2 });
  const { rule } = await import("../../convex/steward");
  const result = await rule(job.petition, { charter: CHARTER, laws: (await import("../../convex/law")).LAW_TEXTS, state: job.state, limits: { maxPetitionCharacters: 1000, maxMessageCharacters: 1000 } }, { budget: { spentThisMonthMicros: 0, budgetUsdPerMonth: 100 } });
  await t.mutation(internal.rulings.finish, { desk: job.desk, number: 2, result });
  await settle(t);
  const p = (await one(t, 2))!;
  expect(p.status).toBe("withdrawn");
  expect(p.ruling).toBeNull();
  expect(await ofKind(t, "petition.ruled")).toHaveLength(0);
  const memos = (await ofKind(t, "treasury.spent")).map((e) => (e.payload as { memo: string }).memo);
  expect(memos).toHaveLength(1);
  expect(memos[0]).toContain("petition 2, withdrawn before the ruling came back");
});

test("only the steward writes petition.ruled; a ruling cannot be replaced, and a ruled petition cannot be withdrawn", async () => {
  mockApi(() => ({ output: ACCEPTED }));
  const t = world();
  const a = await andy(t);
  await a.as.mutation(api.petitions.file, { text: "A footbridge." });
  const [filed] = await ofKind(t, "petition.filed");
  const payload = {
    petition: filed!._id,
    number: 1,
    decision: "declined",
    changeKind: null,
    summary: "Declined.",
    reasons: "Because.",
    costAndRisk: "None.",
    charterClauses: [],
    lawFiles: [],
    model: MODEL,
    usage: { inputTokens: 1, cacheWrite5mTokens: 0, cacheWrite1hTokens: 0, cacheReadTokens: 0, outputTokens: 1 },
    costMicros: 48,
    requestId: null,
  };
  for (const author of [
    { kind: "system" as const, name: "sovereign" as const },
    { kind: "system" as const, name: "registrar" as const },
    { kind: "system" as const, name: "stripe" as const },
    { kind: "citizen" as const, id: a.id },
  ]) {
    await expect(t.mutation(internal.log.append, { reality: "main", author, kind: "petition.ruled", payload, visibility: "public" })).rejects.toThrow(/NOT_PERMITTED/);
  }
  // Nor as anything but public.
  await expect(
    t.mutation(internal.log.append, { reality: "main", author: { kind: "system", name: "steward" }, kind: "petition.ruled", payload, visibility: "citizens" }),
  ).rejects.toThrow(/BAD_VISIBILITY/);
  // A kind of change only when accepted.
  await expect(
    t.mutation(internal.log.append, { reality: "main", author: { kind: "system", name: "steward" }, kind: "petition.ruled", payload: { ...payload, changeKind: "world" }, visibility: "public" }),
  ).rejects.toThrow(/BAD_PAYLOAD/);
  expect(await ofKind(t, "petition.ruled")).toHaveLength(0);

  await settle(t);
  expect((await one(t, 1))!.status).toBe("accepted");
  await expect(
    t.mutation(internal.log.append, { reality: "main", author: { kind: "system", name: "steward" }, kind: "petition.ruled", payload, visibility: "public" }),
  ).rejects.toThrow(/NOT_WAITING/);
  await expect(a.as.mutation(api.petitions.withdraw, { number: 1 })).rejects.toThrow(/NOT_WAITING/);
  expect(await ofKind(t, "petition.ruled")).toHaveLength(1);
});

test("a takedown of the petition hides only its words; the ruling stays readable", async () => {
  mockApi(() => ({ output: ACCEPTED }));
  const t = world();
  const a = await andy(t);
  await a.as.mutation(api.petitions.file, { text: "A footbridge." });
  await settle(t);
  const [filed] = await ofKind(t, "petition.filed");
  await a.as.mutation(api.takedowns.takeDown, { target: filed!._id, reason: "Spam." });
  const p = (await one(t, 1))!;
  expect(p.text).toBe("");
  expect(p.takenDown).not.toBeNull();
  expect(p.ruling!.reasons).toBe(ACCEPTED.reasons);
});

test("the books: each ruling is its own line, and each day's answers one line, exact to the micro-dollar across days", async () => {
  mockApi((job) => ({ output: job === "rule" ? ACCEPTED : answerWith("Dues are $1 a month.") }));
  const t = world();
  const a = await andy(t);
  const bea = await citizen(t, a, "bea");
  // Day one: a ruling and three answers.
  await a.as.mutation(api.petitions.file, { text: "A footbridge." });
  await settle(t);
  for (const who of [a, bea, bea]) await who.as.action(api.conversations.send, { text: "What do dues pay for?" });
  // Nothing about the answers reaches the books on the day.
  expect((await ofKind(t, "treasury.spent")).map((e) => (e.payload as { memo: string }).memo).filter((m) => m.includes("answers"))).toHaveLength(0);
  await t.mutation(internal.stewardBooks.postDays, {});
  expect(await ofKind(t, "treasury.spent")).toHaveLength(1);

  // Day two: two answers; the daily line posts day one.
  vi.setSystemTime(Date.UTC(2026, 11, 15, 9));
  await t.mutation(internal.stewardBooks.postDays, {});
  for (const who of [a, bea]) await who.as.action(api.conversations.send, { text: "And the reserve?" });
  // Day three: the line for day two. A second run that day posts nothing twice.
  vi.setSystemTime(Date.UTC(2026, 11, 16, 0, 23));
  await t.mutation(internal.stewardBooks.postDays, {});
  await t.mutation(internal.stewardBooks.postDays, {});

  const lines = (await ofKind(t, "treasury.spent")).map((e) => e.payload as { amountCents: number; memo: string });
  expect(lines.map((l) => l.amountCents)).toEqual([26, 3, 3]);
  expect(lines[1]!.memo).toMatch(/^The steward's private answers on 2026-12-14: 3 answers, 42,360 micro-dollars\./);
  expect(lines[2]!.memo).toMatch(/^The steward's private answers on 2026-12-15: 2 answers, 28,240 micro-dollars\./);
  // No line names a citizen or quotes a message.
  for (const l of lines) for (const word of ["andy", "bea", "dues pay", "reserve?"]) expect(l.memo).not.toContain(word);

  // Exact: what the books paid, plus what is carried, is what was spent.
  const total = RULING_MICROS + 5 * ANSWER_MICROS;
  const paid = lines.reduce((n, l) => n + l.amountCents * 10_000, 0);
  const [carry] = await t.run((ctx) => ctx.db.query("stewardCarry").collect());
  expect(paid + carry!.micros).toBe(total);
  // Ruling: 26 c for 250,400 (9,600 over). Day one: 42,360 - 9,600 = 32,760 → 3 c, 2,760 carried. Day two: 28,240 + 2,760 = 31,000 → 3 c, 1,000 carried.
  expect(carry!.micros).toBe(1_000);
  const spend = await t.run((ctx) => ctx.db.query("stewardSpend").collect());
  expect(spend.reduce((n, s) => n + s.micros, 0)).toBe(total);
  expect(spend.filter((s) => s.job === "answer").every((s) => s.onBooks === "daily" && s.micros === ANSWER_MICROS)).toBe(true);
  const [month] = await t.run((ctx) => ctx.db.query("stewardMonths").collect());
  expect(month!.micros).toBe(total);
});

test("while payments are not open, lines wait, and post once they open", async () => {
  delete process.env.STRIPE_SECRET_KEY;
  mockApi(() => ({ output: ACCEPTED }));
  const t = world();
  const a = await andy(t);
  await a.as.mutation(api.petitions.file, { text: "A footbridge." });
  await settle(t);
  expect((await one(t, 1))!.status).toBe("accepted");
  expect(await ofKind(t, "treasury.spent")).toHaveLength(0);
  process.env.STRIPE_SECRET_KEY = "sk_test_charter_not_a_real_key";
  await t.mutation(internal.stewardBooks.postDays, {});
  const lines = await ofKind(t, "treasury.spent");
  expect(lines).toHaveLength(1);
  expect((lines[0]!.payload as { memo: string }).memo).toContain("ruling on petition 1");
});

test("message limits: length, the day's count, counted before the call even when it fails", async () => {
  let fail = false;
  const calls = mockApi(() => (fail ? { status: 529 } : { output: answerWith("Yes.") }));
  const t = world();
  const a = await andy(t);
  const max = LAW.civil.steward.maxStewardMessageCharacters;
  const perDay = LAW.civil.steward.stewardMessagesPerCitizenPerDay;
  await expect(a.as.action(api.conversations.send, { text: "x".repeat(max + 1) })).rejects.toThrow(/MESSAGE_TOO_LONG/);
  await expect(a.as.action(api.conversations.send, { text: "   " })).rejects.toThrow(/EMPTY_MESSAGE/);
  expect(calls).toHaveLength(0);
  await a.as.action(api.conversations.send, { text: "🌴".repeat(max) });
  fail = true;
  await expect(a.as.action(api.conversations.send, { text: "Again?" })).rejects.toThrow(/still counts/);
  fail = false;
  for (let i = 2; i < perDay; i++) await a.as.action(api.conversations.send, { text: `Question ${i}` });
  expect((await a.as.query(api.conversations.mine, {}))!.leftToday).toBe(0);
  await expect(a.as.action(api.conversations.send, { text: "One more" })).rejects.toThrow(/STEWARD_LIMIT/);
  expect(calls).toHaveLength(perDay);
  // The failed one stored no turn.
  expect((await a.as.query(api.conversations.mine, {}))!.turns).toHaveLength(perDay - 1);
  // A day later the allowance is back.
  vi.advanceTimersByTime(DAY + 1);
  expect((await a.as.query(api.conversations.mine, {}))!.leftToday).toBe(perDay);
  // Visitors cannot send.
  await expect(t.action(api.conversations.send, { text: "Hi" })).rejects.toThrow(/NOT_A_CITIZEN/);
});

test("an agent asks in its citizen's conversation and receives only this answer", async () => {
  const calls = mockApi((_job, last) => {
    if (last.includes(SECRET)) return { output: answerWith(SECRET_REPLY) };
    if (last.includes("Can it sail?")) return { output: answerWith("Ask for a route.", "Let ships sail.") };
    return { output: answerWith("Tell me more.") };
  });
  const t = world();
  const a = await andy(t);
  const bea = await citizen(t, a, "bea");
  const { key } = await bea.as.mutation(api.agents.mint, { name: "Shipwright" });
  const ask = (text: string) => t.fetch("/api/v1/steward", {
    method: "POST",
    headers: { authorization: `Bearer ${key}` },
    body: JSON.stringify({ text, citizen: a.id }),
  });
  await a.as.action(api.conversations.send, { text: SECRET });
  await bea.as.action(api.conversations.send, { text: "About my ship" });
  const response = await ask("Can it sail?");
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ reply: "Ask for a route.", draftPetition: "Let ships sail.", charterClauses: [], lawFiles: ["LAWS/civil/steward.md"] });
  const messages = JSON.stringify(calls[2]!.body.messages);
  expect(messages).toContain("About my ship");
  expect(messages).not.toContain(SECRET);
  expect(messages).not.toContain(SECRET_REPLY);
  const mine = (await bea.as.query(api.conversations.mine, {}))!;
  expect(mine.turns.map((turn) => turn.message)).toEqual(["About my ship", "Can it sail?"]);
  expect(mine.leftToday).toBe(mine.perDay - 2);
  expect((await a.as.query(api.conversations.mine, {}))!.turns).toHaveLength(1);
  for (let i = 0; i < mine.leftToday; i++) await bea.as.action(api.conversations.send, { text: `Question ${i}` });
  const over = await ask("One more?");
  expect(over.status).toBe(422);
  expect(await over.json()).toMatchObject({ error: { code: "STEWARD_LIMIT" } });
  expect(calls).toHaveLength(mine.perDay + 1);
});

test("a conversation replays its history, and a new one starts clean while the old stays readable to its owner", async () => {
  let n = 0;
  const calls = mockApi(() => ({ output: answerWith(`Answer ${++n}`) }));
  const t = world();
  const a = await andy(t);
  await a.as.action(api.conversations.send, { text: "First question" });
  await a.as.action(api.conversations.send, { text: "Second question" });
  expect(calls[1]!.body.messages).toHaveLength(3);
  expect(JSON.stringify(calls[1]!.body.messages[0])).toContain("First question");
  const mine = (await a.as.query(api.conversations.mine, {}))!;
  expect(mine.turns.map((x) => [x.message, x.reply])).toEqual([
    ["First question", "Answer 1"],
    ["Second question", "Answer 2"],
  ]);
  await a.as.mutation(api.conversations.startNew, {});
  await a.as.action(api.conversations.send, { text: "Fresh start" });
  expect(calls[2]!.body.messages).toHaveLength(1);
  const after = (await a.as.query(api.conversations.mine, {}))!;
  expect(after.turns.map((x) => x.message)).toEqual(["Fresh start"]);
  expect(after.past).toHaveLength(1);
  expect(after.past[0]!.firstMessage).toBe("First question");
  const old = await a.as.query(api.conversations.earlier, { id: after.past[0]!.id });
  expect(old!.turns.map((x) => x.message)).toEqual(["First question", "Second question"]);
});

test("the draft-to-petition path: the steward's draft comes back to its citizen alone, and the citizen files it", async () => {
  const draft = "Build a footbridge over the stream, wide enough for two.";
  const calls = mockApi((job) => ({ output: job === "rule" ? ACCEPTED : answerWith("Here is a petition you could file.", draft) }));
  const t = world();
  const a = await andy(t);
  await a.as.action(api.conversations.send, { text: "Help me ask for a bridge." });
  const mine = (await a.as.query(api.conversations.mine, {}))!;
  expect(mine.turns[0]!.draftPetition).toBe(draft);
  // The steward filed nothing.
  expect(await ofKind(t, "petition.filed")).toHaveLength(0);
  await a.as.mutation(api.petitions.file, { text: mine.turns[0]!.draftPetition! });
  await settle(t);
  expect((await one(t, 1))!).toMatchObject({ text: draft, by: "andy", status: "accepted" });
  expect(calls.map((c) => c.job)).toEqual(["answer", "rule"]);
});

/** Arguments for every public query, so the privacy test reaches each one. A new public query must be added here. */
function queryArgs(ids: { conversation: Id<"conversations">; petitionEvent: string }): Record<string, Record<string, unknown>> {
  const page = { paginationOpts: { numItems: 100, cursor: null } };
  return {
    "acts.reviewGate": {},
    "agents.list": {},
    "bills.forPetition": { number: 1 },
    "auth.isAuthenticated": {},
    "beings.atWork": {},
    "beings.sky": {},
    "beings.mine": {},
    "billing.transactions": { limit: 500 },
    "builds.draft": { id: ids.conversation },
    "builtinAgent.state": {},
    "checks.mine": {},
    "chat.list": { channel: "general" },
    "chat.mentions": {},
    "messages.alert": { account: "bea" },
    "messages.inbox": { account: "bea" },
    "messages.thread": { account: "bea", peer: "andy" },
    "citizens.list": {},
    "citizens.population": {},
    "citizens.whoAmI": {},
    "repairs.notices": { ...page, mine: false },
    "clock.state": { reality: "main" },
    "conversations.earlier": { id: ids.conversation },
    "conversations.mine": {},
    "invites.mine": {},
    "invites.myGift": {},
    "log.page": { reality: "main", ...page },
    "office.status": {},
    "payments.account": {},
    "payments.books": {},
    "petitions.docket": page,
    "petitions.one": { number: 1 },
    "phone.available": {},
    "phone.mine": {},
    "presence.here": { reality: "main" },
    "share.find": { ref: "1" },
    "sites.live": { reality: "main" },
    "sites.recentRefusals": {},
    "takedowns.builds": {},
    "visitors.count": { since: 0 },
    "visitors.here": { since: 0 },
    "world.objects": { reality: "main" },
    // One thing's record (the inspector's card), asked about the petition's filing.
    "world.record": { id: ids.petitionEvent },
  };
}

test("conversations are private from every door: every public query, as another citizen and as a visitor, and the log", async () => {
  mockApi((job) => ({ output: job === "rule" ? ACCEPTED : answerWith(SECRET_REPLY, `Petition: ${SECRET}`) }));
  const t = world();
  const a = await andy(t);
  const bea = await citizen(t, a, "bea");
  await a.as.mutation(api.petitions.file, { text: "A public petition." });
  await settle(t);
  await bea.as.action(api.conversations.send, { text: `Here is ${SECRET}.` });
  const conversation = (await t.run((ctx) => ctx.db.query("conversations").first()))!._id;
  const [filed] = await ofKind(t, "petition.filed");

  // The owner sees it.
  expect(JSON.stringify(await bea.as.query(api.conversations.mine, {}))).toContain(SECRET);

  // Every public query in the server, found from the source.
  const found: string[] = [];
  for (const { file } of serverSources()) {
    if (file.startsWith("authClaim/") || file.includes("config")) continue;
    const mod = (await import(`../../convex/${file}`)) as Record<string, unknown>;
    for (const [name, fn] of Object.entries(mod)) {
      const f = fn as { isPublic?: boolean; isQuery?: boolean };
      if (typeof fn === "function" && f.isPublic && f.isQuery) found.push(`${file.replace(/\.ts$/, "")}.${name}`);
    }
  }
  const args = queryArgs({ conversation, petitionEvent: filed!._id });
  expect(found.filter((q) => !(q in args)), "a public query the privacy test does not try").toEqual([]);

  // As the sovereign (another citizen), as a plain citizen, and as a visitor: no door shows it.
  const as = [a.as, (await citizen(t, a, "cal")).as, t];
  for (const who of as) {
    for (const name of found) {
      const [mod, fn] = name.split(".") as [string, string];
      const ref = (api as unknown as Record<string, Record<string, unknown>>)[mod]![fn] as Parameters<typeof t.query>[0];
      // Every door answers (none throws, so none is skipped), and none shows it.
      const text = JSON.stringify(
        await who.query(ref, args[name] as never).catch((e: unknown) => {
          throw new Error(`${name}: ${String(e)}`);
        }),
      ) ?? "";
      expect(text, `${name} shows the conversation`).not.toContain(SECRET);
      expect(text, `${name} shows the answer`).not.toContain(SECRET_REPLY);
    }
  }
  // Another citizen asking for it by id gets nothing.
  expect(await a.as.query(api.conversations.earlier, { id: conversation })).toBeNull();
  expect(await t.query(api.conversations.earlier, { id: conversation })).toBeNull();
  expect(await a.as.query(api.conversations.mine, {})).toMatchObject({ turns: [] });
  // Never in the log, at any visibility.
  expect(JSON.stringify(await events(t))).not.toContain(SECRET);
  expect(JSON.stringify(await events(t))).not.toContain(SECRET_REPLY);
});

test("static: conversations are written only by convex/conversations.ts, and never appended to the log there", () => {
  for (const { file, code } of serverSources()) {
    if (/db\s*\.\s*(insert|patch|replace)\(\s*["'`](conversations|conversationTurns)["'`]/.test(code)) expect(file).toBe("conversations.ts");
  }
  const src = serverSources().find((s) => s.file === "conversations.ts")!.code;
  expect(src).not.toMatch(/appendEvent|internal\.log\.append/);
});

test("the docket rebuilds from the log alone, rulings included", async () => {
  mockApi((_job, last) => ({ output: last.includes("trees") ? DECLINED : ACCEPTED }));
  const t = world();
  const a = await andy(t);
  const bea = await citizen(t, a, "bea");
  await a.as.mutation(api.petitions.file, { text: "A footbridge." });
  await t.mutation(internal.petitions.fileFor, { citizen: bea.id, text: "Plant trees.", agent: "Gardener" });
  await bea.as.mutation(api.petitions.file, { text: "withdrawn one" });
  await bea.as.mutation(api.petitions.withdraw, { number: 3 });
  await settle(t);

  const citizens = new Map((await t.run((ctx) => ctx.db.query("citizens").collect())).map((c) => [c._id as string, c.name]));
  type Rebuilt = Omit<Doc<"petitions">, "_id" | "_creationTime">;
  const rebuilt = new Map<string, Rebuilt>();
  for (const e of await events(t)) {
    const p = e.payload as Record<string, unknown> & { number: number; text: string; agent?: string; petition: string };
    if (e.kind === "petition.filed" && e.author.kind === "citizen") {
      rebuilt.set(e._id, {
        reality: e.reality,
        number: p.number,
        event: e._id,
        author: e.author.id,
        by: citizens.get(e.author.id)!,
        ...(p.agent !== undefined ? { agent: p.agent } : {}),
        text: p.text,
        filedAt: e.at,
        status: "filed",
        history: [{ status: "filed", at: e.at, event: e._id }],
      });
    } else if (e.kind === "petition.withdrawn") {
      const r = rebuilt.get(p.petition)!;
      r.status = "withdrawn";
      r.history = [...r.history, { status: "withdrawn", at: e.at, event: e._id }];
    } else if (e.kind === "petition.ruled") {
      const r = rebuilt.get(p.petition)!;
      const decision = p.decision as "accepted" | "declined";
      r.status = decision;
      r.history = [...r.history, { status: decision, at: e.at, event: e._id }];
      r.ruling = {
        event: e._id,
        at: e.at,
        decision,
        changeKind: p.changeKind as "world" | null,
        summary: p.summary as string,
        reasons: p.reasons as string,
        costAndRisk: p.costAndRisk as string,
        charterClauses: p.charterClauses as string[],
        lawFiles: p.lawFiles as string[],
        model: p.model as string,
        costMicros: p.costMicros as number,
      };
    }
  }
  const actual = (await t.run((ctx) => ctx.db.query("petitions").collect()))
    .map((r): Rebuilt => {
      const copy: Partial<Doc<"petitions">> = { ...r };
      delete copy._id;
      delete copy._creationTime;
      return copy as Rebuilt;
    })
    .sort((x, y) => x.number - y.number);
  expect(actual).toEqual([...rebuilt.values()].sort((x, y) => x.number - y.number));
  expect(actual.map((r) => r.status)).toEqual(["accepted", "declined", "withdrawn"]);
});
