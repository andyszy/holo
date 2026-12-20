/**
 * Bills on the docket (LAWS/civil/bills.md): each step a pull request takes
 * moves the petition's status and adds to the bill's trail; the steward's
 * review shows its description, its advice apart and the law's text before
 * and after; a refusal sends the petition back to waiting for a bill; a merge
 * and a proclamation make it an act. Each review's cost goes on the steward's
 * books as its own line and counts toward the month's budget.
 */
import { afterEach, beforeEach, describe, expect, test } from "vitest";

import { api, internal } from "../convex/_generated/api";
import { patchSides } from "../convex/billKinds";
import { parseReviewDocument } from "../convex/github";
import { HEAD, MERGE, ofKind, reviewDocument, ruled, withCitizen } from "./bills-fixture";
import { sessionIdentity, type World } from "./setup";

const URL = "https://github.com/holo-test/holo/pull/7";
let deliveries = 0;

function pr(action: "opened" | "ready" | "drafting" | "closed" | "merged", over: { pr?: number; petition?: number; draft?: boolean } = {}) {
  const n = over.pr ?? 7;
  return {
    delivery: `d-${++deliveries}`,
    action,
    petition: over.petition ?? 1,
    pr: n,
    url: `https://github.com/holo-test/holo/pull/${n}`,
    branch: "bill/1-ships-offshore",
    headSha: HEAD,
    draft: over.draft ?? true,
    mergeSha: action === "merged" ? MERGE : null,
  };
}

function review(over: Record<string, unknown> = {}, checkRun = 9001) {
  const parsed = parseReviewDocument(JSON.stringify(reviewDocument(over)));
  if (!parsed.ok) throw new Error(parsed.reason);
  const { doc } = parsed;
  return { delivery: `d-${++deliveries}`, checkRun, petition: doc.petition, pr: doc.pr, url: `https://github.com/holo-test/holo/pull/${doc.pr}`, headSha: doc.headSha, review: doc.review };
}

async function status(t: World, number = 1) {
  return (await t.query(api.petitions.one, { number }))!.status;
}

beforeEach(() => {
  process.env.STRIPE_SECRET_KEY = "sk_test_bills_not_a_real_key";
});
afterEach(() => {
  delete process.env.STRIPE_SECRET_KEY;
});

function handoff(t: World, cursor: string | null = null, numItems = 8) {
  return t.query(api.petitions.docket, { awaitingBill: true, paginationOpts: { cursor, numItems } });
}

describe("bill handoff", () => {
  test("reads earlier and new law acceptances in filing order without changing the record", async () => {
    const { t, andy } = await withCitizen();
    await ruled(t, andy, "Move a tree.", "accepted", "world");
    await ruled(t, andy, "Allow bridges.", "accepted", "natural_law");
    await ruled(t, andy, "No change.", "declined", null);
    const first = await handoff(t, null, 1);
    expect(first.page).toEqual([]);
    expect(first.isDone).toBe(false);
    expect((await handoff(t, first.continueCursor)).page.map((p) => p.number)).toEqual([2]);
    await ruled(t, andy, "Change invitations.", "accepted", "civil_law");
    expect((await handoff(t)).page.map((p) => p.number)).toEqual([2, 4]);
    const petition = await t.query(api.petitions.one, { number: 2 });
    expect(petition).toMatchObject({ status: "accepted", handoff: "first" });
    expect(petition!.history.map((h) => h.status)).toEqual(["filed", "accepted"]);
    await t.mutation(internal.takedowns.takeDownFor, { target: petition!.id, reason: "Removed." });
    expect((await handoff(t)).page.map((p) => p.number)).toEqual([4]);
    await t.mutation(internal.takedowns.putBackFor, { target: petition!.id, reason: "Restored." });
    expect((await handoff(t)).page.map((p) => p.number)).toEqual([2, 4]);
  });

  test("pages through a full queue and distinguishes follow-up from a first draft", async () => {
    const { t, andy } = await withCitizen();
    for (let i = 1; i <= 17; i++) await ruled(t, andy, `Change ${i}.`, "accepted", "civil_law");
    await t.mutation(internal.bills.pullRequest, pr("opened", { petition: 9 }));
    await t.mutation(internal.bills.pullRequest, pr("closed", { petition: 9 }));
    const first = await handoff(t);
    const second = await handoff(t, first.continueCursor);
    const last = await handoff(t, second.continueCursor);
    expect([first, second, last].map((p) => p.isDone)).toEqual([false, false, true]);
    expect([...first.page, ...second.page, ...last.page].map((p) => p.number)).toEqual(Array.from({ length: 17 }, (_, i) => i + 1));
    expect(second.page[0]).toMatchObject({ number: 9, handoff: "follow_up" });
    expect(last.page[0]).toMatchObject({ number: 17, handoff: "first" });
  });

  test("closing one of two bills does not request another draft until both close", async () => {
    const { t, andy } = await withCitizen();
    await ruled(t, andy, "Allow bridges.", "accepted", "natural_law");
    await t.mutation(internal.bills.pullRequest, pr("opened"));
    await t.mutation(internal.bills.pullRequest, pr("opened", { pr: 8 }));
    await t.mutation(internal.bills.pullRequest, pr("closed"));
    expect(await status(t)).toBe("accepted");
    expect((await handoff(t)).page).toEqual([]);
    expect((await t.query(api.petitions.one, { number: 1 }))?.handoff).toBeNull();
    await t.mutation(internal.bills.pullRequest, pr("closed", { pr: 8 }));
    expect((await handoff(t)).page.map((p) => p.number)).toEqual([1]);
  });
});

describe("a bill's trail", () => {
  test("Petition 17: only proclamation activates the existing public chat handlers, not filing, review or merge", async () => {
    const { t, andy } = await withCitizen();
    const invite = await andy.mutation(api.invites.make, {});
    const joined = await t.mutation(api.claim.redeemInvite, { code: invite.code, name: "bea" });
    if (joined.status !== "complete") throw new Error("invite failed");
    const bea = t.withIdentity(sessionIdentity(joined.tokens.accessToken));
    for (let i = 1; i < 17; i++) await andy.mutation(api.petitions.file, { text: `Earlier petition ${i}` });
    const petition = await ruled(t, andy, "Notify citizens mentioned in channel posts.", "accepted", "civil_law");
    expect(petition).toBe(17);
    const branch = "bill/17-mentions";
    const file = "LAWS/civil/speech.md";
    await t.mutation(internal.bills.pullRequest, { ...pr("opened", { petition, draft: false }), branch });
    await t.mutation(internal.bills.review, review({
      petition, description: "Public channel mentions.", files: [file, "convex/law.ts"], law_files: [file],
      law_patches: [{ file, patch: "@@ -5,0 +6 @@\n+mentions_petition: 17\n" }],
    }));
    await t.mutation(internal.bills.pullRequest, { ...pr("merged", { petition, draft: false }), branch });
    const post = (text: string) => andy.mutation(api.chat.post, { channel: "general", text });
    await post("Before proclamation @bea");
    expect(await bea.query(api.chat.mentions, {})).toBeNull();

    // convex/acts.ts:proclaim writes act.enacted. convex/kinds.ts:mentionsInForce
    // checks the actual generated speech law and that act before chat.posted.apply runs delivery.
    await t.mutation(internal.acts.proclaim, { petition, pr: 7, sha: MERGE });
    expect(await bea.query(api.chat.mentions, {})).toMatchObject({ items: [] });
    await post("@everyone @general @andy @nobody @bea-2 user@bea.com");
    expect(await t.run(ctx => ctx.db.query("chatMentions").collect())).toEqual([]);
    const secondInvite = await andy.mutation(api.invites.make, {});
    const cal = await t.mutation(api.claim.redeemInvite, { code: secondInvite.code, name: "cal-2" });
    if (cal.status !== "complete") throw new Error("second invite failed");
    const otherRecipient = t.withIdentity(sessionIdentity(cal.tokens.accessToken));
    const text = "Hello @bea, again @bea! And @cal-2.";
    await post(text);
    const publicPosts = await t.query(api.chat.list, { channel: "general" });
    const event = publicPosts.at(-1)!.id;
    // convex/chat.ts:mentions uses the session and convex/schema.ts's by_inbox index.
    const inbox = await bea.query(api.chat.mentions, {});
    expect(inbox?.items).toEqual([{ id: event, text, by: "andy", at: publicPosts.at(-1)!.at }]);
    const calInbox = await otherRecipient.query(api.chat.mentions, {});
    expect(calInbox?.items).toEqual(inbox?.items);
    expect(await t.query(api.chat.mentions, {})).toBeNull();
    expect((await andy.query(api.chat.mentions, {}))?.items).toEqual([]);
    await andy.mutation(api.chat.readMention, { event });
    expect(await bea.query(api.chat.mentions, {})).toEqual(inbox);

    const recovery = await t.mutation(internal.claim.mintFor, { name: "bea" });
    const other = await t.mutation(api.claim.claim, recovery);
    if (other.status !== "complete") throw new Error("second sign-in failed");
    const secondSession = t.withIdentity(sessionIdentity(other.tokens.accessToken));
    expect(await secondSession.query(api.chat.mentions, {})).toEqual(inbox);
    await secondSession.mutation(api.chat.readMention, { event });
    expect((await bea.query(api.chat.mentions, {}))?.items).toEqual([]);
    expect(await otherRecipient.query(api.chat.mentions, {})).toEqual(calInbox);
    expect(await t.query(api.chat.list, { channel: "general" })).toEqual(publicPosts);
    await andy.mutation(api.takedowns.takeDown, { target: event, reason: "Spam." });
    expect((await otherRecipient.query(api.chat.mentions, {}))?.items).toEqual([]);
    const focused = await otherRecipient.query(api.chat.list, { channel: "general", focus: event });
    expect(focused.filter(p => p.id === event)).toMatchObject([{ text: "", takenDown: "Spam." }]);
  });

  test("drafting, under test, reviewed, merged and enacted, each step on the trail and in the petition's history", async () => {
    const { t, andy } = await withCitizen();
    await ruled(t, andy, "Let ships sail 60 m offshore.", "accepted", "natural_law");
    expect(await status(t)).toBe("accepted");
    expect(await t.query(api.bills.forPetition, { number: 1 })).toEqual({ petition: 1, status: "accepted", bills: [] });

    expect(await t.mutation(internal.bills.pullRequest, pr("opened"))).toBe("bill.opened");
    expect(await status(t)).toBe("drafting");
    expect(await t.mutation(internal.bills.pullRequest, pr("ready"))).toBe("bill.ready");
    expect(await status(t)).toBe("under_test");
    expect(await t.mutation(internal.bills.review, review())).toBe("bill.reviewed");
    expect(await status(t)).toBe("under_test");
    expect(await t.mutation(internal.bills.pullRequest, pr("merged"))).toBe("bill.merged");
    expect(await status(t)).toBe("merged");
    expect(await t.mutation(internal.acts.proclaim, { sha: MERGE, pr: 7, petition: 1 })).toEqual({ act: 1, already: false });
    expect(await status(t)).toBe("enacted");

    const docket = (await t.query(api.bills.forPetition, { number: 1 }))!;
    expect(docket.status).toBe("enacted");
    expect(docket.bills).toHaveLength(1);
    const bill = docket.bills[0]!;
    expect(bill).toMatchObject({ pr: 7, url: URL, branch: "bill/1-ships-offshore", state: "enacted", headSha: HEAD, mergeSha: MERGE, act: { number: 1, sha: MERGE }, stalled: null });
    expect(bill.trail.map((s) => s.step)).toEqual(["opened", "ready", "reviewed", "merged", "enacted"]);
    const shown = { status: "enacted", ruling: { decision: "accepted", reasons: "The reasons." }, bills: [{ pr: 7, state: "enacted", act: 1, trail: bill.trail }] };
    expect(await (await t.fetch("/api/v1/petitions/1")).json()).toMatchObject(shown);
    expect(await (await t.fetch("/api/v1/petitions")).json()).toMatchObject({ petitions: [shown] });
    expect(bill.trail.every((s, i) => i === 0 || s.at >= bill.trail[i - 1]!.at)).toBe(true);
    // The steward's words, its advice apart, and the law before and after as plain text.
    expect(bill.reviews).toHaveLength(1);
    expect(bill.reviews[0]).toMatchObject({
      verdict: "pass",
      gate: null,
      grounds: [],
      description: "Ships up to 120 m may sail 60 m offshore.",
      costAndRisk: "Small: one number and one check.",
      advice: "Ships that far out are hard to reach on foot.",
      files: ["LAWS/natural/building.md", "convex/law.ts", "src/hooks/placement.ts"],
      lawChanges: [{ file: "LAWS/natural/building.md", before: "---\nmax_offshore_meters: 30\n---", after: "---\nmax_offshore_meters: 60\n---" }],
      model: "claude-fable-5-2",
      costMicros: 123_456,
    });

    const history = (await t.query(api.petitions.one, { number: 1 }))!.history.map((h) => h.status);
    expect(history).toEqual(["filed", "accepted", "drafting", "under_test", "merged", "enacted"]);

    // The act: public, numbered, naming the petition, the bill, the commit and the law files changed.
    const [act] = await ofKind(t, "act.enacted");
    expect(act!.visibility).toBe("public");
    expect(act!.author).toEqual({ kind: "system", name: "sovereign" });
    expect(act!.payload).toMatchObject({ act: 1, number: 1, pr: 7, sha: MERGE, description: "Ships up to 120 m may sail 60 m offshore.", lawFiles: ["LAWS/natural/building.md"] });
    // And the commit in force is the act's.
    expect((await t.query(api.acts.reviewGate, {})).inForceSha).toBe(MERGE);
  });

  test("a refused review sends the petition back to waiting for its bill, with the refusal on the trail; a later pass moves it on", async () => {
    const { t, andy } = await withCitizen();
    await ruled(t, andy, "Let ships sail 60 m offshore.", "accepted", "natural_law");
    await t.mutation(internal.bills.pullRequest, pr("opened", { draft: false }));
    expect(await status(t)).toBe("under_test");
    const refusal = review({ verdict: "fail", grounds: ["beyond_the_petition"], description: "It also moves the harbour." }, 1);
    expect(await t.mutation(internal.bills.review, refusal)).toBe("bill.reviewed");
    expect(await status(t)).toBe("accepted");
    let bill = (await t.query(api.bills.forPetition, { number: 1 }))!.bills[0]!;
    expect(bill.state).toBe("refused");
    expect((await handoff(t)).page).toMatchObject([{ number: 1, handoff: "follow_up" }]);
    expect(bill.reviews[0]).toMatchObject({ verdict: "fail", grounds: ["beyond_the_petition"], description: "It also moves the harbour." });

    expect(await t.mutation(internal.bills.review, review({}, 2))).toBe("bill.reviewed");
    expect(await status(t)).toBe("under_test");
    bill = (await t.query(api.bills.forPetition, { number: 1 }))!.bills[0]!;
    expect(bill.state).toBe("passed");
    expect((await handoff(t)).page).toEqual([]);
    expect(bill.trail.map((s) => s.step)).toEqual(["opened", "reviewed", "reviewed"]);
    const history = (await t.query(api.petitions.one, { number: 1 }))!.history.map((h) => h.status);
    expect(history).toEqual(["filed", "accepted", "under_test", "accepted", "under_test"]);
  });

  test("a bill closed unmerged leaves the petition accepted, and a new bill can follow; a closed bill takes no more steps", async () => {
    const { t, andy } = await withCitizen();
    await ruled(t, andy, "Let ships sail 60 m offshore.", "accepted", "civil_law");
    await t.mutation(internal.bills.pullRequest, pr("opened"));
    expect(await t.mutation(internal.bills.pullRequest, pr("closed"))).toBe("bill.closed");
    expect(await status(t)).toBe("accepted");
    expect(await t.mutation(internal.bills.pullRequest, pr("ready"))).toBe("not recorded: BILL_CLOSED");
    expect(await t.mutation(internal.bills.pullRequest, pr("opened", { pr: 8 }))).toBe("bill.opened");
    expect(await status(t)).toBe("drafting");
    const bills = (await t.query(api.bills.forPetition, { number: 1 }))!.bills;
    expect(bills.map((b) => [b.pr, b.state])).toEqual([
      [7, "closed"],
      [8, "drafting"],
    ]);
  });

  test("a deploy that fails is recorded with its step, the old commit stays in force, and the act can still be proclaimed", async () => {
    const { t, andy } = await withCitizen();
    await ruled(t, andy, "Let ships sail 60 m offshore.", "accepted", "natural_law");
    await t.mutation(internal.acts.deployed, { sha: "c".repeat(40) });
    await t.mutation(internal.bills.pullRequest, pr("opened"));
    await t.mutation(internal.bills.review, review());
    await t.mutation(internal.bills.pullRequest, pr("merged"));
    await t.mutation(internal.acts.stall, { sha: MERGE, step: "convex deploy" });
    const bill = (await t.query(api.bills.forPetition, { number: 1 }))!.bills[0]!;
    expect(bill.state).toBe("merged");
    expect(bill.stalled).toMatchObject({ step: "convex deploy", sha: MERGE });
    expect(bill.trail.map((s) => s.step)).toEqual(["opened", "reviewed", "merged", "stalled"]);
    expect(await status(t)).toBe("merged");
    expect((await t.query(api.acts.reviewGate, {})).inForceSha).toBe("c".repeat(40));
    const [stalled] = await ofKind(t, "act.stalled");
    expect(stalled!.payload).toMatchObject({ sha: MERGE, step: "convex deploy", number: 1, pr: 7 });

    await t.mutation(internal.acts.proclaim, { sha: MERGE, pr: 7, petition: 1 });
    expect((await t.query(api.acts.reviewGate, {})).inForceSha).toBe(MERGE);
    // A stall for a commit that is no bill names none.
    await t.mutation(internal.acts.stall, { sha: "d".repeat(40), step: "vercel" });
    expect((await ofKind(t, "act.stalled"))[1]!.payload).toEqual({ sha: "d".repeat(40), step: "vercel", petition: null, number: null, pr: null });
  });

  test("only a petition accepted as a change to natural or civil law has bills", async () => {
    const { t, andy } = await withCitizen();
    await ruled(t, andy, "Light the harbour.", "accepted", "world");
    await ruled(t, andy, "Abolish the sea.", "declined", null);
    await andy.mutation(api.petitions.file, { text: "Still waiting." });
    for (const petition of [1, 2, 3]) {
      expect(await t.mutation(internal.bills.pullRequest, pr("opened", { petition, pr: 10 + petition }))).toBe("not recorded: NOT_ACCEPTED");
    }
    expect(await t.mutation(internal.bills.pullRequest, pr("opened", { petition: 99 }))).toBe("not recorded: NO_SUCH_PETITION");
    expect(await ofKind(t, "bill.opened")).toHaveLength(0);
    expect((await t.query(api.bills.forPetition, { number: 1 }))!.bills).toEqual([]);
    expect(await t.query(api.bills.forPetition, { number: 99 })).toBeNull();
  });

  test("a petition with a merged bill takes no new bill, and a pull request is one petition's bill only", async () => {
    const { t, andy } = await withCitizen();
    await ruled(t, andy, "Let ships sail 60 m offshore.", "accepted", "natural_law");
    await ruled(t, andy, "Let ships carry sails.", "accepted", "civil_law");
    await ruled(t, andy, "Let ships carry flags.", "accepted", "civil_law");
    await t.mutation(internal.bills.pullRequest, pr("opened", { petition: 1, pr: 20 }));
    await t.mutation(internal.bills.pullRequest, pr("merged", { petition: 1, pr: 20 }));
    expect(await t.mutation(internal.bills.pullRequest, pr("opened", { petition: 1, pr: 21 }))).toBe("not recorded: BILL_DONE");
    await t.mutation(internal.bills.pullRequest, pr("opened", { petition: 2, pr: 30 }));
    expect(await t.mutation(internal.bills.pullRequest, pr("ready", { petition: 3, pr: 30 }))).toBe("not recorded: WRONG_PETITION");
    expect(await t.mutation(internal.bills.pullRequest, pr("opened", { petition: 3, pr: 30 }))).toBe("not recorded: WRONG_PETITION");
  });

  test("a review that could not be completed, or a gate that only makes the bill wait, decides nothing", async () => {
    const { t, andy } = await withCitizen();
    await ruled(t, andy, "Let ships sail 60 m offshore.", "accepted", "natural_law");
    await t.mutation(internal.bills.pullRequest, pr("opened", { draft: false }));
    const incomplete = review({ verdict: "fail", gate: null, grounds: [], description: "The review could not be completed: the API answered with an error.", usd_micros: 0, model: "" }, 1);
    expect(await t.mutation(internal.bills.review, incomplete)).toBe("bill.reviewed");
    const waiting = review({ verdict: "fail", gate: "WORLD_WAITING", grounds: [], description: "Act 1 is not yet in force.", usd_micros: 0, model: "" }, 2);
    expect(await t.mutation(internal.bills.review, waiting)).toBe("bill.reviewed");
    expect(await status(t)).toBe("under_test");
    const bill = (await t.query(api.bills.forPetition, { number: 1 }))!.bills[0]!;
    expect(bill.state).toBe("under_test");
    expect(bill.reviews.map((r) => r.outcome)).toEqual(["incomplete", "stopped"]);
    // A gate that turns the bill away refuses it, like a ground.
    await t.mutation(internal.bills.review, review({ verdict: "fail", gate: "TOO_LARGE", grounds: [], description: "It changes 4,000 lines.", usd_micros: 0, model: "" }, 3));
    expect(await status(t)).toBe("accepted");
    expect((await t.query(api.bills.forPetition, { number: 1 }))!.bills[0]!.state).toBe("refused");
  });

  test("petitions.one keeps the shape the review program reads, with the ruling readable at every step of a bill", async () => {
    const { t, andy } = await withCitizen();
    await ruled(t, andy, "Let ships sail 60 m offshore.", "accepted", "natural_law");
    const steps: [Parameters<typeof pr>[0] | "review", string][] = [
      ["opened", "drafting"],
      ["ready", "under_test"],
      ["review", "under_test"],
      ["merged", "merged"],
    ];
    for (const [step, expected] of steps) {
      if (step === "review") await t.mutation(internal.bills.review, review());
      else await t.mutation(internal.bills.pullRequest, pr(step));
      const one = (await t.query(api.petitions.one, { number: 1 }))!;
      expect(one).toMatchObject({
        number: 1,
        by: "andy",
        text: "Let ships sail 60 m offshore.",
        filedAt: expect.any(Number),
        status: expected,
        ruling: { decision: "accepted", changeKind: "natural_law", summary: "Accepted.", reasons: "The reasons.", costAndRisk: "Small." },
      });
    }
  });

  test("a delivery is recorded once", async () => {
    const { t, andy } = await withCitizen();
    await ruled(t, andy, "Let ships sail 60 m offshore.", "accepted", "natural_law");
    const opened = pr("opened");
    expect(await t.mutation(internal.bills.pullRequest, opened)).toBe("bill.opened");
    expect(await t.mutation(internal.bills.pullRequest, opened)).toBe("already recorded");
    const r = review();
    expect(await t.mutation(internal.bills.review, r)).toBe("bill.reviewed");
    expect(await t.mutation(internal.bills.review, r)).toBe("already recorded");
    // The same check run in a second delivery is not a second review.
    expect(await t.mutation(internal.bills.review, { ...r, delivery: "another" })).toBe("not recorded: DUPLICATE_REVIEW");
    expect(await ofKind(t, "bill.opened")).toHaveLength(1);
    expect(await ofKind(t, "bill.reviewed")).toHaveLength(1);
  });
});

describe("what reviews cost", () => {
  test("each review's cost is its own line on the books, counted toward the month, once per check run", async () => {
    const { t, andy } = await withCitizen();
    await ruled(t, andy, "Let ships sail 60 m offshore.", "accepted", "natural_law");
    await t.mutation(internal.bills.pullRequest, pr("opened"));
    const before = await t.run((ctx) => ctx.db.query("stewardMonths").collect());
    const r = review();
    await t.mutation(internal.bills.review, r);
    await t.mutation(internal.bills.review, { ...r, delivery: "again" });

    const spend = await t.run((ctx) => ctx.db.query("stewardSpend").collect());
    const reviews = spend.filter((s) => s.job === "review");
    expect(reviews).toHaveLength(1);
    expect(reviews[0]).toMatchObject({ petition: 1, micros: 123_456, worstCase: false, model: "claude-fable-5-2", onBooks: "posted" });
    const month = await t.run((ctx) => ctx.db.query("stewardMonths").collect());
    expect(month[0]!.micros - (before[0]?.micros ?? 0)).toBe(123_456);

    // 123,456 micro-dollars, rounded up to 13 cents, on a line of its own that names the petition.
    const lines = (await ofKind(t, "treasury.spent")).filter((e) => (e.payload as { memo: string }).memo.startsWith("The steward's review of a bill for petition 1:"));
    expect(lines).toHaveLength(1);
    expect(lines[0]!.payload).toMatchObject({ kind: "tokens", amountCents: 13 });
    expect(lines[0]!.author).toEqual({ kind: "system", name: "steward" });
  });

  test("a review's cost is on the books even when the review itself cannot be recorded", async () => {
    const { t, andy } = await withCitizen();
    await ruled(t, andy, "Abolish the sea.", "declined", null);
    expect(await t.mutation(internal.bills.review, review())).toBe("not recorded: NOT_ACCEPTED");
    const spend = await t.run((ctx) => ctx.db.query("stewardSpend").collect());
    expect(spend.filter((s) => s.job === "review").map((s) => s.micros)).toEqual([123_456]);
  });

  test("a review a gate stopped before any model call costs nothing and posts no line", async () => {
    const { t, andy } = await withCitizen();
    await ruled(t, andy, "Let ships sail 60 m offshore.", "accepted", "natural_law");
    const gated = review({ verdict: "fail", gate: "PROTECTED_PATH", grounds: [], description: "It touches tests/charter/, which only the sovereign may change.", cost_and_risk: "", advice: "", model: "", usd_micros: 0 });
    expect(await t.mutation(internal.bills.review, gated)).toBe("bill.reviewed");
    expect(await status(t)).toBe("accepted");
    expect((await t.run((ctx) => ctx.db.query("stewardSpend").collect())).filter((s) => s.job === "review")).toHaveLength(0);
    const bill = (await t.query(api.bills.forPetition, { number: 1 }))!.bills[0]!;
    expect(bill.reviews[0]).toMatchObject({ verdict: "fail", gate: "PROTECTED_PATH", costMicros: 0 });
  });

  test("while payments are closed a review's line waits, and posts with its own words once they open", async () => {
    delete process.env.STRIPE_SECRET_KEY;
    const { t, andy } = await withCitizen();
    await ruled(t, andy, "Let ships sail 60 m offshore.", "accepted", "natural_law");
    await t.mutation(internal.bills.review, review());
    expect((await t.run((ctx) => ctx.db.query("stewardSpend").collect())).find((s) => s.job === "review")!.onBooks).toBe("pending");
    process.env.STRIPE_SECRET_KEY = "sk_test_bills_not_a_real_key";
    await t.mutation(internal.stewardBooks.postDays, {});
    const memos = (await ofKind(t, "treasury.spent")).map((e) => (e.payload as { memo: string }).memo);
    expect(memos.filter((m) => m.startsWith("The steward's review of a bill for petition 1:"))).toHaveLength(1);
  });
});

describe("the law's text before and after", () => {
  test("context in both, removals before, additions after, hunks apart", () => {
    const patch = ["@@ -1,4 +1,4 @@", " # Building", "-Ships stay 30 m out.", "+Ships may sail 60 m out.", " ", "@@ -20,2 +20,3 @@", " ---", "+A new rule.", "\\ No newline at end of file", ""].join("\n");
    expect(patchSides(patch)).toEqual({
      before: ["# Building", "Ships stay 30 m out.", "", "…", "---"].join("\n"),
      after: ["# Building", "Ships may sail 60 m out.", "", "…", "---", "A new rule."].join("\n"),
    });
    // A removed front-matter line ("---" removed is "----") is still a removal.
    expect(patchSides("@@ -1 +0,0 @@\n----\n")).toEqual({ before: "---", after: "" });
  });
});
