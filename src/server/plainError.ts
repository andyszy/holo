/**
 * Error text that may go back to a caller. A caught error's own text can carry
 * server file paths, stack frames or the engine's internals; none of that is
 * the agent's business. Text that looks like any of it becomes one plain
 * sentence instead.
 */
const INTERNAL = /(\/(Users|home|var|tmp|private|opt|usr|srv|app|node_modules)\/|[A-Za-z]:\\|file:\/\/|\n\s+at\s|\bat\s+\S+\s+\(|node:internal|\.(m?js|ts|cjs):\d+)/;

export function plainError(text: unknown, fallback = "The recipe engine failed on this recipe; simplify it or try again."): string {
  const s = typeof text === "string" ? text : text instanceof Error ? text.message : String(text);
  if (!s || INTERNAL.test(s)) return fallback;
  return s.length > 2000 ? `${s.slice(0, 1999)}…` : s;
}
