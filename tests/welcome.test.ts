/**
 * The visitor's welcome card (src/app/ui/chrome/welcomeRules.ts):
 * shown once per browser, to visitors only, and words that agree with the law.
 */
import { describe, expect, it } from "vitest";

import { LAW } from "../convex/law";
import {
  BUILD_SANDCASTLE,
  BECOME_CITIZEN,
  WELCOME_BODY,
  WELCOME_LEAD,
  welcomeActions,
  welcomed,
  welcomeLabel,
  welcomeShows,
} from "@/app/ui/chrome/welcomeRules";

const visitor = { ready: true, me: null, stored: null, busy: false };

describe("the welcome card shows once per browser", () => {
  it("shows to a visitor on arrival, once the world is drawn", () => {
    expect(welcomeShows(visitor)).toBe(true);
    expect(welcomeShows({ ...visitor, ready: false })).toBe(false);
  });

  it("never comes back once this browser has put it away", () => {
    expect(welcomed(null)).toBe(false);
    expect(welcomed("1734300000000")).toBe(true);
    expect(welcomed("")).toBe(true);
    expect(welcomeShows({ ...visitor, stored: "1734300000000" })).toBe(false);
  });

  it("is for visitors only, and waits until the server has said who this is", () => {
    expect(welcomeShows({ ...visitor, me: { name: "ana" } })).toBe(false);
    expect(welcomeShows({ ...visitor, me: undefined })).toBe(false);
  });

  it("stands aside while something else is open, without being put away", () => {
    expect(welcomeShows({ ...visitor, busy: true })).toBe(false);
    expect(welcomeShows({ ...visitor, busy: false })).toBe(true);
  });
});

describe("the welcome card's buttons", () => {
  it("puts joining first on a phone, and the sandcastle first on a computer", () => {
    expect(welcomeActions(true).map(welcomeLabel)).toEqual(["Become a citizen", BUILD_SANDCASTLE]);
    expect(welcomeActions(false).map(welcomeLabel)).toEqual([BUILD_SANDCASTLE, BECOME_CITIZEN]);
  });
});

describe("the welcome card's words", () => {
  it("says what a visitor may build and who gets the welcome gift", () => {
    expect(WELCOME_LEAD).toBe("You’re visiting Holo");
    expect(WELCOME_BODY).toContain("sandcastle");
    expect(WELCOME_BODY).toContain(`New citizens get $${LAW.civil.citizenship.welcomeGiftUsd} to build with while the welcome gifts last.`);
    expect(WELCOME_BODY).toContain(`$${LAW.civil.citizenship.welcomeGiftUsd}`);
    expect(LAW.civil.sand.materials).toEqual(["wet-sand", "dry-sand"]);
    for (const words of [WELCOME_LEAD, WELCOME_BODY, BUILD_SANDCASTLE, BECOME_CITIZEN]) {
      expect(words).not.toMatch(/!|worth|by default|soon|will get/i);
    }
  });
});

