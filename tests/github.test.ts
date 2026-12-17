/**
 * The webhook for bills, POST /github (convex/github.ts), with deliveries
 * shaped as GitHub sends them, written by hand. Only a delivery signed with
 * the deployment's secret, from the bills repository, reaches the record;
 * only a bill branch whose first line names an accepted petition becomes a
 * bill; only the steward App's own check run named "steward", carrying a
 * well-formed review document for the same commit, becomes a review, and its
 * cost goes on the books. Each delivery counts once.
 */
import { afterEach, beforeEach, describe, expect, test } from "vitest";

import { api } from "../convex/_generated/api";
import { parseReviewDocument, petitionLine, verifyDelivery, signDelivery } from "../convex/github";
import {
  APP_ID,
  checkRunPayload,
  clearBillsEnv,
  deliver,
  HEAD,
  MERGE,
  ofKind,
  pullRequestPayload,
  REPO,
  reviewDocument,
  ruled,
  setBillsEnv,
  withCitizen,
} from "./bills-fixture";
import type { World } from "./setup";

beforeEach(() => {
  setBillsEnv();
  process.env.STRIPE_SECRET_KEY = "sk_test_github_not_a_real_key";
});
afterEach(() => {
  clearBillsEnv();
  delete process.env.STRIPE_SECRET_KEY;
});

async function accepted() {
  const { t, andy } = await withCitizen();
  await ruled(t, andy, "Let ships sail 60 m offshore.", "accepted", "natural_law");
  return t;
}

async function nothingRecorded(t: World) {
  const kinds = (await t.run((ctx) => ctx.db.query("events").collect())).map((e) => e.kind).filter((k) => k.startsWith("bill.") || k.startsWith("act."));
  expect(kinds).toEqual([]);
  expect(await t.run((ctx) => ctx.db.query("bills").collect())).toEqual([]);
  expect((await t.run((ctx) => ctx.db.query("stewardSpend").collect())).filter((s) => s.job === "review")).toEqual([]);
}

describe("the signature", () => {
  test("a good signature is recorded; the bill's address is built from the repository, never taken from the payload", async () => {
    const t = await accepted();
    const res = await deliver(t, "pull_request", pullRequestPayload("opened"));
    expect(res).toMatchObject({ status: 200, text: "bill.opened" });
    const [opened] = await ofKind(t, "bill.opened");
    expect(opened!.author).toEqual({ kind: "system", name: "github" });
    expect(opened!.payload).toMatchObject({ number: 1, pr: 7, url: `https://github.com/${REPO}/pull/7`, branch: "bill/1-ships-offshore", headSha: HEAD, draft: true });
    expect(JSON.stringify(await t.query(api.bills.forPetition, { number: 1 }))).not.toContain("evil.example");
  });

  test("a bad, missing or malformed signature is refused and records nothing", async () => {
    const t = await accepted();
    const payload = pullRequestPayload("opened");
    for (const signature of [await signDelivery(JSON.stringify(payload), "whsec_test_wrong"), "", "sha256=zz", `sha1=${"0".repeat(40)}`, `sha256=${"0".repeat(64)}`]) {
      const res = await deliver(t, "pull_request", payload, { signature });
      expect(res.status, signature).toBe(401);
      expect(res.text).toBe("Bad signature.");
    }
    await nothingRecorded(t);
    expect(await verifyDelivery("{}", await signDelivery("{}", "whsec_test_x"), "whsec_test_x")).toBe(true);
    expect(await verifyDelivery("{} ", await signDelivery("{}", "whsec_test_x"), "whsec_test_x")).toBe(false);
  });

  test("without the secret, the repository or the steward App's id, it answers 503 and records nothing", async () => {
    for (const unset of ["GITHUB_WEBHOOK_SECRET", "HOLO_BILLS_REPO", "HOLO_STEWARD_APP_ID"]) {
      setBillsEnv();
      const t = await accepted();
      delete process.env[unset];
      const res = await deliver(t, "pull_request", pullRequestPayload("opened"));
      expect(res.status, unset).toBe(503);
      await nothingRecorded(t);
    }
  });

  test("the answer never repeats the body", async () => {
    const t = await accepted();
    const doc = reviewDocument({ description: "Zebrafish marker text." });
    const res = await deliver(t, "check_run", checkRunPayload({ ...doc, extra: "Zebrafish" }));
    expect(res.status).toBe(422);
    expect(res.text).not.toContain("Zebrafish");
  });
});

describe("pull requests", () => {
  test("from another repository, ignored", async () => {
    const t = await accepted();
    const res = await deliver(t, "pull_request", pullRequestPayload("opened", { repo: "someone/else" }));
    expect(res).toMatchObject({ status: 200, text: "Ignored: not the bills repository." });
    await nothingRecorded(t);
  });

  test("a branch that is not bill/..., a fork, another base, or a first line that names no petition: ignored", async () => {
    const t = await accepted();
    for (const over of [{ branch: "feature/ships" }, { branch: "bills/1" }, { headRepo: "fork/holo" }, { base: "dev" }, { body: "Ships may sail further out.\nPetition: 1" }, { body: null }, { body: "Petition: one" }]) {
      const res = await deliver(t, "pull_request", pullRequestPayload("opened", over));
      expect(res.status, JSON.stringify(over)).toBe(200);
      expect(res.text, JSON.stringify(over)).toMatch(/^Ignored: /);
    }
    // Steps the docket does not follow.
    for (const action of ["synchronize", "edited", "reopened", "labeled"]) {
      expect((await deliver(t, "pull_request", pullRequestPayload(action))).text).toBe("Ignored: not a step the docket follows.");
    }
    expect((await deliver(t, "issues", { action: "opened", repository: { full_name: REPO } })).text).toBe("Ignored: not an event the docket follows.");
    await nothingRecorded(t);
  });

  test("naming a petition that is not accepted for natural or civil law: answered, and nothing recorded", async () => {
    const { t, andy } = await withCitizen();
    await ruled(t, andy, "Abolish the sea.", "declined", null);
    await ruled(t, andy, "Light the harbour.", "accepted", "world");
    for (const n of [1, 2]) {
      const res = await deliver(t, "pull_request", pullRequestPayload("opened", { body: `Petition: ${n}` }));
      expect(res).toMatchObject({ status: 200, text: "not recorded: NOT_ACCEPTED" });
    }
    expect((await deliver(t, "pull_request", pullRequestPayload("opened", { body: "Petition: 3" }))).text).toBe("not recorded: NO_SUCH_PETITION");
    await nothingRecorded(t);
  });

  test("opened, ready, back to draft, ready, merged: each a step, and a duplicate delivery counts once", async () => {
    const t = await accepted();
    const first = await deliver(t, "pull_request", pullRequestPayload("opened"));
    expect((await deliver(t, "pull_request", pullRequestPayload("opened"), { delivery: first.delivery })).text).toBe("already recorded");
    expect((await deliver(t, "pull_request", pullRequestPayload("ready_for_review", { draft: false }))).text).toBe("bill.ready");
    expect((await deliver(t, "pull_request", pullRequestPayload("converted_to_draft"))).text).toBe("bill.drafting");
    expect((await t.query(api.petitions.one, { number: 1 }))!.status).toBe("drafting");
    await deliver(t, "pull_request", pullRequestPayload("ready_for_review", { draft: false }));
    const merged = await deliver(t, "pull_request", pullRequestPayload("closed", { merged: true, draft: false }));
    expect(merged.text).toBe("bill.merged");
    expect((await ofKind(t, "bill.merged"))[0]!.payload).toMatchObject({ mergeSha: MERGE });
    expect((await ofKind(t, "bill.opened")).length).toBe(1);
    const bill = (await t.query(api.bills.forPetition, { number: 1 }))!.bills[0]!;
    expect(bill.trail.map((s) => s.step)).toEqual(["opened", "ready", "drafting", "ready", "merged"]);
    expect((await t.query(api.petitions.one, { number: 1 }))!.status).toBe("merged");
  });

  test("closed without merging", async () => {
    const t = await accepted();
    await deliver(t, "pull_request", pullRequestPayload("opened"));
    expect((await deliver(t, "pull_request", pullRequestPayload("closed", { merged: false }))).text).toBe("bill.closed");
    expect((await t.query(api.petitions.one, { number: 1 }))!.status).toBe("accepted");
  });
});

describe("the steward's check run", () => {
  test("accepts 4,000 cost-and-risk characters through the signed webhook and shows them on the docket", async () => {
    const t = await accepted();
    await deliver(t, "pull_request", pullRequestPayload("opened"));
    const costAndRisk = "🌊".repeat(4000);
    const doc = reviewDocument({ cost_and_risk: costAndRisk });
    expect(parseReviewDocument(JSON.stringify(doc))).toMatchObject({ ok: true, doc: { review: { costAndRisk } } });
    expect(await deliver(t, "check_run", checkRunPayload(doc))).toMatchObject({ status: 200, text: "bill.reviewed" });
    expect((await ofKind(t, "bill.reviewed"))[0]!.payload).toMatchObject({ costAndRisk });
    expect((await t.query(api.bills.forPetition, { number: 1 }))!.bills[0]!.reviews[0]).toMatchObject({ costAndRisk });
    expect((await t.run((ctx) => ctx.db.query("stewardSpend").collect())).filter((s) => s.job === "review")).toMatchObject([{ micros: 123_456, petition: 1 }]);
  });

  test("rejects 4,001 cost-and-risk characters before recording a review or charging the budget", async () => {
    const t = await accepted();
    const doc = reviewDocument({ cost_and_risk: "🌊".repeat(4001) });
    expect(parseReviewDocument(JSON.stringify(doc))).toMatchObject({ ok: false, reason: "the costAndRisk is plain text of 0 to 4000 characters" });
    expect(await deliver(t, "check_run", checkRunPayload(doc))).toMatchObject({ status: 422, text: "Not a review: the costAndRisk is plain text of 0 to 4000 characters." });
    await nothingRecorded(t);
  });

  test("a review from the steward App is recorded as the steward's, and its cost is on the books", async () => {
    const t = await accepted();
    await deliver(t, "pull_request", pullRequestPayload("opened"));
    const res = await deliver(t, "check_run", checkRunPayload(reviewDocument()));
    expect(res).toMatchObject({ status: 200, text: "bill.reviewed" });
    const [reviewed] = await ofKind(t, "bill.reviewed");
    expect(reviewed!.author).toEqual({ kind: "system", name: "steward" });
    expect(reviewed!.payload).toMatchObject({ number: 1, pr: 7, checkRun: 9001, verdict: "pass", advice: "Ships that far out are hard to reach on foot.", costMicros: 123_456 });
    const spend = (await t.run((ctx) => ctx.db.query("stewardSpend").collect())).filter((s) => s.job === "review");
    expect(spend).toMatchObject([{ micros: 123_456, petition: 1, onBooks: "posted" }]);
    const line = (await ofKind(t, "treasury.spent")).find((e) => (e.payload as { memo: string }).memo.startsWith("The steward's review of a bill for petition 1:"));
    expect(line!.payload).toMatchObject({ amountCents: 13 });
  });

  test("a gate failure and a review that could not be completed are both recorded, and any cost is on the books", async () => {
    const t = await accepted();
    await deliver(t, "pull_request", pullRequestPayload("opened", { draft: false }));
    const gated = reviewDocument({ verdict: "fail", gate: "PROTECTED_PATH", grounds: [], model: "", usd_micros: 0, cost_and_risk: "", advice: "", description: "It touches tests/charter/, which only the sovereign may change." });
    expect((await deliver(t, "check_run", checkRunPayload(gated, { id: 1 }))).text).toBe("bill.reviewed");
    const failedCall = reviewDocument({ verdict: "fail", gate: null, grounds: [], description: "The review could not be completed: the model's answer failed its checks.", advice: "", usd_micros: 40_000 });
    expect((await deliver(t, "check_run", checkRunPayload(failedCall, { id: 2 }))).text).toBe("bill.reviewed");
    const noCall = reviewDocument({ verdict: "fail", gate: null, grounds: [], description: "The review could not be completed: the pull request could not be read.", model: "", usd_micros: 0 });
    expect((await deliver(t, "check_run", checkRunPayload(noCall, { id: 3 }))).text).toBe("bill.reviewed");
    const reviews = (await t.query(api.bills.forPetition, { number: 1 }))!.bills[0]!.reviews;
    expect(reviews.map((r) => r.outcome)).toEqual(["stopped", "incomplete", "incomplete"]);
    expect((await t.run((ctx) => ctx.db.query("stewardSpend").collect())).filter((s) => s.job === "review").map((s) => s.micros)).toEqual([40_000]);
  });

  test("the same check run delivered twice is recorded once and paid once", async () => {
    const t = await accepted();
    const payload = checkRunPayload(reviewDocument());
    const first = await deliver(t, "check_run", payload);
    expect((await deliver(t, "check_run", payload, { delivery: first.delivery })).text).toBe("already recorded");
    expect((await deliver(t, "check_run", payload)).text).toBe("not recorded: DUPLICATE_REVIEW");
    expect(await ofKind(t, "bill.reviewed")).toHaveLength(1);
    expect((await t.run((ctx) => ctx.db.query("stewardSpend").collect())).filter((s) => s.job === "review")).toHaveLength(1);
  });

  test("from another App, under another name, still running, or from another repository: ignored", async () => {
    const t = await accepted();
    const doc = reviewDocument();
    expect((await deliver(t, "check_run", checkRunPayload(doc, { appId: Number(APP_ID) + 1 }))).text).toBe("Ignored: not the steward's check run.");
    expect((await deliver(t, "check_run", checkRunPayload(doc, { name: "checks" }))).text).toBe("Ignored: not the steward's check run.");
    expect((await deliver(t, "check_run", { ...checkRunPayload(doc), action: "created" })).text).toBe("Ignored: not a completed check run.");
    expect((await deliver(t, "check_run", checkRunPayload(doc, { repo: "someone/else" }))).text).toBe("Ignored: not the bills repository.");
    await nothingRecorded(t);
  });

  test("a malformed review document is refused, records nothing and puts nothing on the books", async () => {
    const t = await accepted();
    const bad: [string, Record<string, unknown> | string][] = [
      ["not JSON", "The steward says: pass."],
      ["empty", ""],
      ["a list", "[]"],
      ["version 2", reviewDocument({ v: 2 })],
      ["an extra field", { ...reviewDocument(), html: "<b>hi</b>" }],
      ["a missing field", Object.fromEntries(Object.entries(reviewDocument()).filter(([k]) => k !== "advice"))],
      ["a ground about wisdom", reviewDocument({ verdict: "fail", grounds: ["unwise"] })],
      ["a pass with a ground", reviewDocument({ grounds: ["breaks_charter"] })],
      ["a gate with a ground", reviewDocument({ verdict: "fail", gate: "TOO_LARGE", grounds: ["breaks_charter"] })],
      ["a gate that passes", reviewDocument({ gate: "TOO_LARGE" })],
      ["an unknown gate", reviewDocument({ verdict: "fail", gate: "TOO_UNWISE" })],
      ["a description too long", reviewDocument({ description: "x".repeat(4001) })],
      ["an empty description", reviewDocument({ description: "  " })],
      ["control characters", reviewDocument({ description: "a\u0007b" })],
      ["a law patch outside LAWS/", reviewDocument({ law_patches: [{ file: "convex/http.ts", patch: "@@" }] })],
      ["a negative cost", reviewDocument({ usd_micros: -1 })],
      ["a fractional cost", reviewDocument({ usd_micros: 1.5 })],
      ["a cost with no model", reviewDocument({ model: "" })],
      ["a bad head commit", reviewDocument({ head_sha: "main" })],
      ["a text too long", JSON.stringify(reviewDocument()) + " ".repeat(70_000)],
    ];
    for (const [what, doc] of bad) {
      const res = await deliver(t, "check_run", checkRunPayload(doc));
      expect(res.status, what).toBe(422);
      expect(res.text, what).toMatch(/^Not a review: /);
    }
    await nothingRecorded(t);
  });

  test("a document for another commit, another pull request, or a verdict the check's conclusion contradicts, is refused", async () => {
    const t = await accepted();
    const doc = reviewDocument();
    expect((await deliver(t, "check_run", checkRunPayload(doc, { headSha: "e".repeat(40) }))).status).toBe(422);
    expect((await deliver(t, "check_run", checkRunPayload(doc, { prs: [8] }))).status).toBe(422);
    expect((await deliver(t, "check_run", checkRunPayload(doc, { conclusion: "failure" }))).status).toBe(422);
    expect((await deliver(t, "check_run", checkRunPayload(reviewDocument({ verdict: "fail", grounds: ["not_the_petition"] }), { conclusion: "success" }))).status).toBe(422);
    await nothingRecorded(t);
  });
});

describe("the pure readers", () => {
  test("the petition line is exactly the first line", () => {
    expect(petitionLine("Petition: 12")).toBe(12);
    expect(petitionLine("Petition: 12\r\nMore words")).toBe(12);
    expect(petitionLine("Petition:3")).toBeNull();
    expect(petitionLine("Petition:  3")).toBeNull();
    expect(petitionLine("Petition: 3 ")).toBeNull();
    expect(petitionLine(" Petition: 12")).toBeNull();
    expect(petitionLine("Petition: 0")).toBeNull();
    expect(petitionLine("Petition: 12 and 13")).toBeNull();
    expect(petitionLine(undefined)).toBeNull();
  });

  test("the review document reads into the review, snake case to camel case", () => {
    const parsed = parseReviewDocument(JSON.stringify(reviewDocument()));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.doc).toMatchObject({ petition: 1, pr: 7, headSha: HEAD, review: { costAndRisk: "Small: one number and one check.", charterClauses: ["article-2.6"], costMicros: 123_456 } });
  });
});
