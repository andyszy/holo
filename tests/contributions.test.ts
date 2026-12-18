import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, internal } from "../convex/_generated/api";
import { deliver, HEAD, ofKind, pullRequestPayload, ruled, setBillsEnv, clearBillsEnv, withCitizen } from "./bills-fixture";

const TARGET_REPO = "andyszy/holo";
const fork = { id: 1500070670, full_name: "sryanr/holo" };
const base = { id: 1496411180, full_name: TARGET_REPO };

function contributorPR(petition: number, pr: number, action = "opened") {
  const body = petition === 8
    ? "Petition: 8\n\nProposed implementation for Spectra's personal flight petition. This is a fork contribution for maintainer review. Please use it as a reference if an official bill is already being drafted."
    : "Petition: 9\n\nProposed implementation for Spectra's photo booth petition. This is a fork contribution for maintainer review. If an official bill is already in progress, please feel free to draw on this implementation.";
  const payload = pullRequestPayload(action, {
    pr, body, repo: TARGET_REPO, branch: petition === 8 ? "spectra/flight" : "spectra/private-photo-booths",
    headRepo: fork.full_name, draft: false,
  });
  return {
    ...payload,
    repository: { ...payload.repository, id: base.id },
    pull_request: {
      ...payload.pull_request,
      head: { ...payload.pull_request.head, repo: fork },
      base: { ...payload.pull_request.base, repo: base },
    },
  };
}

async function ninePetitions() {
  const { t, andy } = await withCitizen();
  for (let n = 1; n <= 9; n++) await ruled(t, andy, `Petition ${n} asks for a law change.`, "accepted", "civil_law");
  return t;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(Date.UTC(2026, 11, 16));
  setBillsEnv();
  process.env.HOLO_BILLS_REPO = TARGET_REPO;
  vi.stubEnv("HOLO_DRAFT_DISPATCH_TOKEN", "test-only-private-dispatch");
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_not_real");
  vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 204 })));
});

afterEach(() => {
  clearBillsEnv();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

test("fork PRs shaped like #37 and #38 wake the private worker, never the official docket or paid drafter", async () => {
  const t = await ninePetitions();
  for (const [petition, pr] of [[8, 37], [9, 38]] as const) {
    const payload = contributorPR(petition, pr);
    const first = await deliver(t, "pull_request", payload);
    expect(first).toMatchObject({ status: 200, text: "contribution queued" });
    expect((await deliver(t, "pull_request", payload, { delivery: first.delivery })).text).toBe("already recorded");
    expect((await deliver(t, "pull_request", contributorPR(petition, pr, "edited"))).text).toBe("already queued");
  }
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(fetch).toHaveBeenCalledTimes(2);
  for (const [index, pr] of [37, 38].entries()) {
    const [url, options] = vi.mocked(fetch).mock.calls[index]!;
    expect(url).toBe("https://api.github.com/repos/andyszy/holo-sovereign/dispatches");
    expect(options).toMatchObject({ method: "POST", redirect: "error" });
    expect(JSON.parse(String(options?.body))).toMatchObject({
      event_type: "holo-contribution-ready",
      client_payload: { repository: TARGET_REPO, pr, head_sha: HEAD },
    });
    expect(String(options?.body)).not.toContain("Proposed implementation");
  }
  expect(await t.run((ctx) => ctx.db.query("githubContributions").collect())).toMatchObject([
    { pr: 37, petition: 8, state: "sent" }, { pr: 38, petition: 9, state: "sent" },
  ]);
  expect(await ofKind(t, "bill.opened")).toHaveLength(0);
  expect(await t.run((ctx) => ctx.db.query("billDrafts").collect())).toHaveLength(0);
  expect((await t.query(api.petitions.one, { number: 8 }))?.handoff).toBe("first");
});

test("head updates dispatch once per revision, and obsolete retries cannot dispatch an old head", async () => {
  const t = await ninePetitions();
  const original = contributorPR(8, 37);
  expect((await deliver(t, "pull_request", original)).text).toBe("contribution queued");
  const updated = contributorPR(8, 37, "synchronize");
  updated.pull_request.head.sha = "b".repeat(40);
  expect((await deliver(t, "pull_request", updated)).text).toBe("contribution queued");
  expect((await deliver(t, "pull_request", updated)).text).toBe("already queued");
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(JSON.parse(String(vi.mocked(fetch).mock.calls[0]![1]?.body)).client_payload.head_sha).toBe("b".repeat(40));
});

test("a draft fork PR waits until ready for review before requesting intake", async () => {
  const t = await ninePetitions();
  const opened = contributorPR(8, 37);
  opened.pull_request.draft = true;
  expect((await deliver(t, "pull_request", opened)).text).toMatch(/^Ignored: /);
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(fetch).not.toHaveBeenCalled();
  expect(await t.run((ctx) => ctx.db.query("githubContributions").collect())).toHaveLength(0);

  const ready = contributorPR(8, 37, "ready_for_review");
  expect((await deliver(t, "pull_request", ready)).text).toBe("contribution queued");
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(await t.run((ctx) => ctx.db.query("githubContributions").unique())).toMatchObject({ state: "sent", pr: 37 });
});

test("correcting a petition or body at the same head dispatches again without duplicate deliveries", async () => {
  const t = await ninePetitions();
  const first = contributorPR(8, 37);
  const opened = await deliver(t, "pull_request", first);
  const startedAt = Date.now();
  const original = await t.run((ctx) => ctx.db.query("githubContributions").unique());
  await t.action(internal.contributions.dispatch, { id: original!._id, headSha: original!.headSha, bodyHash: original!.bodyHash });
  expect(Date.now() - startedAt).toBeLessThan(25 * 60_000);
  expect(fetch).toHaveBeenCalledTimes(1);
  const corrected = contributorPR(8, 37, "edited");
  corrected.pull_request.body = "Petition: 9\n\nCorrected petition and explanation.";
  expect((await deliver(t, "pull_request", corrected, { delivery: opened.delivery })).text).toBe("already recorded");
  const edited = await deliver(t, "pull_request", corrected);
  expect(edited.text).toBe("contribution queued");
  expect((await deliver(t, "pull_request", corrected)).text).toBe("already queued");
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(await t.run((ctx) => ctx.db.query("githubContributions").unique())).toMatchObject({ petition: 9, state: "sent", delivery: edited.delivery });
  expect(await ofKind(t, "bill.opened")).toHaveLength(0);
});

test("correcting an initially invalid petition line can start intake on an unchanged head", async () => {
  const t = await ninePetitions();
  const initial = contributorPR(8, 37);
  initial.pull_request.body = "A proposed change\n\nPetition: 8";
  expect((await deliver(t, "pull_request", initial)).text).toMatch(/^Ignored: /);
  const corrected = contributorPR(8, 37, "edited");
  expect((await deliver(t, "pull_request", corrected)).text).toBe("contribution queued");
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(fetch).toHaveBeenCalledTimes(1);
});

test("an edit in flight cannot let an old dispatch settle or retry the new body", async () => {
  const t = await ninePetitions();
  expect((await deliver(t, "pull_request", contributorPR(8, 37))).text).toBe("contribution queued");
  const original = await t.run((ctx) => ctx.db.query("githubContributions").unique());
  let release: (() => void) | undefined;
  let started: (() => void) | undefined;
  const underway = new Promise<void>((resolve) => { started = resolve; });
  const hold = new Promise<void>((resolve) => { release = resolve; });
  vi.stubGlobal("fetch", vi.fn(async () => {
    started?.();
    await hold;
    return new Response(null, { status: 204 });
  }));
  const dispatch = t.action(internal.contributions.dispatch, {
    id: original!._id, headSha: original!.headSha, bodyHash: original!.bodyHash,
  });
  await underway;
  const edited = contributorPR(8, 37, "edited");
  edited.pull_request.body += "\n\nA corrected explanation.";
  expect((await deliver(t, "pull_request", edited)).text).toBe("contribution queued");
  const newer = await t.run((ctx) => ctx.db.query("githubContributions").unique());
  expect(newer?.bodyHash).not.toBe(original?.bodyHash);
  release?.();
  await dispatch;
  expect(await t.run((ctx) => ctx.db.query("githubContributions").unique())).toMatchObject({ bodyHash: newer?.bodyHash, state: "queued" });
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(await t.run((ctx) => ctx.db.query("githubContributions").unique())).toMatchObject({ bodyHash: newer?.bodyHash, state: "sent" });
  expect(await ofKind(t, "bill.opened")).toHaveLength(0);
});

test("separate contributors to the same petition each get a private dispatch", async () => {
  const t = await ninePetitions();
  const another = contributorPR(8, 40);
  another.pull_request.head.ref = "other/flight";
  another.pull_request.head.repo = { id: 1500070671, full_name: "another/holo" };
  expect((await deliver(t, "pull_request", contributorPR(8, 37))).text).toBe("contribution queued");
  expect((await deliver(t, "pull_request", another)).text).toBe("contribution queued");
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(vi.mocked(fetch).mock.calls.map(([, opts]) => JSON.parse(String(opts?.body)).client_payload.pr).sort()).toEqual([37, 40]);
});

test("a later edit can recover a private run that failed after GitHub accepted dispatch", async () => {
  const t = await ninePetitions();
  expect((await deliver(t, "pull_request", contributorPR(8, 37))).text).toBe("contribution queued");
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(fetch).toHaveBeenCalledTimes(1);
  vi.setSystemTime(Date.now() + 26 * 60_000);
  expect((await deliver(t, "pull_request", contributorPR(8, 37, "edited"))).text).toBe("contribution queued");
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(await t.run((ctx) => ctx.db.query("githubContributions").unique())).toMatchObject({ state: "sent" });
});

test("invalid identity, unaccepted petition, missing dispatch token and bad signature do not queue work", async () => {
  const t = await ninePetitions();
  const payload = contributorPR(8, 37);
  for (const invalid of [
    { ...payload, repository: { ...payload.repository, id: 1 } },
    { ...payload, repository: { ...payload.repository, id: -1 }, pull_request: {
      ...payload.pull_request, base: { ...payload.pull_request.base, repo: { id: -1, full_name: TARGET_REPO } },
    } },
    { ...payload, pull_request: { ...payload.pull_request, base: { ...payload.pull_request.base, ref: "dev" } } },
    { ...payload, pull_request: { ...payload.pull_request, head: { ...payload.pull_request.head, repo: base } } },
    { ...payload, number: 99 },
    { ...payload, pull_request: { ...payload.pull_request, body: "A plan\nPetition: 8" } },
  ]) {
    expect((await deliver(t, "pull_request", invalid)).text).toMatch(/^Ignored: /);
  }
  expect((await deliver(t, "pull_request", payload, { secret: "wrong" })).status).toBe(401);
  vi.stubEnv("HOLO_DRAFT_DISPATCH_TOKEN", undefined);
  expect(await deliver(t, "pull_request", payload)).toMatchObject({ status: 503, text: "Contributor intake is not set up on this deployment." });
  vi.stubEnv("HOLO_DRAFT_DISPATCH_TOKEN", "test-only-private-dispatch");
  const rejected = contributorPR(10, 39);
  rejected.pull_request.body = "Petition: 10\n\nFuture petition.";
  expect((await deliver(t, "pull_request", rejected)).text).toBe("not queued: petition is not awaiting a bill");
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(fetch).not.toHaveBeenCalled();
  expect(await t.run((ctx) => ctx.db.query("githubContributions").collect())).toHaveLength(0);
});

test("skipped automatic draft still permits a contributor; an active draft or live bill does not", async () => {
  const t = await ninePetitions();
  const spend = await t.run((ctx) => ctx.db.insert("stewardSpend", {
    at: Date.now(), month: "2026-12", day: "2026-12-16", job: "draft", petition: 8,
    micros: 0, worstCase: false, model: "test", requestId: "test", onBooks: "never",
  }));
  const draft = await t.run((ctx) => ctx.db.insert("billDrafts", { number: 8, runId: "test", spend, state: "skipped", costMicros: 0 }));
  expect((await deliver(t, "pull_request", contributorPR(8, 37))).text).toBe("contribution queued");
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(fetch).toHaveBeenCalledTimes(1);
  await t.run((ctx) => ctx.db.patch("billDrafts", draft, { number: 9, state: "active" }));
  expect((await deliver(t, "pull_request", contributorPR(9, 38))).text).toBe("not queued: petition is not awaiting a bill");
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(fetch).toHaveBeenCalledTimes(1);
});

test("the private worker can report an existing official bill on the contributor's original PR", async () => {
  const t = await ninePetitions();
  const url = `https://github.com/${TARGET_REPO}/pull/72`;
  const bill = { petition: 8, pr: 72, url, branch: "bill/8-flight", headSha: HEAD, draft: false, mergeSha: null };
  await t.mutation(internal.bills.pullRequest, { delivery: "bill-open", action: "opened", ...bill });
  expect((await deliver(t, "pull_request", contributorPR(8, 37))).text).toBe("contribution queued");
  await t.mutation(internal.bills.pullRequest, { delivery: "bill-close", action: "closed", ...bill });
  expect((await deliver(t, "pull_request", contributorPR(8, 37, "edited"))).text).toBe("already queued");
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(await ofKind(t, "bill.opened")).toHaveLength(1);
});

test("a bill arriving before dispatch is reported by the private worker, never duplicated on the docket", async () => {
  const t = await ninePetitions();
  expect((await deliver(t, "pull_request", contributorPR(8, 37))).text).toBe("contribution queued");
  await t.mutation(internal.bills.pullRequest, {
    delivery: "bill-open", action: "opened", petition: 8, pr: 72,
    url: `https://github.com/${TARGET_REPO}/pull/72`, branch: "bill/8-flight",
    headSha: HEAD, draft: false, mergeSha: null,
  });
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(await ofKind(t, "bill.opened")).toHaveLength(1);
});

test("failed dispatch retries only twice, then stays visible as queued for recovery", async () => {
  const t = await ninePetitions();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 503 })));
  expect((await deliver(t, "pull_request", contributorPR(8, 37))).text).toBe("contribution queued");
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(fetch).toHaveBeenCalledTimes(3);
  expect(await t.run((ctx) => ctx.db.query("githubContributions").unique())).toMatchObject({ pr: 37, state: "queued" });
  vi.setSystemTime(Date.now() + 26 * 60_000);
  vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 204 })));
  expect((await deliver(t, "pull_request", contributorPR(8, 37, "edited"))).text).toBe("contribution queued");
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(await t.run((ctx) => ctx.db.query("githubContributions").unique())).toMatchObject({ state: "sent" });
  vi.restoreAllMocks();
});
