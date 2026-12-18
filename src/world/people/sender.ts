/**
 * Saying where you are. The seam:
 *
 *   const sender = createPresenceSender({ present: () => peopleHere });
 *   sender.setCitizen(true);              // after "who am I" says signed in
 *   sender.tick(performance.now(), walker.feet, walker.yaw);   // every frame
 *   sender.dispose();                     // leaves, and stops listening
 *
 * `tick` is cheap and allocates nothing on the frames it decides to wait, which
 * is nearly all of them. When to send is the pure rule in sendRule.ts; the
 * rates are in rates.ts. A visitor uses this sender with their own ephemeral
 * row's move and clear functions. Only one send is ever on its way: a frame that finds one in flight
 * waits, and the next send carries the latest spot, so nothing queues behind a
 * slow one. A refusal from the server (TOO_FAST, OUT_OF_BOUNDS and so on) is
 * swallowed and the next send goes as usual; two in a row start fresh.
 *
 * When the tab is hidden or closed the sender calls `presence.leave`, so the
 * citizen stops being shown at once instead of after the 30 s timeout. When it
 * comes back, the next tick starts fresh where the walker stands.
 *
 * Heading is the walker's yaw: a person facing heading h looks along
 * (-sin h, 0, -cos h), as the camera does.
 */
import { leavePresence, sendPosition } from "@/net/presence";
import { crossPortal } from "../gameplay";
import type { Walker } from "../walker";
import { decide, initialSendState, type SendState, type Spot } from "./sendRule";

export interface PresenceSender {
  cross(now: number, walker: Walker, heading: number): void;
  /** Call every frame with the walker's feet and heading. `now` in ms (performance.now()). */
  tick(now: number, feet: { x: number; y: number; z: number }, heading: number, support?: string, sample?: number): void;
  /** Signed in as a citizen (true) or a visitor (false). Becoming a visitor stops sending. */
  setCitizen(citizen: boolean): void;
  /** Leave, and stop listening for the tab being hidden. */
  dispose(): void;
}

export interface SenderOptions {
  cross?: typeof crossPortal;
  /** How many people are present now, to slow the moving rate in a crowd. */
  present?: () => number;
  send?: (position: { x: number; y: number; z: number }, heading: number, support?: string, sample?: number) => Promise<unknown>;
  leave?: () => Promise<unknown>;
  /** The page to watch for hiding and closing. Omit in tests. */
  document?: Pick<Document, "addEventListener" | "removeEventListener" | "visibilityState">;
  window?: Pick<Window, "addEventListener" | "removeEventListener">;
}

export function createPresenceSender(options: SenderOptions = {}): PresenceSender {
  const send = options.send ?? sendPosition;
  const leave = options.leave ?? leavePresence;
  const present = options.present ?? (() => 1);
  const doc = options.document;
  const win = options.window;

  let state: SendState = initialSendState();
  let citizen = false;
  let hidden = doc ? doc.visibilityState === "hidden" : false;
  let disposed = false;
  const started = new WeakMap<NonNullable<Walker["crossing"]>, number>();
  // Bumped whenever sending stops, so a reply to an older send cannot write over newer state.
  let epoch = 0;
  const spot: Spot = { x: 0, y: 0, z: 0, heading: 0 };
  const position = { x: 0, y: 0, z: 0 };

  const stop = (sayLeave: boolean) => {
    epoch++;
    const hadRow = state.accepted !== null || state.inFlight;
    state = initialSendState();
    if (sayLeave && hadRow) void leave().catch(() => {});
  };

  const go = async (fresh: boolean, now: number, s: Spot, mine: number, support?: string, sample?: number) => {
    try {
      if (fresh) await leave();
      if (mine !== epoch) return;
      position.x = s.x;
      position.y = s.y;
      position.z = s.z;
      await send(position, s.heading, support, sample);
      if (mine !== epoch) return;
      state.accepted = { ...s, at: now };
      state.refusals = 0;
    } catch {
      // Refused or lost: keep quiet. The next send measures from the last
      // accepted spot, so mark the attempt as not sent there.
      if (mine !== epoch) return;
      state.refusals++;
      if (state.sent && state.accepted) Object.assign(state.sent, state.accepted, { at: now });
    } finally {
      if (mine === epoch) state.inFlight = false;
    }
  };

  const tick: PresenceSender["tick"] = (now, feet, heading, support, sample) => {
    if (!citizen || hidden || disposed) return;
    spot.x = feet.x;
    spot.y = feet.y;
    spot.z = feet.z;
    spot.heading = heading;
    const decision = decide(state, spot, now, present());
    if (decision === "wait") return;
    const s = { ...spot };
    state.inFlight = true;
    state.sent = { ...s, at: now };
    if (decision === "fresh") {
      state.accepted = null;
      state.refusals = 0;
    }
    void go(decision === "fresh", now, s, epoch, support, sample);
  };

  const onVisibility = () => {
    const nowHidden = doc?.visibilityState === "hidden";
    if (nowHidden === hidden) return;
    hidden = nowHidden;
    if (hidden && citizen) stop(true);
  };
  const onPageHide = () => {
    if (citizen) stop(true);
  };
  doc?.addEventListener("visibilitychange", onVisibility);
  win?.addEventListener("pagehide", onPageHide);

  return {
    cross(now, walker, heading) {
      const trip = walker.crossing;
      if (!trip) return;
      const waitingSince = started.get(trip) ?? now;
      started.set(trip, waitingSince);
      // A disconnected socket must not pin the walker to the entrance.
      if (now - waitingSince >= 5000) {
        walker.finishCrossing(trip);
        console.warn("Portal confirmation timed out");
        return;
      }
      if (state.inFlight) return;
      if (!citizen || hidden || disposed || !walker.support || !state.accepted) {
        walker.finishCrossing(trip);
        return;
      }
      const mine = epoch;
      const { x, y, z } = walker.feet;
      state.inFlight = true;
      void (options.cross ?? crossPortal)({ x, y, z }, heading, walker.support, trip).then(arrival => {
        if (mine !== epoch || trip !== walker.crossing) return;
        state.accepted = { ...arrival, heading, at: now };
        state.sent = { ...state.accepted };
        state.refusals = 0;
        walker.finishCrossing(trip, arrival);
      }).catch(error => {
        console.warn("Portal crossing refused", error);
      }).finally(() => {
        walker.finishCrossing(trip);
        if (mine === epoch) state.inFlight = false;
      });
    },
    tick,
    setCitizen(next) {
      if (next === citizen) return;
      citizen = next;
      // Signing out ends the session first, so a leave would be refused; the row times out.
      if (!next) stop(false);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (citizen) stop(true);
      doc?.removeEventListener("visibilitychange", onVisibility);
      win?.removeEventListener("pagehide", onPageHide);
    },
  };
}
