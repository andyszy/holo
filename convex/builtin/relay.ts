/** Only these lines, never the raw session items, belong in the citizen's chat. */
export type LineRole = "person" | "agent" | "work";

export interface ChatLine {
  itemId: string;
  role: LineRole;
  text: string;
  final: boolean;
}

/** The literal shell variable is useful to read. Its value and the proxy's placeholder are not. */
export function redact(text: string): string {
  return text
    .replace(/Authorization:[ \t]*Bearer[ \t]+([^\s"'`]+)/gi, (header, token: string) =>
      token === "$HOLO_KEY" ? header : "Authorization: Bearer [key]",
    )
    .replace(/(holo_[av]k_)[A-Za-z0-9_-]+/g, "$1••••")
    .replace(/__OPENAI[A-Za-z0-9_-]*/g, "[key]")
    .replace(/sk-[A-Za-z0-9_-]{16,}/g, "sk-••••");
}

function messageText(content: unknown): string {
  if (!Array.isArray(content)) return "";
  return content
    .filter((part) => (part?.type === "input_text" || part?.type === "output_text") && typeof part.text === "string")
    .map((part) => part.text)
    .join("");
}

/**
 * Leave unfinished work for a later read. Redact, and mask the session's own
 * ids, before either cut, so a key can't lose its identifying prefix and no
 * fragment of an id is left that masking would no longer find.
 */
export function lineOf(item: unknown, ids: string[] = []): ChatLine | null {
  const clean = (text: string) => ids.reduce((masked, id) => masked.replaceAll(id, "••••"), redact(text));
  if (typeof item !== "object" || item === null) return null;
  const raw = item as Record<string, unknown>;
  if (typeof raw.id !== "string" || !raw.id) return null;
  const finished = raw.status === "completed" || raw.status === "failed";

  if (raw.type === "message" && (raw.role === "user" || raw.role === "assistant")) {
    if (raw.status !== undefined && !finished) return null;
    const text = clean(messageText(raw.content)).slice(0, 8000);
    if (!text) return null;
    const agent = raw.role === "assistant";
    return { itemId: raw.id, role: agent ? "agent" : "person", text, final: agent && raw.phase === "final_answer" };
  }
  if (raw.type !== "command_execution" || !finished || typeof raw.command !== "string") return null;
  const command = raw.command.replace(/^\/bin\/bash -lc '(.*)'$/s, "$1");
  // A command's answer stays with the agent and is never kept: it may hold where the citizen stands, however
  // the agent read it (LAWS/civil/agents.md). The command shows, and how a failed one ended.
  const lines = [clean(command)];
  if (typeof raw.exit_code === "number" && raw.exit_code !== 0) lines.push(`exit ${raw.exit_code}`);
  return { itemId: raw.id, role: "work", text: lines.join("\n").slice(0, 8000), final: false };
}
