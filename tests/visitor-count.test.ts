// @vitest-environment node
/** A page counts only while a visitor can see the world, even when a report takes a long time. */
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import type { Id } from "../convex/_generated/dataModel";
import { LAW } from "../convex/law";
import type { leaveHere, reportHere } from "@/net/visitorsHere";
import { createVisitorCounter, createVisitorEntry } from "@/world/people/visitorCount";

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const interval = LAW.natural.presence.visitorReportSeconds * 1000;
const row = "first" as Id<"visitorsHere">;

function page() {
  const doc = Object.assign(new EventTarget(), { visibilityState: "visible" as DocumentVisibilityState });
  const win = new EventTarget();
  const report = vi.fn<typeof reportHere>().mockResolvedValue(row);
  const leave = vi.fn<typeof leaveHere>().mockResolvedValue(undefined);
  const counter = createVisitorCounter({ document: doc, window: win, report, leave, timers: globalThis });
  const visibility = (state: DocumentVisibilityState) => {
    doc.visibilityState = state;
    doc.dispatchEvent(new Event("visibilitychange"));
  };
  return { counter, report, leave, visibility, win };
}

test("the public visit waits for disclosure and stops immediately on sign-in", async () => {
  const { counter, report, leave } = page();
  const entry = createVisitorEntry((active) => counter.setVisitor(active));
  counter.started();
  entry.setAvatarAct(true);
  entry.setVisitor(true);
  await vi.advanceTimersByTimeAsync(interval * 2);
  expect(report).not.toHaveBeenCalled();
  entry.disclose();
  expect(report).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(0);
  entry.setVisitor(false);
  expect(leave).toHaveBeenCalledWith(row);
  await vi.advanceTimersByTimeAsync(interval);
  expect(report).toHaveBeenCalledOnce();
  entry.setVisitor(true);
  await vi.advanceTimersByTimeAsync(interval);
  expect(report).toHaveBeenCalledOnce();
  entry.disclose();
  expect(report).toHaveBeenCalledTimes(2);
  counter.dispose();
});

test("disclosure never makes a signed-in page report as a visitor", async () => {
  const { counter, report } = page();
  const entry = createVisitorEntry((active) => counter.setVisitor(active));
  counter.started();
  entry.setAvatarAct(true);
  entry.setVisitor(false);
  entry.disclose();
  await vi.advanceTimersByTimeAsync(interval);
  expect(report).not.toHaveBeenCalled();
  entry.setVisitor(true);
  await vi.advanceTimersByTimeAsync(interval);
  expect(report).not.toHaveBeenCalled();
  entry.disclose();
  expect(report).toHaveBeenCalledOnce();
  counter.dispose();
});

test("the pending enactment does not report, while old-law visits still count without an avatar", async () => {
  const { counter, report, leave } = page();
  const states: boolean[] = [];
  const entry = createVisitorEntry((active, avatar) => {
    states.push(avatar);
    counter.setVisitor(active);
  });
  counter.started();
  entry.setVisitor(true);
  entry.disclose();
  await vi.advanceTimersByTimeAsync(interval);
  expect(report).not.toHaveBeenCalled();
  entry.setAvatarAct(false);
  expect(report).toHaveBeenCalledOnce();
  expect(states.at(-1)).toBe(false);
  await vi.advanceTimersByTimeAsync(0);
  entry.setAvatarAct(true);
  expect(leave).toHaveBeenCalledWith(row);
  await vi.advanceTimersByTimeAsync(interval);
  expect(report).toHaveBeenCalledOnce();
  entry.disclose();
  expect(report).toHaveBeenCalledTimes(2);
  expect(states.at(-1)).toBe(true);
  counter.dispose();
});

test("a visitor reports on the first frame and sends back the same row every report interval", async () => {
  const { counter, report } = page();
  counter.setVisitor(true);
  await vi.advanceTimersByTimeAsync(interval);
  expect(report).not.toHaveBeenCalled();
  counter.started();
  expect(report.mock.calls).toEqual([[null]]);
  await vi.advanceTimersByTimeAsync(interval - 1);
  expect(report).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(interval + 1);
  expect(report.mock.calls).toEqual([[null], [row], [row]]);
  counter.dispose();
});

test("hiding the tab leaves at once and coming back starts with no row", async () => {
  const beacon = vi.fn().mockReturnValue(true);
  vi.stubGlobal("navigator", { sendBeacon: beacon });
  const { counter, report, leave, visibility, win } = page();
  counter.started();
  counter.setVisitor(true);
  await vi.advanceTimersByTimeAsync(0);
  visibility("hidden");
  expect(leave.mock.calls).toEqual([[row]]);
  expect(beacon).toHaveBeenCalledWith("/api/visitor-leave", JSON.stringify({ row }));
  await vi.advanceTimersByTimeAsync(interval * 2);
  expect(report).toHaveBeenCalledTimes(1);
  visibility("visible");
  expect(report.mock.calls).toEqual([[null], [null]]);
  await vi.advanceTimersByTimeAsync(0);
  win.dispatchEvent(new Event("pagehide"));
  expect(leave.mock.calls).toEqual([[row], [row]]);
  expect(beacon).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(interval);
  expect(report).toHaveBeenCalledTimes(2);
  counter.dispose();
});

test("signing in leaves the row and stops reports", async () => {
  const beacon = vi.fn().mockReturnValue(true);
  vi.stubGlobal("navigator", { sendBeacon: beacon });
  const { counter, report, leave } = page();
  counter.setVisitor(true);
  counter.started();
  await vi.advanceTimersByTimeAsync(0);
  counter.setVisitor(false);
  expect(leave.mock.calls).toEqual([[row]]);
  expect(beacon).toHaveBeenCalledWith("/api/visitor-leave", JSON.stringify({ row }));
  await vi.advanceTimersByTimeAsync(interval);
  expect(report).toHaveBeenCalledTimes(1);
  counter.dispose();
});

test("a failed exit beacon cannot prevent the HTTP leave or clearing the active row", async () => {
  const error = new Error("beacon blocked");
  vi.stubGlobal("navigator", { sendBeacon: () => { throw error; } });
  const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
  const onRow = vi.fn();
  const doc = Object.assign(new EventTarget(), { visibilityState: "visible" as DocumentVisibilityState });
  const leave = vi.fn<typeof leaveHere>().mockResolvedValue(undefined);
  const counter = createVisitorCounter({
    document: doc, window: new EventTarget(),
    report: vi.fn<typeof reportHere>().mockResolvedValue(row), leave, onRow,
  });
  counter.setVisitor(true);
  counter.started();
  await vi.advanceTimersByTimeAsync(0);
  doc.visibilityState = "hidden";
  doc.dispatchEvent(new Event("visibilitychange"));
  expect(warning).toHaveBeenCalledWith("Visitor exit beacon failed; trying the HTTP leave.", error);
  expect(leave).toHaveBeenCalledWith(row);
  expect(onRow).toHaveBeenLastCalledWith(null);
  warning.mockRestore();
  counter.dispose();
});

test("a page waiting to hear who is signed in and a citizen's page both stay quiet", async () => {
  const { counter, report } = page();
  counter.started();
  await vi.advanceTimersByTimeAsync(interval);
  counter.setVisitor(false);
  await vi.advanceTimersByTimeAsync(interval);
  expect(report).not.toHaveBeenCalled();
  counter.dispose();
});

test("a row that arrives after disposal is left at once", async () => {
  const { counter, report, leave } = page();
  counter.setVisitor(true);
  counter.started();
  counter.dispose();
  expect(leave).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(0);
  expect(leave.mock.calls).toEqual([[row]]);
  await vi.advanceTimersByTimeAsync(interval);
  expect(report).toHaveBeenCalledTimes(1);
});

test("a slow report finishes before a returning page starts fresh", async () => {
  const { counter, report, leave, visibility } = page();
  let finish!: (id: Id<"visitorsHere">) => void;
  report.mockReturnValueOnce(new Promise<Id<"visitorsHere">>((resolve) => {
    finish = resolve;
  }));
  counter.setVisitor(true);
  counter.started();
  await vi.advanceTimersByTimeAsync(interval);
  visibility("hidden");
  visibility("visible");
  expect(report).toHaveBeenCalledTimes(1);
  const late = "late" as Id<"visitorsHere">;
  finish(late);
  await vi.advanceTimersByTimeAsync(0);
  expect(leave.mock.calls).toEqual([[late]]);
  expect(report.mock.calls).toEqual([[null], [null]]);
  counter.dispose();
  expect(leave).toHaveBeenLastCalledWith(row);
});

test("the next report keeps the row after a failure and forgets it after a null reply", async () => {
  const { counter, report } = page();
  report.mockResolvedValueOnce(row).mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(null);
  counter.setVisitor(true);
  counter.started();
  await vi.advanceTimersByTimeAsync(interval * 3);
  expect(report.mock.calls).toEqual([[null], [row], [row], [null]]);
  counter.dispose();
});

test("a guest pose sender follows only the active page row, including late reports and sign-in", async () => {
  const doc = Object.assign(new EventTarget(), { visibilityState: "visible" as DocumentVisibilityState });
  const win = new EventTarget();
  const report = vi.fn<typeof reportHere>();
  const leave = vi.fn<typeof leaveHere>().mockResolvedValue(undefined);
  const onRow = vi.fn();
  let finish!: (id: Id<"visitorsHere">) => void;
  report.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; })).mockResolvedValue(row);
  const id = "2fc138aa-a740-4ec9-b609-d08b3ebd2b37";
  const counter = createVisitorCounter({ document: doc, window: win, report, leave, onRow, publicId: id });
  counter.setVisitor(true);
  counter.started();
  expect(report).toHaveBeenCalledWith(null, id);
  doc.visibilityState = "hidden";
  doc.dispatchEvent(new Event("visibilitychange"));
  finish("late" as Id<"visitorsHere">);
  await vi.advanceTimersByTimeAsync(0);
  expect(onRow).not.toHaveBeenCalledWith("late");
  expect(leave).toHaveBeenCalledWith("late");
  doc.visibilityState = "visible";
  doc.dispatchEvent(new Event("visibilitychange"));
  await vi.advanceTimersByTimeAsync(0);
  expect(onRow).toHaveBeenLastCalledWith(row);
  counter.setVisitor(false);
  expect(onRow).toHaveBeenLastCalledWith(null);
  expect(leave).toHaveBeenCalledWith(row);
  counter.dispose();
});
