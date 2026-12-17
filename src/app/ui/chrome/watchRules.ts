/**
 * The card a person sees when they open the link their agent gave them
 * (holo.build/token/<code>, convex/watch.ts): plain rules, no React, so the
 * tests can reach them. It takes the place of the visitor's welcome card on
 * that visit. Only a visitor whose link has ended gets the welcome buttons.
 */
import type { WatchAnswer } from "@/net/watch";
import { LAW } from "../../../../convex/law";
import { type WelcomeAction, welcomeActions } from "./welcomeRules";

export interface WatchCard {
  lead: string;
  body: string;
}

export const KEEP_SAND = "Your agent will send you a link to keep what it built and build anywhere on the island.";

/** "Claude, your agent," or "Your agent". */
function agentOf(called: string | null, start: boolean): string {
  if (called) return `${called}, your agent,`;
  return start ? "Your agent" : "your agent";
}

/** What the card says for an answer. Null while the page is still asking. */
export function watchCard(answer: WatchAnswer | null | "unreachable", citizen = false): WatchCard | null {
  if (answer === null) return null;
  if (answer === "unreachable") return { lead: "Holo could not find your agent just now", body: "It tries again in a moment. Keep this page open." };
  const sand = LAW.civil.sand;
  const join = citizen ? "" : ` Visitors appear under a random name and avatar while here; others see only your current position and facing, not a trail. ${KEEP_SAND}`;
  switch (answer.status) {
    case "site":
      return {
        lead: "This is where your agent is building",
        body: `${agentOf(answer.called, true)} is working on “${answer.site.title}” on the sand in front of you. Stay here to watch it land.${join}`,
      };
    case "built":
      return {
        lead: "Your agent built this",
        body: `${agentOf(answer.called, true)} built “${answer.object.name}” on the beach. Sand washes away after ${sand.lifetimeHours} hours.${join}`,
      };
    case "waiting":
      return {
        lead: "Your agent has not started yet",
        body: `When ${agentOf(answer.called, false)} claims a spot on the beach, Holo takes you there. Keep this page open.${join}`,
      };
    case "ended":
      return {
        lead: "This link has ended",
        body: `A link from an agent lasts as long as its visitor key, ${sand.visitorKeyMinutes} minutes. You’re in Holo as a visitor now.`,
      };
  }
}

/** Only the agent's private join link keeps the sand. A watch link can never do that. */
export function watchActions(answer: WatchAnswer | null | "unreachable", citizen: boolean, phone: boolean): WelcomeAction[] {
  return !citizen && answer !== "unreachable" && answer?.status === "ended" ? welcomeActions(phone) : [];
}

/** Whether the page should ask again: the agent may still claim a site or land its build. */
export function watchGoesOn(answer: WatchAnswer | null | "unreachable"): boolean {
  return answer === "unreachable" || (answer !== null && (answer.status === "waiting" || answer.status === "site"));
}
