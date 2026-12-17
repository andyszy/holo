/**
 * The visitor's welcome card: plain rules, no
 * React, so the tests can reach them.
 *
 * The card's words must stay true to the law. Everyone arrives on the terrace
 * under the monkeypod (LAWS/civil/protected.md), above the beach, so the card
 * says "Down on the beach" and points there. Sand is the only thing a visitor
 * may build (LAWS/civil/sand.md); everything else needs citizenship.
 */
import { LAW } from "../../../../convex/law";

/** Set in this browser once the welcome card has been put away; the card never comes back after. */
export const WELCOME_KEY = "holo.welcomed";

export const WELCOME_LEAD = "You’re visiting Holo";
const law = LAW.civil.citizenship;
export const WELCOME_BODY = `Visitors appear under a random name and avatar while here; others can see your current position and facing, not a trail. No signup is needed. Down on the beach, anyone can build a sandcastle with their own AI agent. Citizens can build anywhere and keep what they build. New citizens get $${law.welcomeGiftUsd} to build with while the welcome gifts last.`;
export const BUILD_SANDCASTLE = "Build a sandcastle";
export const BECOME_CITIZEN = "Become a citizen";

/** Whatever is stored under WELCOME_KEY means the card was put away. Storage that cannot be read counts as not yet. */
export function welcomed(stored: string | null): boolean {
  return stored !== null;
}

/**
 * Whether the welcome card shows now: the world is drawn, the server has said
 * this is a visitor (`me` is null, not still loading), the card was never put
 * away in this browser, and nothing else is open over the world.
 */
export function welcomeShows({ ready, me, stored, busy }: { ready: boolean; me: unknown; stored: string | null; busy: boolean }): boolean {
  return ready && me === null && !welcomed(stored) && !busy;
}

export type WelcomeAction = "build" | "join";

/** A phone puts joining first: most phones have no agent to hand. */
export function welcomeActions(phone: boolean): WelcomeAction[] {
  return phone ? ["join", "build"] : ["build", "join"];
}

export function welcomeLabel(a: WelcomeAction): string {
  return a === "build" ? BUILD_SANDCASTLE : BECOME_CITIZEN;
}
