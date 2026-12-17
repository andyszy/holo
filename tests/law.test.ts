/** The text of LAWS/ governs: the server's generated law must match it exactly. */
import { readFileSync } from "node:fs";

import { expect, test } from "vitest";

import { readLawTexts } from "../src/law/files";
import { GENERATED_PATH, renderLawModule } from "../src/law/generate";
import { lawFrom, parseLawFiles } from "../src/law/parse";
import { loadNaturalLaw } from "../src/law/load";
import { LAW } from "../convex/law";

test("convex/law.ts is up to date with LAWS/", () => {
  expect(readFileSync(GENERATED_PATH, "utf8")).toBe(renderLawModule(readLawTexts()));
});

test("the client and the server read the same numbers", () => {
  const natural = loadNaturalLaw();
  expect({ ...natural, presence: LAW.natural.presence, building: LAW.natural.building }).toEqual(LAW.natural);
  expect(lawFrom(parseLawFiles(readLawTexts()))).toEqual(LAW);
});

test("bad law fails loudly", () => {
  const texts = readLawTexts();
  texts["civil/money.md"] = "---\ndues_usd_per_month: 1\ntoken_surcharge: 0.3\nreserve_share: 1.5\n---\n";
  expect(() => lawFrom(parseLawFiles(texts))).toThrow(/reserve_share/);
});

test.each(["welcome_gift_usd", "welcome_gifts", "join_texts_per_hour"])("the law of citizenship requires %s", (key) => {
  const files = parseLawFiles(readLawTexts());
  delete files["civil/citizenship.md"]![key];
  expect(() => lawFrom(files)).toThrow(key);
});

test("personal flight is enabled, and the world ends 400 m out", () => {
  expect(LAW.natural.movement.flying).toBe(true);
  expect(LAW.natural.movement.worldRadiusMeters).toBe(400);
  expect(LAW.natural.movement.runSpeedMetersPerSecond).toBeGreaterThanOrEqual(LAW.natural.movement.walkSpeedMetersPerSecond);
});
