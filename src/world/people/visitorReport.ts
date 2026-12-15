/**
 * A visitor's page tells its own agent where the visitor stands, while the
 * page holds the visitor key it put in their copied line (src/net/visitorKey.ts).
 * It is not presence: no one else sees it, and it writes only the key's one
 * reading (LAWS/natural/presence.md). It sends under the citizens' own rules
 * and rates (sendRule.ts, rates.ts) through the same sender, so a visitor
 * standing still sends a heartbeat every RESTING_INTERVAL_MS, well inside the
 * law's presence timeout, and a hidden or closed tab clears the reading.
 *
 *   const r = createVisitorReporter({ document, window });
 *   r.setVisitor(true);                       // not signed in
 *   r.tick(performance.now(), walker.feet, rig.heading);  // every frame: the figure's facing
 *   r.dispose();
 */
import { heldVisitorKey, leaveVisitorWhere, reportVisitorWhere, type PageVisitorKey } from "@/net/visitorKey";
import { createPresenceSender, type PresenceSender } from "./sender";

export interface VisitorReporter {
  tick(now: number, feet: { x: number; y: number; z: number }, heading: number): void;
  /** Not signed in (true). A citizen's page sends presence instead, and this sends nothing. */
  setVisitor(visitor: boolean): void;
  dispose(): void;
}

export function createVisitorReporter(
  options: {
    held?: () => PageVisitorKey | null;
    send?: (key: string, position: { x: number; y: number; z: number }, heading: number) => Promise<unknown>;
    leave?: (key: string) => Promise<unknown>;
    document?: Pick<Document, "addEventListener" | "removeEventListener" | "visibilityState">;
    window?: Pick<Window, "addEventListener" | "removeEventListener">;
  } = {},
): VisitorReporter {
  const held = options.held ?? (() => heldVisitorKey());
  const send = options.send ?? reportVisitorWhere;
  const leave = options.leave ?? leaveVisitorWhere;
  let visitor = false;
  let key: string | null = null;
  let sender: PresenceSender | null = null;

  const stop = () => {
    // Leaving with the old key: the sender says leave only when it had sent something.
    sender?.dispose();
    sender = null;
    key = null;
  };

  return {
    tick(now, feet, heading) {
      const k = visitor ? held() : null;
      if (k?.key !== key) {
        stop();
        if (k) {
          const mine = k.key;
          key = mine;
          // HARDEN LATER: a tab left open and visible keeps reporting until the key
          // runs out (an hour), even if no one is at it. The citizens' sender works
          // the same way; a fix would stop after some minutes with no input.
          sender = createPresenceSender({
            send: (p, h) => send(mine, p, h),
            leave: () => leave(mine),
            document: options.document,
            window: options.window,
          });
          // The sender's "citizen" switch turns sending on; here it means "this page holds a visitor key".
          sender.setCitizen(true);
        }
      }
      sender?.tick(now, feet, heading);
    },
    setVisitor(next) {
      visitor = next;
      if (!next) stop();
    },
    dispose: stop,
  };
}
