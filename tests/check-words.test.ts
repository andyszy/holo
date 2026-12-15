import { expect, test } from "vitest";

import { needsBalanceMessage, usdPair } from "../convex/checkWords";

test("what a check needs and what the balance holds are written to the same places", () => {
  // The walk on the dev world read "$0.02" beside "$0.0100".
  expect(usdPair(15_600, 9_999)).toEqual(["$0.0156", "$0.0099"]);
  expect(usdPair(15_600, 0)).toEqual(["$0.0156", "$0.00"]);
  expect(usdPair(20_000, 10_000)).toEqual(["$0.02", "$0.01"]);
  expect(usdPair(5_000_000, 0)).toEqual(["$5.00", "$0.00"]);
  // A balance a hair short never reads as equal to what is needed.
  const [needed, holds] = usdPair(15_600, 15_599);
  expect(holds).not.toBe(needed);
  expect(needsBalanceMessage(9_999, 15_600)).toContain("needs $0.0156 in your building balance, and the balance holds $0.0099.");
});
