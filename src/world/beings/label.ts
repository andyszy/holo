/**
 * What pointing at an agent's twinkle says (LAWS/civil/agents.md, "Seen at
 * work"): whose agent it is, called by the name it asked for, and what it is
 * doing. "mika's Claude · checking a plan"; with no name, "mika's agent"; for
 * a visitor's key, "A visitor's Claude" or "A visitor's agent".
 */
export function agentLabel(name: string | null, called: string | null, doing?: string): string {
  const who = `${name ? `${name}'s` : "A visitor's"} ${called || "agent"}`;
  return doing ? `${who} · ${doing}` : who;
}
