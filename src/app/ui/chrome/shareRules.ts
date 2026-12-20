/**
 * The card a person sees when they open a share link (holo.build/b/<ref>,
 * convex/share.ts): plain rules, no React, so the tests can reach them. It
 * takes the place of the visitor's welcome card on that visit, and offers a
 * visitor the welcome card's buttons: a sandcastle and citizenship, citizenship
 * first on a phone, where most people have no agent at hand. A citizen sees none.
 */
import { type ShareAnswer, shareCredit, shareHeadline } from "@/hooks/share";
import { poseAt } from "@/hooks/motion";
import { LAW } from "../../../../convex/law";
import { WELCOME_BODY, type WelcomeAction, welcomeActions } from "./welcomeRules";

export interface ShareCard {
  lead: string;
  body: string;
}

/** The sentence after what the card is about: what a visitor can do from here. */
function nextStep(citizen: boolean): string {
  return citizen ? "" : " Anyone can build a sandcastle on the beach with their own AI agent, and citizens can build anywhere.";
}

export function shareCard(answer: ShareAnswer | "unreachable", citizen: boolean): ShareCard {
  const step = nextStep(citizen);
  if (answer === "unreachable") return { lead: "Holo could not find this just now", body: `You’re in Holo, on the island.${step}` };
  switch (answer.status) {
    case "standing":
      return {
        lead: shareHeadline(answer),
        body: `${shareCredit(answer)}${answer.sand ? ` Sand washes away ${LAW.civil.sand.lifetimeHours} hours after it is made.` : ""}${step}`,
      };
    case "gone":
      return { lead: "This is no longer in Holo", body: `You’re standing where it was.${step}` };
    case "washed":
      return { lead: "The sea took this one", body: `It was built in sand, and sand washes away ${LAW.civil.sand.lifetimeHours} hours after it is made.${step}` };
    case "none":
      return { lead: "There’s nothing at this link", body: WELCOME_BODY };
  }
}

/** The welcome card's buttons for a visitor; none for a citizen. */
export function shareActions(phone: boolean, citizen: boolean): WelcomeAction[] {
  return citizen ? [] : welcomeActions(phone);
}

/** Where the page stands its visitor: the thing's placement, or null to arrive as everyone does. */
export function sharePlace(answer: ShareAnswer | "unreachable" | undefined, seconds: number) {
  if (!answer || answer === "unreachable") return null;
  if (answer.status !== "standing" && answer.status !== "gone") return null;
  const place = answer.place;
  if (!place.motion || place.motion.blocked) return place;
  const { x, z, yaw } = poseAt(place.motion, seconds);
  return { ...place, position: { ...place.position, x, z }, rotation: [0, yaw + (place.rotation[1] ?? 0), 0] };
}
