// @vitest-environment node
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, test, vi } from "vitest";

import * as net from "@/net";
import type { RepairNotice, RepairPage } from "@/net";
import { actionAriaLabel, noticePage, ONCE_KEPT, type Notice } from "@/app/ui/chrome/noticeRules";
import { markShown, shownOnce } from "@/app/ui/chrome/useNotices";
import { RepairCard, RepairTray } from "@/app/ui/drawer/pages/Repairs";
import { repairInbox } from "@/app/ui/drawer/repairInbox";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const pending = {
  id: "case-1" as RepairNotice["id"], object: "bridge" as RepairNotice["object"],
  last: "filing" as RepairNotice["last"], name: "Old bridge",
  state: "pending", by: "ana", to: "mika", eligibleAt: Date.UTC(2026, 11, 20, 9),
  current: true, reviewHeld: false, canObject: true, canAppeal: false,
  text: "Mark <deck> faces", reasons: null,
} satisfies RepairNotice;

function card(changes: Partial<RepairNotice> = {}, signedIn = true) {
  return renderToStaticMarkup(createElement(RepairCard, { notice: { ...pending, ...changes }, signedIn }));
}

test("the world alert leads to the maker's durable notice with both credits, the time and the case", () => {
  const alert: Notice = { id: 1, kind: "repair", citizen: "mika", text: "Repair pending: Old bridge" };
  expect(noticePage(alert)).toEqual({ kind: "profile" });
  expect(actionAriaLabel(alert)).toContain("Profile");
  const html = card();
  expect(html).toContain("Maker: mika · Repairer: ana");
  expect(html).toContain("2026-12-20T09:00:00.000Z");
  expect(html).toContain("/api/v1/repairs?id=case-1");
  expect(html).toContain("Mark &lt;deck&gt; faces");
  expect(html).toContain("Object and pause");
  expect(html).toContain("Public and permanent");
  expect(html).not.toContain("Appeal to the steward");
  expect(card({}, false)).not.toContain("<textarea");
});

test("a superseded filing keeps its record without suggesting review is still pending", () => {
  const html = card({ current: false, supersededByMaker: true, canObject: false, reviewHeld: true });
  expect(html).toContain("Closed — superseded by maker revision");
  expect(html).toContain("/api/v1/repairs?id=case-1");
  expect(html).not.toMatch(/pending|Earliest approval|Review in progress|<textarea/);
  expect(card({ current: false, canObject: false })).not.toContain("Closed");
});

test("the public result preserves the appeal option after application but not after final judgment", () => {
  const applied = card({ state: "applied", canObject: false, canAppeal: true, reasons: "Restores access." });
  expect(applied).toContain("Steward: Restores access.");
  expect(applied).toContain("Appeal to the steward");
  expect(applied).not.toContain("Object and pause");
  expect(card({ state: "reversed", canObject: false })).not.toContain("<textarea");
});

function browser() {
  const values = new Map<string, string>();
  const localStorage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  };
  vi.stubGlobal("window", Object.assign(new EventTarget(), { localStorage, setTimeout, clearTimeout }));
  const checks = vi.spyOn(net, "watchWaitingChecks").mockImplementation(() => vi.fn());
  const queries = vi.spyOn(net, "watchRepairs").mockImplementation(() => vi.fn());
  function deliver(index: number, page: RepairNotice[], next = "") {
    const [mine, , update] = queries.mock.calls[index]!;
    expect(mine).toBe(true);
    const result: RepairPage = { page, isDone: !next, continueCursor: next };
    update(result);
  }
  return { values, queries, checks, deliver, localStorage };
}

const second = { ...pending, id: "case-2" as RepairNotice["id"], last: "second" as RepairNotice["last"] };

test("a plan waiting while away is unread independently of fading alerts and leaves on expiry", () => {
  vi.useFakeTimers();
  const { checks, queries } = browser();
  const store = repairInbox("maker", "mika", false);
  const stop = store.subscribe(vi.fn());
  const id = "plan" as NonNullable<net.WaitingChecks>["plans"][number]["id"];
  markShown([id]);
  checks.mock.calls[0]![0]({
    open: true, neededMicros: 1, balanceMicros: 0,
    plans: [{ id, name: "plan", keyName: "agent", state: "waiting", createdAt: Date.now(), expiresAt: Date.now() + 500, ranAt: null }],
  });
  expect(queries).not.toHaveBeenCalled();
  expect(store.getSnapshot().waiting).toEqual([id]);
  expect(store.getSnapshot().read.has(id)).toBe(false);
  store.markRead({ last: id });
  markShown(Array.from({ length: ONCE_KEPT }, (_, i) => `alert-${i}`));
  expect(shownOnce().has("read:maker:plan")).toBe(true);
  expect(shownOnce().has("alert-0")).toBe(true);
  vi.advanceTimersByTime(500);
  expect(store.getSnapshot().waiting).toEqual([]);
  stop();
});

test("related proposals share a heading but keep separate links, objections, guidance and read marks", () => {
  const { deliver, values } = browser();
  const store = repairInbox("maker", "mika");
  const stop = store.subscribe(vi.fn());
  deliver(0, [
    pending, second,
    { ...second, id: "third" as RepairNotice["id"], by: "bea", last: "third" as RepairNotice["last"] },
    { ...pending, id: "fourth" as RepairNotice["id"], object: "other-bridge" as RepairNotice["object"], last: "fourth" as RepairNotice["last"] },
  ]);
  store.markRead(pending);
  const html = renderToStaticMarkup(createElement(RepairTray, { store, inbox: store.getSnapshot(), onProfile: vi.fn() }));
  expect(html).toContain("3 notices from ana");
  expect(html).toContain("1 notice from bea");
  expect(html).toContain("Old bridge · 2 cases");
  expect(html.match(/Old bridge · 1 case/g)).toHaveLength(2);
  expect(html).toContain("/api/v1/repairs?id=case-1");
  expect(html).toContain("/api/v1/repairs?id=case-2");
  expect(html.match(/Object and pause/g)).toHaveLength(4);
  expect(html.match(/Fix it myself/g)).toHaveLength(4);
  expect(html).toContain("revise it directly now");
  expect(html).toContain("pay for the check from your building balance");
  expect(html).toContain("not an objection and stops nothing");
  expect(html).toContain("public, permanent objection");
  expect(html).toContain("48 hours apply, they run from filing");
  expect(html.match(/Mark read/g)).toHaveLength(3);
  expect([...values.values()]).toEqual(['["read:maker:filing"]']);
  expect(card()).not.toContain("Fix it myself");
  stop();
});

test("six distinct spans share one repairer summary, not a proposal", () => {
  const { deliver } = browser();
  const store = repairInbox("maker", "cherian");
  const stop = store.subscribe(vi.fn());
  const spans = Array.from({ length: 6 }, (_, i) => ({
    ...pending, by: "andy", to: "cherian", name: "Zeeland",
    id: `case-${i}` as RepairNotice["id"], object: `span-${i}` as RepairNotice["object"], last: `filing-${i}` as RepairNotice["last"],
  }));
  deliver(0, spans);
  const html = renderToStaticMarkup(createElement(RepairTray, { store, inbox: store.getSnapshot(), onProfile: vi.fn() }));
  expect(html.match(/6 notices from andy/g)).toHaveLength(1);
  expect(html.match(/Zeeland · 1 case/g)).toHaveLength(6);
  expect(html.match(/Object and pause/g)).toHaveLength(6);
  for (const span of spans) expect(html).toContain(`/api/v1/repairs?id=${span.id}`);
  stop();
});

test("catch up beyond the first page after reload and discard obsolete cursor updates", () => {
  const { deliver, queries } = browser();
  const first = repairInbox("maker", "mika");
  const close = first.subscribe(vi.fn());
  deliver(0, [pending, second]);
  first.markRead(pending);
  first.markRead(second);
  close();
  const store = repairInbox("maker", "mika");
  const stop = store.subscribe(vi.fn());
  deliver(1, [pending], "older");
  expect(queries.mock.calls[2]?.[1]).toBe("older");
  deliver(2, [second]);
  expect(store.getSnapshot().rows).toEqual([pending]);
  const changed = { ...second, last: "ruling" as RepairNotice["last"] };
  deliver(2, [changed]);
  expect(store.getSnapshot().rows).toEqual([pending, changed]);
  expect(store.getSnapshot().read.has(changed.last)).toBe(false);
  store.markRead(changed);
  expect(store.getSnapshot().rows).toContain(changed);
  deliver(1, [changed], "shifted");
  deliver(2, [second]);
  expect(store.getSnapshot().rows).toEqual([changed]);
  expect(queries.mock.calls[3]?.[1]).toBe("shifted");
  stop();
});

test("a new account never inherits read marks or the prior citizen's cases; storage failures are visible", () => {
  const { deliver, localStorage } = browser();
  const a = repairInbox("maker", "mika");
  const close = a.subscribe(vi.fn());
  deliver(0, [pending]);
  a.markRead(pending);
  close();
  const b = repairInbox("other", "bea");
  const stop = b.subscribe(vi.fn());
  deliver(1, [pending]);
  expect(b.getSnapshot().rows).toEqual([]);
  expect(b.getSnapshot().read.size).toBe(0);
  b.retry();
  const other = { ...second, to: "bea" };
  deliver(2, [other]);
  vi.spyOn(localStorage, "setItem").mockImplementation(() => { throw new Error("Quota exceeded"); });
  b.markRead(other);
  expect(b.getSnapshot().temporary).toBe(true);
  expect(b.getSnapshot().read.has(other.last)).toBe(true);
  stop();
});

test("older cases load on demand even with unread notices; a failed page can be retried", () => {
  const { deliver, queries } = browser();
  const store = repairInbox("maker", "mika");
  const stop = store.subscribe(vi.fn());
  deliver(0, [pending], "older");
  expect(queries).toHaveBeenCalledTimes(1);
  store.more();
  queries.mock.calls[1]![3](new Error("Unavailable"));
  expect(store.getSnapshot().error).toBeTruthy();
  store.retry();
  deliver(2, [pending], "older");
  deliver(3, [second]);
  expect(store.getSnapshot()).toMatchObject({ rows: [pending, second], more: false, loading: false });
  stop();
});
