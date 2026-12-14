/** The sender (src/world/people/sender.ts): one send at a time, refusals swallowed, leave on hide. */
import { expect, test } from "vitest";

import { MOVING_INTERVAL_MS, RESTING_INTERVAL_MS } from "../../src/world/people/rates";
import { createPresenceSender } from "../../src/world/people/sender";

type Call = { kind: "send" | "leave"; x?: number; resolve: () => void; reject: (e: unknown) => void };

function harness() {
  const calls: Call[] = [];
  const pending = (kind: Call["kind"], x?: number) =>
    new Promise<void>((resolve, reject) => calls.push({ kind, x, resolve, reject }));
  const listeners = new Map<string, () => void>();
  const doc = {
    visibilityState: "visible" as DocumentVisibilityState,
    addEventListener: (type: string, fn: () => void) => listeners.set(type, fn),
    removeEventListener: (type: string) => listeners.delete(type),
  };
  const win = {
    addEventListener: (type: string, fn: () => void) => listeners.set(type, fn),
    removeEventListener: (type: string) => listeners.delete(type),
  };
  const sender = createPresenceSender({
    send: (p) => pending("send", p.x),
    leave: () => pending("leave"),
    document: doc as unknown as Document,
    window: win as unknown as Window,
  });
  const flush = () => new Promise((r) => setTimeout(r, 0));
  /** Answer the first two calls (the fresh start's leave and send). */
  const started = async () => {
    sender.setCitizen(true);
    sender.tick(0, feet(0), 0);
    calls[0]!.resolve();
    await flush();
    calls[1]!.resolve();
    await flush();
  };
  return { calls, sender, doc, listeners, flush, started };
}

const feet = (x: number) => ({ x, y: 1, z: 0 });

test("a visitor sends nothing", () => {
  const { calls, sender } = harness();
  sender.tick(0, feet(0), 0);
  sender.tick(5000, feet(1), 0);
  expect(calls).toHaveLength(0);
});

test("a citizen starts fresh, then sends at the moving rate, never two at once", async () => {
  const { calls, sender, flush } = harness();
  sender.setCitizen(true);
  sender.tick(0, feet(0), 0);
  expect(calls.map((c) => c.kind)).toEqual(["leave"]);
  calls[0]!.resolve();
  await flush();
  expect(calls.map((c) => c.kind)).toEqual(["leave", "send"]);
  // Still on its way: frames go by and nothing more is sent.
  for (let t = 16; t < 2000; t += 16) sender.tick(t, feet(t / 1000), 0);
  expect(calls).toHaveLength(2);
  calls[1]!.resolve();
  await flush();
  // The next send carries the latest spot, not a queue of old ones.
  sender.tick(2000, feet(2), 0);
  expect(calls).toHaveLength(3);
  expect(calls[2]).toMatchObject({ kind: "send", x: 2 });
  calls[2]!.resolve();
  await flush();
  sender.tick(2000 + MOVING_INTERVAL_MS - 1, feet(2.5), 0);
  expect(calls).toHaveLength(3);
  sender.tick(2000 + MOVING_INTERVAL_MS, feet(2.6), 0);
  expect(calls).toHaveLength(4);
});

test("a refusal is swallowed and the next send goes as usual; a second in a row starts fresh", async () => {
  const { calls, sender, flush, started } = harness();
  await started();
  sender.tick(400, feet(1), 0);
  calls[2]!.reject(new Error("TOO_FAST"));
  await flush();
  sender.tick(800, feet(1.5), 0);
  expect(calls[3]).toMatchObject({ kind: "send", x: 1.5 });
  calls[3]!.reject(new Error("TOO_FAST"));
  await flush();
  sender.tick(1200, feet(2), 0);
  expect(calls[4]!.kind).toBe("leave");
});

test("a jump to a far place clears the row before sending", async () => {
  const { calls, sender, started } = harness();
  await started();
  sender.tick(500, feet(80), 0);
  expect(calls[2]!.kind).toBe("leave");
});

test("standing still sends only a heartbeat", async () => {
  const { calls, sender, started } = harness();
  await started();
  for (let t = 0; t < RESTING_INTERVAL_MS; t += 16) sender.tick(t, feet(0), 0);
  expect(calls).toHaveLength(2);
  sender.tick(RESTING_INTERVAL_MS, feet(0), 0);
  expect(calls).toHaveLength(3);
});

test("hiding the tab leaves; coming back starts fresh", async () => {
  const { calls, sender, doc, listeners, started } = harness();
  await started();
  doc.visibilityState = "hidden";
  listeners.get("visibilitychange")!();
  expect(calls[2]!.kind).toBe("leave");
  sender.tick(1000, feet(0), 0);
  expect(calls).toHaveLength(3);
  doc.visibilityState = "visible";
  listeners.get("visibilitychange")!();
  sender.tick(60_000, feet(30), 0);
  expect(calls[3]!.kind).toBe("leave");
});

test("closing the page leaves", async () => {
  const { calls, listeners, started } = harness();
  await started();
  listeners.get("pagehide")!();
  expect(calls[2]!.kind).toBe("leave");
});

test("signing out stops sending without a leave the server would refuse", async () => {
  const { calls, sender, started } = harness();
  await started();
  sender.setCitizen(false);
  sender.tick(20_000, feet(3), 0);
  expect(calls).toHaveLength(2);
});
