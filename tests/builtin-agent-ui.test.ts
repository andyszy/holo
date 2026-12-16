import { expect, test } from "vitest";

import { activity, chipAction, deliveryNote, exactAmount, LATER_NOTE, meter } from "../src/app/ui/drawer/pages/agentWords";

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

test("with the agent off, or before the server answers, the chip shows the note it always has and opens nothing", () => {
  expect(chipAction(false)).toBe("The built-in agent opens later.");
  expect(chipAction(false)).toBe(LATER_NOTE);
  expect(chipAction(true)).toBe("open");
});

test("the balance on the start panel keeps every digit, so just under the floor never reads as the floor", () => {
  expect(exactAmount(249_870)).toBe("$0.24987");
  expect(exactAmount(250_000)).toBe("$0.25");
  expect(exactAmount(5_000_000)).toBe("$5.00");
  expect(exactAmount(1)).toBe("$0.000001");
  expect(exactAmount(0)).toBe("$0.00");
});
