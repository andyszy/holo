import { expect, test } from "vitest";

import { activity, chipAction, LATER_NOTE, meter } from "../src/app/ui/drawer/pages/agentWords";

test("the meter shows even a tiny charge against the held amount", () => {
  expect(meter({ spentMicros: 0, holdMicros: 2_000_000 })).toBe("Used $0.00 of $2.00 held");
  expect(meter({ spentMicros: 520, holdMicros: 2_000_000 })).toBe("Used $0.00052 of $2.00 held");
});

test("only a final reply leaves an open session quiet", () => {
  expect(activity("open")).toBe("Working…");
  expect(activity("open", { role: "agent", final: false })).toBe("Working…");
  expect(activity("open", { role: "work", final: true })).toBe("Working…");
  expect(activity("open", { role: "agent", final: true })).toBeNull();
  expect(activity("open", { role: "person", final: false })).toBe("Working…");
});

test("session changes take precedence over the last line", () => {
  expect(activity("starting")).toBe("Starting…");
  expect(activity("closing", { role: "agent", final: true })).toBe("Ending…");
  expect(activity("closed", { role: "notice", final: false })).toBeNull();
});

test("with the agent off, or before the server answers, the chip shows the note it always has and opens nothing", () => {
  expect(chipAction(null)).toBe("The built-in agent opens later.");
  expect(chipAction({ enabled: false })).toBe(LATER_NOTE);
  expect(chipAction({ enabled: true })).toBe("open");
});
