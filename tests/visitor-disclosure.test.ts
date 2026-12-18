import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { afterVisitorDisclosure, VISITOR_DISCLOSURE_MS } from "@/app/ui/chrome/visitorDisclosure";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function page() {
  const doc = Object.assign(new EventTarget(), { visibilityState: "visible" as DocumentVisibilityState });
  const timers = new Map<number, ReturnType<typeof setTimeout>>();
  let next = 0;
  const win = Object.assign(new EventTarget(), {
    requestAnimationFrame(callback: FrameRequestCallback) {
      const id = ++next;
      timers.set(id, setTimeout(() => { timers.delete(id); callback(performance.now()); }, 16));
      return id;
    },
    cancelAnimationFrame(id: number) {
      clearTimeout(timers.get(id));
      timers.delete(id);
    },
    setTimeout(callback: () => void, delay: number) {
      const id = ++next;
      timers.set(id, setTimeout(() => { timers.delete(id); callback(); }, delay));
      return id;
    },
    clearTimeout(id: number) {
      clearTimeout(timers.get(id));
      timers.delete(id);
    },
  });
  const visibility = (state: DocumentVisibilityState) => {
    doc.visibilityState = state;
    doc.dispatchEvent(new Event("visibilitychange"));
  };
  return { doc, win, visibility };
}

test("publishes only after a painted, readable disclosure without a click", async () => {
  const { doc, win } = page();
  const disclosed = vi.fn();
  const stop = afterVisitorDisclosure(doc, win, disclosed);
  await vi.advanceTimersByTimeAsync(VISITOR_DISCLOSURE_MS);
  expect(disclosed).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(16);
  expect(disclosed).toHaveBeenCalledOnce();
  stop();
});

test("a hidden or page-hidden visit must see the wording again before publishing", async () => {
  const { doc, win, visibility } = page();
  const disclosed = vi.fn();
  const stop = afterVisitorDisclosure(doc, win, disclosed);
  await vi.advanceTimersByTimeAsync(VISITOR_DISCLOSURE_MS / 2);
  visibility("hidden");
  await vi.advanceTimersByTimeAsync(VISITOR_DISCLOSURE_MS);
  expect(disclosed).not.toHaveBeenCalled();
  visibility("visible");
  await vi.advanceTimersByTimeAsync(16 + VISITOR_DISCLOSURE_MS / 2);
  win.dispatchEvent(new Event("pagehide"));
  await vi.advanceTimersByTimeAsync(VISITOR_DISCLOSURE_MS);
  expect(disclosed).not.toHaveBeenCalled();
  win.dispatchEvent(new Event("pageshow"));
  await vi.advanceTimersByTimeAsync(16 + VISITOR_DISCLOSURE_MS);
  expect(disclosed).toHaveBeenCalledOnce();
  stop();
});

test("a sign-in or unmount before entry cancels disclosure and all later publication", async () => {
  const { doc, win, visibility } = page();
  const disclosed = vi.fn();
  const stop = afterVisitorDisclosure(doc, win, disclosed);
  await vi.advanceTimersByTimeAsync(20);
  stop();
  visibility("hidden");
  visibility("visible");
  win.dispatchEvent(new Event("pageshow"));
  await vi.advanceTimersByTimeAsync(VISITOR_DISCLOSURE_MS * 2);
  expect(disclosed).not.toHaveBeenCalled();
});
