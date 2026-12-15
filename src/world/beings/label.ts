/**
 * What pointing at an agent's twinkle shows (LAWS/civil/agents.md, "Seen at
 * work"): a caption of whose agent it is, called by the name it asked for,
 * and a status mark (src/app/ui/StatusMark.tsx). "mika's Claude"; with no
 * name, "mika's agent"; for a visitor's key, "A visitor's Claude" or "A
 * visitor's agent". What it is doing is not drawn; it stays in `words`, for
 * assistive technology and scripts.
 */
import type { StatusKind } from "../../app/ui/StatusMark";

export type AgentAct = "person" | "site" | "check" | "commit";

/** "mika's Claude". */
export function agentCaption(name: string | null, called: string | null): string {
  return `${name ? `${name}'s` : "A visitor's"} ${called || "agent"}`;
}

/** Claiming a site or checking a plan is work; asking after its person or having just built is being here. */
export function agentMark(act: AgentAct): StatusKind {
  return act === "site" || act === "check" ? "working" : "here";
}

/** The caption and what it is doing, in words: "mika's Claude · checking a plan". */
export function agentWords(name: string | null, called: string | null, doing?: string): string {
  const who = agentCaption(name, called);
  return doing ? `${who} · ${doing}` : who;
}

/** What pointing at the steward's moon says (LAWS/civil/steward.md, "In the sky"). */
export function moonCaption(look: { inOffice: number; working: number }, budgetSpent: boolean): string {
  if (budgetSpent) return "the steward · out until next month";
  if (look.inOffice < 0.5) return "the steward · out of office";
  return look.working > 0.5 ? "the steward · ruling on a petition" : "the steward · in office";
}
