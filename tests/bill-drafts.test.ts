import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, internal } from "../convex/_generated/api";
import { LAW } from "../convex/law";
import { parseReviewDocument } from "../convex/github";
import { clearBillsEnv, deliver, HEAD, ofKind, pullRequestPayload, REPO, reviewDocument, ruled, setBillsEnv, withCitizen } from "./bills-fixture";
import type { World } from "./setup";

const model = "claude-fable-5-2";
const maxMicros = 5_000_000;
const request = { runId: "101", model, maxMicros };
const worker = "test-only-drafting-worker";

function post(t: World, action: "claim" | "finish", body: object, token = worker) {
  return t.fetch(`/api/v1/bills/${action}`, {
    method: "POST", headers: { authorization: `Bearer ${token}` }, body: JSON.stringify(body),
  });
}

function startOffice() {
  vi.stubEnv("ANTHROPIC_API_KEY", "test-only");
  vi.stubEnv("HOLO_STEWARD_MODEL", model);
  vi.stubEnv("HOLO_STEWARD_HELPER_MODEL", model);
  vi.stubEnv("HOLO_CHARTER_SHA256", createHash("sha256").update(readFileSync("CHARTER.md")).digest("hex"));
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(Date.UTC(2026, 11, 14));
  vi.stubEnv("HOLO_DRAFT_TOKEN", worker);
  vi.stubEnv("HOLO_DRAFT_DISPATCH_TOKEN", "test-only-dispatch");
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_not_real");
  vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 204 })));
});

afterEach(() => {
  clearBillsEnv();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

test("only a committed law acceptance wakes GitHub, with bounded recovery even for lost 204s", async () => {
  const { t, andy } = await withCitizen();
  await ruled(t, andy, "Plant a tree.", "accepted", "world");
  await ruled(t, andy, "Already in progress.", "accepted", "natural_law");
  await ruled(t, andy, "Decline this.", "declined", null);
  startOffice();
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(fetch).not.toHaveBeenCalled();
  vi.stubEnv("ANTHROPIC_API_KEY", undefined);
  await ruled(t, andy, "Private to the dispatch payload.", "accepted", "civil_law");
  await ruled(t, andy, "Also waiting.", "accepted", "natural_law");
  startOffice();
  expect(fetch).not.toHaveBeenCalled();
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(fetch).toHaveBeenCalledTimes(3);
  expect(fetch).toHaveBeenCalledWith("https://api.github.com/repos/andyszy/holo-sovereign/dispatches",
    expect.objectContaining({ method: "POST", body: '{"event_type":"holo-bill-ready"}', redirect: "error" }));
});

test("a refusal stays on the handoff but never reopens automatic drafting", async () => {
  const { t, andy } = await withCitizen();
  await ruled(t, andy, "Allow bridges.", "accepted", "natural_law");
  const url = "https://github.com/holo-test/holo/pull/7";
  await t.mutation(internal.bills.pullRequest, {
    delivery: "open", action: "opened", petition: 1, pr: 7, url, branch: "bill/1-bridge", headSha: HEAD, draft: false, mergeSha: null,
  });
  const parsed = parseReviewDocument(JSON.stringify(reviewDocument({ verdict: "fail", grounds: ["beyond_the_petition"] })));
  if (!parsed.ok) throw new Error(parsed.reason);
  await t.mutation(internal.bills.review, {
    delivery: "review", checkRun: 1, petition: 1, pr: 7, url, headSha: HEAD, review: parsed.doc.review,
  });
  startOffice();
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect((await t.query(api.petitions.one, { number: 1 }))?.handoff).toBe("follow_up");
  expect(await (await post(t, "claim", request)).json()).toEqual({ claim: null });
  expect(fetch).not.toHaveBeenCalled();
});

test("a signed outside contribution holds the paid claim until the private qualification window ends", async () => {
  const { t, andy } = await withCitizen();
  await ruled(t, andy, "Allow bridges.", "accepted", "natural_law");
  startOffice();
  setBillsEnv();
  const payload = pullRequestPayload("opened", { branch: "spectra/bridges", headRepo: "sryanr/holo", draft: false });
  const contribution = {
    ...payload, repository: { ...payload.repository, id: 1496411180 },
    pull_request: {
      ...payload.pull_request,
      head: { ...payload.pull_request.head, repo: { id: 1500070670, full_name: "sryanr/holo" } },
      base: { ...payload.pull_request.base, repo: { id: 1496411180, full_name: REPO } },
    },
  };
  expect((await deliver(t, "pull_request", contribution)).text).toBe("contribution queued");
  expect(await (await post(t, "claim", request)).json()).toEqual({ claim: null });
  expect(await t.run((ctx) => ctx.db.query("billDrafts").collect())).toHaveLength(0);
  vi.setSystemTime(Date.now() + 46 * 60_000);
  const { claim } = await (await post(t, "claim", request)).json();
  expect(claim).toMatchObject({ number: 1 });
});

test("one worker reserves the full limit, settles exactly once and wakes the next first draft", async () => {
  const { t, andy } = await withCitizen();
  for (let n = 1; n <= 6; n++) await ruled(t, andy, `Change ${n}`, "accepted", "natural_law");
  const fourth = await t.query(api.petitions.one, { number: 4 });
  await t.mutation(internal.takedowns.takeDownFor, { target: fourth!.id, reason: "Removed." });
  startOffice();
  expect((await post(t, "claim", request, "wrong")).status).toBe(401);
  expect((await post(t, "claim", { ...request, maxMicros: 1 })).status).toBe(400);
  const results = await Promise.all(["101", "102"].map(async (runId) => (await post(t, "claim", { ...request, runId })).json()));
  const claims = results.flatMap((r) => r.claim ? [r.claim] : []);
  expect(claims).toHaveLength(1);
  expect(claims[0]).toMatchObject({ number: 1, text: "Change 1", maxMicros, ruling: { changeKind: "natural_law", reasons: "The reasons." } });
  const month = () => t.run((ctx) => ctx.db.query("stewardMonths").unique());
  expect((await month())?.micros).toBe(maxMicros);
  await t.finishInProgressScheduledFunctions();
  const done = { id: claims[0].id, outcome: "opened", pr: 13, costMicros: 12345 };
  expect((await post(t, "finish", done, "wrong")).status).toBe(401);
  expect((await post(t, "finish", { ...done, costMicros: -1 })).status).toBe(400);
  expect(await (await post(t, "finish", done)).json()).toEqual({ ok: true });
  expect((await post(t, "finish", done)).status).toBe(200);
  expect((await post(t, "finish", { ...done, costMicros: 0 })).status).toBe(409);
  expect((await month())?.micros).toBe(12345);
  expect(await ofKind(t, "treasury.spent")).toHaveLength(1);
  expect(await ofKind(t, "bill.opened")).toHaveLength(0);
  expect((await t.query(api.petitions.one, { number: 1 }))?.handoff).toBe("first");
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(fetch).toHaveBeenCalled();
  const replay = results[0].claim ? "101" : "102";
  expect(await (await post(t, "claim", { ...request, runId: replay })).json()).toEqual({ claim: null });
  for (const number of [3, 5]) {
    const { claim } = await (await post(t, "claim", { ...request, runId: String(number) })).json();
    expect(claim.number).toBe(number);
    const outcome = number === 3 ? "skipped" : "failed";
    expect((await post(t, "finish", { id: claim.id, outcome, costMicros: number === 3 ? 0 : null })).status).toBe(200);
  }
  expect((await month())?.micros).toBe(maxMicros + 12345);
  expect(await (await post(t, "claim", { ...request, runId: "200" })).json()).toEqual({ claim: null });
});

test("budget waits for UTC rollover; an expired worker cannot be replaced but can settle its original month", async () => {
  const { t, andy } = await withCitizen();
  await ruled(t, andy, "Allow bridges.", "accepted", "civil_law");
  startOffice();
  const budget = LAW.civil.steward.stewardBudgetUsdPerMonth * 1_000_000;
  await t.run((ctx) => ctx.db.insert("stewardMonths", { month: "2026-12", micros: budget - maxMicros + 1 }));
  expect(await (await post(t, "claim", request)).json()).toEqual({ claim: null });
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(new Date().toISOString().slice(0, 7)).toBe("2027-01");
  const { claim } = await (await post(t, "claim", request)).json();
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(await (await post(t, "claim", { ...request, runId: "202" })).json()).toEqual({ claim: null });
  expect(await t.run((ctx) => ctx.db.query("stewardSpend").unique())).toMatchObject({ worstCase: true, micros: maxMicros });
  vi.setSystemTime(Date.UTC(2027, 1, 1));
  expect((await post(t, "finish", { id: claim.id, outcome: "failed", costMicros: 345 })).status).toBe(200);
  expect(await t.run((ctx) => ctx.db.query("stewardMonths").collect())).toMatchObject([
    { month: "2026-12", micros: budget - maxMicros + 1 }, { month: "2027-01", micros: 345 },
  ]);
});
