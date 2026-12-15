/**
 * The status language in words and marks (src/app/ui/StatusMark.tsx), for
 * people, their agents and the steward, from public facts only: who is
 * present (presence), which agents are at work (beings.atWork) and the
 * steward's sky (beings.sky). The signed-in citizen's own keys
 * (beings.mine) add their quiet and waiting agents, for them alone.
 * Plain data, so the world's captions, the cards and the panel say the same
 * thing, and tests can read it without a page.
 */
import type { StatusKind } from "./StatusMark";
import { LAW } from "../../../convex/law";

/** An agent shows while it acted this recently, as its twinkle does (LAWS/civil/agents.md#seen_at_work_seconds). */
export const SEEN_MS = LAW.civil.agents.seenAtWorkSeconds * 1000;
/** A citizen counts as present while their page spoke this recently (LAWS/natural/presence.md). */
export const PRESENT_MS = LAW.natural.presence.presenceTimeoutSeconds * 1000;

export type AgentAct = "person" | "site" | "check" | "commit";

/** The parts of an `atWork` row these words read. */
export interface AtWorkRow {
  id: string;
  name: string | null;
  called: string | null;
  act: AgentAct;
  site: { x: number; z: number; radius: number } | null;
  place: { x: number; y: number; z: number } | null;
  at: number;
}

/** The parts of a presence row these words read. */
export interface PresentRow {
  citizen: string;
  name: string;
  at: number;
}

/** Claiming a site or checking a plan is work; being with its person or having just built is being here. */
export function agentMark(act: AgentAct): StatusKind {
  return act === "site" || act === "check" ? "working" : "here";
}

/** What an agent is doing, in a few words: "checking a plan", "with mika". */
export function agentDoing(act: AgentAct, person: string | null): string {
  switch (act) {
    case "person":
      return person ? `with ${person}` : "with its person";
    case "site":
      return "claiming a site";
    case "check":
      return "checking a plan";
    case "commit":
      return "just landed a build";
  }
}

/** The agent's own name: what it asked to be called, or "agent". */
export function agentCalled(called: string | null): string {
  return called || "agent";
}

/** "mika's Claude"; a visitor's agent is "A visitor's Claude". */
export function agentTitle(person: string | null, called: string | null): string {
  return `${person ? `${person}'s` : "A visitor's"} ${agentCalled(called)}`;
}

/** How long ago, short: "just now", "12 s ago", "3 min ago". */
export function ago(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 2) return "just now";
  if (s < 60) return `${s} s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  return `${Math.round(m / 60)} h ago`;
}

/** "about 14 min left", "a minute left", or "due now". */
export function timeLeft(ms: number): string {
  const m = Math.round(ms / 60_000);
  if (ms <= 30_000) return "due now";
  if (m <= 1) return "about a minute left";
  return `about ${m} min left`;
}

/** Whether an agent's row still shows, to anyone: it acted within the twinkle's time. */
export function seen(row: Pick<AtWorkRow, "at">, nowMs: number): boolean {
  return nowMs - row.at < SEEN_MS;
}

/** The names of the citizens present now, by the law's timeout. Visitors have no rows. */
export function presentNames(rows: readonly PresentRow[], nowMs: number): Set<string> {
  const out = new Set<string>();
  for (const r of rows) if (r.name && nowMs - r.at < PRESENT_MS) out.add(r.name);
  return out;
}

/** One agent as a person's row lists it. */
export interface AgentLine {
  /** The `atWork` row's id, or the key's name for one of your own quiet keys. */
  id: string;
  /** "Claude", or the key's name for a quiet key of your own. */
  name: string;
  kind: StatusKind;
  /** "checking a plan · 12 s ago", "plan held · balance short", "quiet". */
  words: string;
  /** The row behind it, when it is at work. */
  row: AtWorkRow | null;
}

/** The parts of a signed-in citizen's own key (beings.mine) these words read. */
export interface OwnKey {
  name: string;
  atWork: string | null;
  waiting: boolean;
}

/**
 * The agents to list under a person: each of their agents now at work, with
 * its mark and words. For the signed-in citizen's own row (`own`), their quiet
 * keys follow as `away`, and an agent whose plan is held for a short balance
 * is `waiting`: both are private, so no one else ever gets them.
 */
export function agentsOf(person: string, rows: readonly AtWorkRow[], nowMs: number, own: readonly OwnKey[] | null = null): AgentLine[] {
  const out: AgentLine[] = [];
  const shown = new Set<string>();
  for (const r of rows) {
    if (r.name !== person || !seen(r, nowMs)) continue;
    shown.add(r.id);
    const held = own?.find((k) => k.atWork === r.id)?.waiting ?? false;
    out.push({
      id: r.id,
      name: agentCalled(r.called),
      kind: held ? "waiting" : agentMark(r.act),
      words: held ? "plan held · balance short" : `${agentDoing(r.act, person)}${r.act === "person" ? "" : ` · ${ago(nowMs - r.at)}`}`,
      row: r,
    });
  }
  for (const k of own ?? []) {
    if (k.atWork && shown.has(k.atWork)) continue;
    out.push({ id: `key:${k.name}`, name: k.name, kind: k.waiting ? "waiting" : "away", words: k.waiting ? "plan held · balance short" : "quiet", row: null });
  }
  return out;
}

/** The parts of the steward's sky (beings.sky) these words read. */
export interface SkyFacts {
  inOffice: boolean;
  budgetSpent: boolean;
  ruling: boolean;
  desk: { petition: number; title: string } | null;
  reviewing: { petition: number; title: string; pr: number } | null;
}

export interface StewardStatus {
  kind: StatusKind;
  /** For the mark's name and a card's line: "In office", "Ruling on a petition". */
  words: string;
  /** The moon caption's second line: "in office", "ruling on a petition". */
  line: string;
  /** The petition on the desk, or whose bill is under review; null otherwise. */
  petition: number | null;
  title: string;
  /** What the desk holds: a petition to rule on or a bill to review. */
  desk: "petition" | "bill" | null;
}

/** The steward's five states, from public facts alone. Its private conversations never enter here. */
export function stewardStatus(sky: SkyFacts | null): StewardStatus {
  const none = { petition: null, title: "", desk: null } as const;
  if (!sky) return { kind: "away", words: "Out of office", line: "out of office", ...none };
  if (sky.budgetSpent) return { kind: "out", words: "Out until next month", line: "out until next month", ...none };
  if (!sky.inOffice) return { kind: "away", words: "Out of office", line: "out of office", ...none };
  if (sky.ruling && sky.desk) return { kind: "working", words: "Ruling on a petition", line: "ruling on a petition", petition: sky.desk.petition, title: sky.desk.title, desk: "petition" };
  if (sky.reviewing) return { kind: "working", words: "Reviewing a bill", line: "reviewing a bill", petition: sky.reviewing.petition, title: sky.reviewing.title, desk: "bill" };
  return { kind: "here", words: "In office", line: "in office", ...none };
}
