import { expect, test } from "vitest";

import { buildBoxRules } from "../src/app/ui/chrome/buildBoxRules";
import { activity, deliveryNote, exactAmount, meter } from "../src/app/ui/drawer/pages/agentWords";

test("the meter shows even a tiny charge", () => {
  expect(meter({ usedMicros: 0 })).toBe("Used $0.00 so far");
  expect(meter({ usedMicros: 520 })).toBe("Used $0.00052 so far");
  expect(meter({ usedMicros: 104_000 })).toBe("Used $0.104 so far");
});

test("an open session says it is working only while a message is on its way or OpenAI says a turn runs", () => {
  expect(activity("open", true)).toBe("Working…");
  // A failure notice or a quiet agent leaves it quiet, whatever the last line is.
  expect(activity("open", false)).toBeNull();
});

test("the session's own changes come first", () => {
  expect(activity("starting", false)).toBe("Starting…");
  expect(activity("closing", true)).toBe("Ending…");
  expect(activity("closed", true)).toBeNull();
});

test("a message that has not plainly arrived says so", () => {
  expect(deliveryNote("sending")).toBe("Sending…");
  expect(deliveryNote("unknown")).toBe("Not confirmed");
  expect(deliveryNote("failed")).toBe("Not sent");
  expect(deliveryNote("delivered")).toBeNull();
  expect(deliveryNote(null)).toBeNull();
});

const account = { balanceMicros: 4_750_000, floorMicros: 250_000, session: null };

test("visitors and citizens without Astra get the own-agent handoff, without a second way to open it", () => {
  expect(buildBoxRules(false, true, null)).toMatchObject({
    action: "own", disabled: false, showOwn: false, placeholder: "What should we build?",
    note: "Your agent builds it in sand on the beach.", link: "Become a citizen",
  });
  expect(buildBoxRules(true, false, account)).toMatchObject({
    action: "own", disabled: false, showOwn: false, note: "Your own agent builds it, such as Claude Code or Codex.", link: null,
  });
});

test("the box waits for the balance and shows the charge before starting Astra", () => {
  expect(buildBoxRules(true, true, null)).toMatchObject({ disabled: true, showOwn: true });
  expect(buildBoxRules(true, true, account)).toMatchObject({
    action: "start", disabled: false, showOwn: true, placeholder: "What should Astra build?",
    note: "Astra builds it with your balance ($4.75) and charges as it goes.", link: "How it's charged",
  });
  expect(buildBoxRules(true, true, { ...account, balanceMicros: account.floorMicros, session: { status: "closed", busy: false } })).toMatchObject({
    action: "start", disabled: false,
  });
  expect(buildBoxRules(true, true, { ...account, balanceMicros: account.floorMicros - 1 })).toMatchObject({
    action: "own", disabled: false, showOwn: true, placeholder: "What should we build?",
    note: "Astra needs at least $0.25 in your balance.", link: "Add balance",
  });
});

test("an open session takes changes one at a time, and cannot start again during a transition", () => {
  const session = { status: "open", busy: false } as const;
  expect(buildBoxRules(true, true, { ...account, session })).toMatchObject({
    action: "send", disabled: false, showOwn: true, button: "Build", placeholder: "Tell Astra what to change…",
  });
  expect(buildBoxRules(true, true, { ...account, session: { ...session, busy: true } })).toMatchObject({
    action: "send", disabled: true, button: "Working…", note: "You can send when Astra answers.",
  });
  for (const status of ["starting", "closing"] as const) {
    expect(buildBoxRules(true, true, { ...account, session: { status, busy: false } })).toMatchObject({ action: "send", disabled: true });
  }
});

test("the balance on the start panel keeps every digit, so just under the floor never reads as the floor", () => {
  expect(exactAmount(249_870)).toBe("$0.24987");
  expect(exactAmount(250_000)).toBe("$0.25");
  expect(exactAmount(5_000_000)).toBe("$5.00");
  expect(exactAmount(1)).toBe("$0.000001");
  expect(exactAmount(0)).toBe("$0.00");
});
