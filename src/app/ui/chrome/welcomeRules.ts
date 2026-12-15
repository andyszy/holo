/**
 * The visitor's welcome card and the waitlist's last step: plain rules, no
 * React, so the tests can reach them.
 *
 * The card's words must stay true to the law. Everyone arrives on the terrace
 * under the monkeypod (LAWS/civil/protected.md), above the beach, so the card
 * says "Down on the beach" and points there. Sand is the only thing a visitor
 * may build (LAWS/civil/sand.md); everything else needs citizenship, which is
 * by invite (LAWS/civil/citizenship.md).
 */

/** Set in this browser once the welcome card has been put away; the card never comes back after. */
export const WELCOME_KEY = "holo.welcomed";

export const WELCOME_LEAD = "You’re visiting Holo";
export const WELCOME_BODY =
  "Down on the beach, anyone can build a sandcastle with their own AI agent. The rest of the island is built by citizens, and citizenship is by invite.";
export const BUILD_SANDCASTLE = "Build a sandcastle";
export const JOIN_WAITLIST = "Join the waitlist";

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

export type WelcomeAction = "build" | "waitlist";

/** The card's two buttons in order. A phone puts the waitlist first: most phones have no agent to hand. */
export function welcomeActions(phone: boolean): WelcomeAction[] {
  return phone ? ["waitlist", "build"] : ["build", "waitlist"];
}

export function welcomeLabel(a: WelcomeAction): string {
  return a === "build" ? BUILD_SANDCASTLE : JOIN_WAITLIST;
}

/**
 * After a visitor joins the waitlist: offer "Build a sandcastle" beside the
 * confirmation, unless they have copied the line for their agent in this visit
 * already, or the dialog is showing that line now.
 */
export function offerSandcastle({ joined, copied, building }: { joined: boolean; copied: boolean; building: boolean }): boolean {
  return joined && !copied && !building;
}
