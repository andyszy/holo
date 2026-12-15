/**
 * What pointing at an agent's twinkle or the steward's moon shows
 * (LAWS/civil/agents.md, "Seen at work"; LAWS/civil/steward.md, "In the
 * sky"): a caption, text only, stacked over the thing it belongs to: the
 * name, for the steward a second line with its state in words, and the
 * status mark (src/app/ui/StatusMark.tsx) closest to the thing. "mika's
 * Claude"; with no name, "mika's agent"; for a visitor's key, "A visitor's
 * Claude" or "A visitor's agent". What an agent is doing is not drawn; it
 * stays in `words`, for assistive technology and scripts. The words come
 * from src/app/ui/status.ts, so the world and the panel say the same thing.
 */
import type { StatusKind } from "../../app/ui/StatusMark";
import { agentDoing, agentMark as markOf, agentTitle, type AgentAct } from "../../app/ui/status";

export type { AgentAct };

/** "mika's Claude". */
export function agentCaption(name: string | null, called: string | null): string {
  return agentTitle(name, called);
}

/** Claiming a site or checking a plan is work; asking after its person or having just built is being here. */
export function agentMark(act: AgentAct): StatusKind {
  return markOf(act);
}

/** What the agent is doing, in words, for an act and its person: "checking a plan", "with mika". */
export function agentActWords(act: AgentAct, name: string | null): string {
  return agentDoing(act, name);
}

/** The caption and what it is doing, in words: "mika's Claude · checking a plan". */
export function agentWords(name: string | null, called: string | null, doing?: string): string {
  const who = agentCaption(name, called);
  return doing ? `${who} · ${doing}` : who;
}

/** The moon's state for its caption's second line and its mark, from the look the moon is drawn with. */
export function moonState(look: { inOffice: number; working: number }, budgetSpent: boolean, reviewing = false): { line: string; mark: StatusKind } {
  if (budgetSpent) return { line: "out until next month", mark: "out" };
  if (look.inOffice < 0.5) return { line: "out of office", mark: "away" };
  if (look.working > 0.5) return { line: reviewing ? "reviewing a bill" : "ruling on a petition", mark: "working" };
  return { line: "in office", mark: "here" };
}

/** What pointing at the steward's moon says, in one line of words (for assistive technology). */
export function moonCaption(look: { inOffice: number; working: number }, budgetSpent: boolean, reviewing = false): string {
  return `the steward · ${moonState(look, budgetSpent, reviewing).line}`;
}
