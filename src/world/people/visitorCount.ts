/**
 * A visitor's page counts once it has drawn the world and is in view.
 * It keeps its row id in memory only while it counts. A timer tells the
 * world the page is still here; a separate ephemeral row carries the current pose.
 *
 *   const counter = createVisitorCounter({ document, window });
 *   counter.setVisitor(true);  // "who am I" says signed out
 *   counter.started();         // the first frame has been drawn
 *   counter.dispose();
 */
import type { Id } from "../../../convex/_generated/dataModel";
import { LAW } from "../../../convex/law";
import { leaveHere, reportHere } from "@/net/visitorsHere";
import { beaconLeaveHere } from "@/net/visitorExitBeacon";

export interface VisitorCounter {
  setVisitor(visitor: boolean): void;
  started(): void;
  dispose(): void;
}

/** Preserve invisible visits until the avatar act; visible visits wait for disclosure. */
export function createVisitorEntry(setReporting: (active: boolean, avatar: boolean) => void) {
  let visitor = false;
  let disclosed = false;
  let avatarAct: boolean | null = null;
  const update = () => {
    const avatar = visitor && avatarAct === true && disclosed;
    setReporting(visitor && (avatarAct === false || avatar), avatar);
  };
  return {
    setVisitor(next: boolean) {
      visitor = next;
      if (!next) disclosed = false;
      update();
    },
    setAvatarAct(next: boolean | null) {
      if (avatarAct === next) return;
      setReporting(false, false);
      avatarAct = next;
      disclosed = false;
      update();
    },
    disclose() {
      if (!visitor || avatarAct !== true || disclosed) return;
      disclosed = true;
      update();
    },
  };
}

type PageEvents = Pick<EventTarget, "addEventListener" | "removeEventListener">;

export function createVisitorCounter(options: {
  document: PageEvents & Pick<Document, "visibilityState">;
  window: PageEvents;
  report?: typeof reportHere;
  leave?: typeof leaveHere;
  publicId?: string;
  onRow?: (row: Id<"visitorsHere"> | null) => void;
  timers?: Pick<typeof globalThis, "setInterval" | "clearInterval">;
}): VisitorCounter {
  const { document: doc, window: win, report = reportHere, leave = leaveHere, timers = globalThis } = options;
  let visitor = false;
  let drawn = false;
  let visible = doc.visibilityState === "visible";
  let disposed = false;
  let timer: ReturnType<typeof setInterval> | null = null;
  let row: Id<"visitorsHere"> | null = null;
  let inFlight = false;
  let epoch = 0;

  const drop = (id: Id<"visitorsHere">) => {
    beaconLeaveHere(id);
    // If the page cannot reach the server, the row will time out.
    void leave(id).catch(() => {});
  };

  const send = async () => {
    if (inFlight || timer === null) return;
    inFlight = true;
    const mine = epoch;
    const sent = row;
    try {
      const next = await (options.publicId ? report(sent, options.publicId) : report(sent));
      if (mine === epoch) {
        row = next;
        if (next !== sent) options.onRow?.(next);
      }
      else if (next !== null && next !== sent) drop(next);
    } catch {
      // Keep the row and try again when the timer rings.
    } finally {
      inFlight = false;
      // The page may have left and come back while the old report was on its way.
      if (mine !== epoch && timer !== null) void send();
    }
  };

  const update = () => {
    if (drawn && visitor && visible && !disposed) {
      if (timer !== null) return;
      timer = timers.setInterval(send, LAW.natural.presence.visitorReportSeconds * 1000);
      void send();
    } else if (timer !== null) {
      timers.clearInterval(timer);
      timer = null;
      epoch++;
      if (row !== null) drop(row);
      row = null;
      options.onRow?.(null);
    }
  };

  const onVisibility = () => {
    visible = doc.visibilityState === "visible";
    update();
  };
  const onPageHide = () => {
    visible = false;
    update();
  };
  doc.addEventListener("visibilitychange", onVisibility);
  win.addEventListener("pagehide", onPageHide);
  win.addEventListener("pageshow", onVisibility);

  return {
    setVisitor(next) {
      visitor = next;
      update();
    },
    started() {
      drawn = true;
      update();
    },
    dispose() {
      disposed = true;
      update();
      doc.removeEventListener("visibilitychange", onVisibility);
      win.removeEventListener("pagehide", onPageHide);
      win.removeEventListener("pageshow", onVisibility);
    },
  };
}
