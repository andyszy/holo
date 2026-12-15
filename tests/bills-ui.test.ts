/**
 * What a citizen reads of bills and acts (LAWS/civil/bills.md): the docket's
 * words for every status, step, review outcome, ground and gate; the law's
 * text before and after marked line by line; and the proclamation notice,
 * which comes once per act, opens its petition, and offers "Step in again"
 * only when this page's code is not the act's.
 */
import { describe, expect, it } from "vitest";

import { GATES, GROUNDS, type ReviewOutcome } from "../convex/billKinds";
import { PETITION_STATUSES } from "../convex/model";
import {
  billStateWords,
  commitUrl,
  gateWords,
  groundWords,
  historyWords,
  markChanges,
  outcomeWords,
  stalledWords,
  statusWords,
  stepWords,
  trailWords,
} from "@/app/ui/drawer/billWords";
import { actionLabel, actNotices, actText, needsNewCode, type Notice, noticePage, secondLabel } from "@/app/ui/chrome/noticeRules";
import { proclamationsIn } from "@/net/bills";

const ACT_SHA = "b".repeat(40);
const OTHER_SHA = "c".repeat(40);

/** The owner's voice rules, as far as a test can hold them. */
function plain(words: string): void {
  expect(words.trim()).toBe(words);
  expect(words.length).toBeGreaterThan(2);
  expect(words).not.toMatch(/_|undefined|null|\bworth\b|that said|by default/i);
  expect(words).not.toMatch(/^[A-Z_]+$/);
}

describe("a petition's status", () => {
  it("has words for every status, each different", () => {
    const words = PETITION_STATUSES.map((s) => statusWords(s));
    words.forEach(plain);
    expect(new Set(words).size).toBe(PETITION_STATUSES.length);
  });

  it("names the bill's progress, and an enacted petition by its act when the number is known", () => {
    expect(statusWords("drafting")).toBe("Bill being drafted");
    expect(statusWords("under_test")).toBe("Bill under test");
    expect(statusWords("merged")).toBe("Merged, taking effect");
    expect(statusWords("merged", null, true)).toBe("Merged, not yet in force");
    expect(statusWords("enacted", 3)).toBe("Act 3");
    expect(statusWords("enacted")).toBe("Enacted");
    expect(statusWords("accepted", 3)).toBe("Accepted, waiting for its bill");
  });

  it("has words for every step of a petition's history", () => {
    for (const s of PETITION_STATUSES) {
      plain(stepWords(s));
      plain(stepWords(s, true));
    }
    expect(stepWords("enacted", false, 4)).toBe("Proclaimed Act 4");
  });

  it("says a petition is waiting for another bill when a refusal sends it back, not that it was accepted twice", () => {
    const h = historyWords([{ status: "filed" }, { status: "accepted" }, { status: "under_test" }, { status: "accepted" }, { status: "drafting" }] as const);
    expect(h.map((x) => x.words)).toEqual(["Filed", "Accepted by the steward", "Bill sent to review", "Waiting for another bill", "Bill being drafted"]);
  });
});

describe("a bill", () => {
  it("has words for every state", () => {
    const states = ["drafting", "under_test", "refused", "passed", "closed", "merged", "enacted"] as const;
    const words = states.map((state) => billStateWords({ state, act: state === "enacted" ? { number: 2 } : null, stalled: null }));
    words.forEach(plain);
    expect(new Set(words).size).toBe(states.length);
    expect(billStateWords({ state: "enacted", act: { number: 2 }, stalled: null })).toBe("Act 2");
    expect(billStateWords({ state: "merged", act: null, stalled: { step: "vercel" } })).toBe("Merged, not yet in force");
    expect(billStateWords({ state: "refused", act: null, stalled: null, reviews: [{ gate: "PROTECTED_PATH" }] })).toBe("Waiting for the sovereign");
    expect(billStateWords({ state: "refused", act: null, stalled: null, reviews: [{ gate: "PROTECTED_PATH" }, { gate: null }] })).toBe("Refused");
  });

  it("says where a stalled act stopped", () => {
    expect(stalledWords("convex deploy")).toBe("Merged, not yet in force: putting it in place stopped at convex deploy.");
  });

  it("has words for every step of its trail, a review's step saying what it decided", () => {
    const steps = ["opened", "ready", "drafting", "reviewed", "closed", "merged", "enacted", "stalled"] as const;
    for (const s of steps) plain(trailWords(s));
    const outcomes: ReviewOutcome[] = ["passed", "refused", "stopped", "incomplete"];
    const reviewed = outcomes.map((o) => trailWords("reviewed", o));
    expect(new Set(reviewed).size).toBe(4);
    expect(trailWords("enacted", null, 5)).toBe("Proclaimed Act 5");
  });
});

describe("a review's outcome", () => {
  it("has a headline for each of the four outcomes", () => {
    expect(outcomeWords("passed")).toBe("Passed the steward's review");
    expect(outcomeWords("refused")).toBe("Refused by the steward");
    expect(outcomeWords("stopped")).toBe("Stopped before the steward read it");
    expect(outcomeWords("incomplete")).toBe("The review could not be completed");
  });

  it("puts every ground in the law's plain words", () => {
    expect(GROUNDS.map(groundWords)).toEqual([
      "It breaks the charter",
      "It is not what the petition asked for",
      "It goes beyond what the petition asked for",
      "The law's text and the code disagree",
    ]);
  });

  it("puts every gate in plain words, each different", () => {
    const words = GATES.map(gateWords);
    words.forEach(plain);
    expect(new Set(words).size).toBe(GATES.length);
    expect(gateWords("PROTECTED_PATH")).toBe("It changes a part of Holo that only the sovereign may change");
    expect(gateWords("TOO_LARGE")).toBe("It changes more than 1,500 lines");
  });
});

describe("the law before and after", () => {
  it("marks the removed lines before and the added lines after, keeping the rest", () => {
    const m = markChanges("---\nmax_offshore_meters: 30\n---\nShips sail near the shore.", "---\nmax_offshore_meters: 60\nmax_ship_meters: 120\n---\nShips sail near the shore.");
    expect(m.before.map((l) => l.changed)).toEqual([false, true, false, false]);
    expect(m.after.map((l) => l.changed)).toEqual([false, true, true, false, false]);
    expect(m.after[2]!.text).toBe("max_ship_meters: 120");
  });

  it("marks only the changed words of a line the bill edited, and whole lines it added", () => {
    const m = markChanges("Ships stay near the shore.\nKites fly.", "Ships up to 120 m stay 60 m offshore.\nKites fly.\nBoats float.");
    expect(m.before[0]!.parts!.filter((p) => p.changed).map((p) => p.text.trim())).toEqual(["near the shore."]);
    expect(m.after[0]!.parts!.filter((p) => p.changed).map((p) => p.text.trim())).toEqual(["up to 120 m", "60 m offshore."]);
    expect(m.after[0]!.parts!.map((p) => p.text).join("")).toBe("Ships up to 120 m stay 60 m offshore.");
    expect(m.after[2]).toEqual({ text: "Boats float.", changed: true });
    // Two lines with little in common read as one removed and one added, with no word marks.
    const apart = markChanges("max_offshore_meters: 30", "A wholly different sentence here.");
    expect(apart.before[0]!.parts).toBeUndefined();
    expect(apart.after[0]!.parts).toBeUndefined();
  });

  it("reads a new file as nothing before, and a removed one as nothing after", () => {
    expect(markChanges("", "a\nb")).toEqual({ before: [], after: [{ text: "a", changed: true }, { text: "b", changed: true }] });
    expect(markChanges("a", "").after).toEqual([]);
  });

  it("links an act's commit on the bill's own repository, and nowhere else", () => {
    expect(commitUrl("https://github.com/andyszy/holo/pull/7", ACT_SHA)).toBe(`https://github.com/andyszy/holo/commit/${ACT_SHA}`);
    expect(commitUrl("https://evil.example/x/y/pull/7", ACT_SHA)).toBeNull();
    expect(commitUrl("https://github.com/andyszy/holo/pull/7", "javascript:alert(1)")).toBeNull();
  });
});

describe("the proclamation", () => {
  const proclaimed = { id: "ev_act_1", act: 3, petition: 8, sha: ACT_SHA, description: "Ships up to 120 m may sail 60 m offshore.\n\nThe building law's limits change with it." };

  it("reads as the act and the first line of its description", () => {
    expect(actText(3, proclaimed.description)).toBe("Act 3 is law: Ships up to 120 m may sail 60 m offshore.");
    const long = actText(4, "word ".repeat(40));
    expect(long.startsWith("Act 4 is law: word word")).toBe(true);
    expect(long.endsWith("…")).toBe(true);
    expect(actText(5, "")).toBe("Act 5 is law.");
    expect(actText(6, "Ships up to 120 m may sail, as long as every part of them stays at least 60 m offshore. The building law gains two numbers.")).toBe(
      "Act 6 is law: Ships up to 120 m may sail, as long as every part of them stays at least 60 m offshore.",
    );
  });

  it("comes once per act, however often the act is seen", () => {
    const shown = new Set<string>();
    let next = 1;
    const first = actNotices([proclaimed], shown, undefined, () => next++);
    expect(first).toHaveLength(1);
    expect(actNotices([proclaimed], shown, undefined, () => next++)).toEqual([]);
    const second = actNotices([proclaimed, { ...proclaimed, id: "ev_act_2", act: 4, petition: 9 }], shown, undefined, () => next++);
    expect(second.map((n) => n.text)).toEqual(["Act 4 is law: Ships up to 120 m may sail 60 m offshore."]);
  });

  it("opens the petition the act carries out", () => {
    const [n] = actNotices([proclaimed], new Set(), undefined, () => 1);
    expect(actionLabel(n!)).toBe("Read it");
    expect(noticePage(n!)).toEqual({ kind: "petition", number: 8 });
  });

  it("offers Step in again only when this page was built from another commit", () => {
    const notice = (build: string | undefined) => actNotices([proclaimed], new Set(), build, () => 1)[0]!;
    expect(secondLabel(notice(OTHER_SHA))).toBe("Step in again");
    expect(secondLabel(notice(ACT_SHA))).toBeNull();
    expect(secondLabel(notice(ACT_SHA.slice(0, 7)))).toBeNull();
    // In development the build's commit is unset: no reload is offered.
    expect(secondLabel(notice(undefined))).toBeNull();
    expect(secondLabel(notice(""))).toBeNull();
    expect(needsNewCode(OTHER_SHA.toUpperCase(), ACT_SHA)).toBe(true);
    expect(needsNewCode("not a commit", ACT_SHA)).toBe(false);
  });

  it("leaves the other notices' pages as they were, and has no second button on them", () => {
    const others: Notice[] = [
      { id: 1, kind: "site", text: "s", siteId: "x" },
      { id: 2, kind: "chat", text: "c", channel: "general", count: 1, postId: null },
      { id: 3, kind: "gift", text: "g", key: "k" },
      { id: 4, kind: "landed", text: "l", objectId: "o" },
    ];
    expect(others.map(noticePage)).toEqual([{ kind: "build", siteId: "x" }, { kind: "channel", channel: "general" }, { kind: "billing" }, null]);
    expect(others.map(secondLabel)).toEqual([null, null, null, null]);
  });

  it("finds the act for the commit now in force among the newest public events, leaving out others and taken-down ones", () => {
    const events = [
      { id: "e3", kind: "act.enacted", payload: { act: 3, number: 8, sha: ACT_SHA, description: "Ships.", pr: 7, petition: "p", lawFiles: [] } },
      { id: "e2", kind: "act.enacted", payload: { act: 2, number: 5, sha: OTHER_SHA, description: "Older.", pr: 4, petition: "p", lawFiles: [] } },
      { id: "e1", kind: "act.enacted", payload: null },
      { id: "e0", kind: "bill.merged", payload: { sha: ACT_SHA } },
    ];
    expect(proclamationsIn(events, ACT_SHA)).toEqual([{ id: "e3", act: 3, petition: 8, sha: ACT_SHA, description: "Ships." }]);
    expect(proclamationsIn(events, "d".repeat(40))).toEqual([]);
  });
});
