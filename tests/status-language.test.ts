// @vitest-environment node
/**
 * The status language's words (src/app/ui/status.ts) and the drawer pill's
 * counts (src/app/ui/chrome/DrawerPill.tsx, src/app/ui/counts.ts): what each
 * mark says for a person, an agent and the steward, that a quiet agent shows
 * only to its own person, and how the pill says its counts and gives way when
 * it does not fit.
 */
import { expect, test } from "vitest";

import { accessibleName, variants } from "@/app/ui/chrome/DrawerPill";
import { agentsAtWorkNow, agentsInWords, citizensInWords, visitorsInWords } from "@/app/ui/counts";
import { agentsOf, type AtWorkRow, ago, presentNames, PRESENT_MS, SEEN_MS, stewardStatus, timeLeft } from "@/app/ui/status";

const NOW = 1_000_000_000;
const row = (over: Partial<AtWorkRow>): AtWorkRow => ({ id: "r1", name: "mika", called: null, act: "check", site: null, place: null, at: NOW - 12_000, ...over });

test("an agent at work says what it is doing and how long ago, with the mark for it", () => {
  expect(agentsOf("mika", [row({})], NOW)[0]).toMatchObject({ id: "r1", kind: "working", words: "checking a plan · 12 s ago" });
  expect(agentsOf("mika", [row({ act: "person" })], NOW)[0]).toMatchObject({ kind: "here", words: "with mika" });
  expect(agentsOf("mika", [row({ act: "commit", at: NOW - 30_000 })], NOW)[0]).toMatchObject({ kind: "here", words: "just landed a build · 30 s ago" });
});

test("an agent fades with its twinkle, and another person's agents are not theirs", () => {
  expect(agentsOf("mika", [row({ at: NOW - SEEN_MS - 1 })], NOW)).toEqual([]);
  expect(agentsOf("bea", [row({})], NOW)).toEqual([]);
});

test("your own quiet key shows under you as away, and a held plan as waiting; no one else's list has them", () => {
  const own = [
    { name: "slow one", atWork: null, waiting: false },
    { name: "busy one", atWork: "r1", waiting: true },
  ];
  const lines = agentsOf("mika", [row({})], NOW, own);
  expect(lines.map((l) => [l.kind, l.words])).toEqual([
    ["waiting", "plan held · balance short"],
    ["away", "quiet"],
  ]);
  expect(agentsOf("mika", [row({})], NOW, null).map((l) => l.kind)).toEqual(["working"]);
});

test("people are here while present and away otherwise", () => {
  const rows = [
    { citizen: "c1", name: "mika", at: NOW - 1_000 },
    { citizen: "c2", name: "bea", at: NOW - PRESENT_MS - 1 },
  ];
  expect([...presentNames(rows, NOW)]).toEqual(["mika"]);
});

test("the steward's five states, from public facts alone", () => {
  const sky = { inOffice: true, budgetSpent: false, ruling: false, desk: null, reviewing: null };
  expect(stewardStatus(sky)).toMatchObject({ kind: "here", words: "In office" });
  expect(stewardStatus({ ...sky, ruling: true, desk: { petition: 4, title: "A bench" } })).toMatchObject({ kind: "working", words: "Ruling on a petition", petition: 4, desk: "petition" });
  expect(stewardStatus({ ...sky, reviewing: { petition: 5, title: "", pr: 9 } })).toMatchObject({ kind: "working", words: "Reviewing a bill", petition: 5, desk: "bill" });
  expect(stewardStatus({ ...sky, inOffice: false })).toMatchObject({ kind: "away", words: "Out of office" });
  expect(stewardStatus({ ...sky, inOffice: false, budgetSpent: true })).toMatchObject({ kind: "out", words: "Out until next month" });
});

test("times read plainly", () => {
  expect(ago(1_000)).toBe("just now");
  expect(ago(3 * 60_000)).toBe("3 min ago");
  expect(ago(12_000)).toBe("12 s ago");
  expect(timeLeft(6 * 60_000)).toBe("about 6 min left");
});

test("the pill says all three counts in words for those who cannot see the icons", () => {
  expect(agentsAtWorkNow([{ at: NOW }, { at: NOW - SEEN_MS - 1 }], NOW)).toBe(1);
  expect(citizensInWords(1)).toBe("1 citizen");
  expect(visitorsInWords(0)).toBe("0 visitors looking around");
  expect(visitorsInWords(1)).toBe("1 visitor looking around");
  expect(visitorsInWords(2)).toBe("2 visitors looking around");
  expect(visitorsInWords(1234)).toBe("1,234 visitors looking around");
  expect(agentsInWords(2)).toBe("2 agents at work");
  expect(accessibleName({ day: "Day 63", time: "3:40 pm", counts: { citizens: 4, visitors: 0, agents: 2 } })).toBe("Open the drawer. Day 63. 3:40 pm. 4 citizens. 0 visitors looking around. 2 agents at work.");
  expect(accessibleName({ day: "Day 63", time: "3:40 pm", counts: { citizens: 1, visitors: 1, agents: 1 } })).toBe("Open the drawer. Day 63. 3:40 pm. 1 citizen. 1 visitor looking around. 1 agent at work.");
  expect(accessibleName({ day: "Day 66", time: "4:00 am", counts: { citizens: 1, visitors: 2, agents: 0 } })).toBe("Open the drawer. Day 66. 4:00 am. 1 citizen. 2 visitors looking around. 0 agents at work.");
  expect(accessibleName({ day: null, time: null, counts: null })).toBe("Open the drawer.");
});

test("the pill tries the time with the counts before giving the clock the space to itself", () => {
  const counts = { citizens: 4, visitors: 2, agents: 0 };
  expect(variants({ day: "Day 63", time: "3:40 pm", counts })).toEqual([
    { clock: ["Day 63", "3:40 pm"], counts: true, stacked: false },
    { clock: ["3:40 pm"], counts: true, stacked: false },
    { clock: ["Day 63", "3:40 pm"], counts: false, stacked: false },
    { clock: ["Day 63", "3:40 pm"], counts: false, stacked: true },
  ]);
  expect(variants({ day: null, time: "3:40 pm", counts })).toEqual([
    { clock: ["3:40 pm"], counts: true, stacked: false },
    { clock: ["3:40 pm"], counts: false, stacked: false },
  ]);
});
