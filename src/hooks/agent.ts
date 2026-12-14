/**
 * The model an agent says it is (LAWS/civil/agents.md): optional, recorded
 * with what it builds, never checked. Pure, for the server and the tests.
 */
import type { AgentsLaw } from "../law/types";

/** The placeholder the example plans carry; a plan that still holds it names no model. */
export const MODEL_PLACEHOLDER = "<your model's name>";

/** "GPT-6.3 Astra" -> "gpt-6-3-astra": lower case, each run of other characters one hyphen, no hyphens at the ends. */
export function normaliseModel(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export interface PlanAgent {
  model: string;
  harness?: string;
}

/**
 * The plan's `agent`, read leniently: the normalised model name, or null when
 * the plan names none (no `agent`, an empty name, or the example's placeholder).
 * `problem` is set when `agent` is there but malformed.
 */
export function planAgent(plan: unknown, law: Pick<AgentsLaw, "maxModelNameCharacters">): { model: string | null; harness: string | null; problem?: string } {
  const a = plan !== null && typeof plan === "object" ? (plan as { agent?: unknown }).agent : undefined;
  if (a === undefined || a === null) return { model: null, harness: null };
  if (typeof a !== "object" || Array.isArray(a)) return { model: null, harness: null, problem: 'agent is {"model": "<the model building this>", "harness": "<optional: the program running it>"}.' };
  const { model, harness } = a as { model?: unknown; harness?: unknown };
  if (model !== undefined && typeof model !== "string") return { model: null, harness: null, problem: "agent.model is the model's name as text." };
  if (harness !== undefined && typeof harness !== "string") return { model: null, harness: null, problem: "agent.harness is the program's name as text." };
  if (typeof model === "string" && model.length > law.maxModelNameCharacters) {
    return { model: null, harness: null, problem: `agent.model is at most ${law.maxModelNameCharacters} characters.` };
  }
  const h = typeof harness === "string" ? normaliseModel(harness).slice(0, law.maxModelNameCharacters) || null : null;
  if (typeof model !== "string" || model.trim() === MODEL_PLACEHOLDER || model.includes("<")) return { model: null, harness: h };
  const n = normaliseModel(model);
  return { model: n || null, harness: h };
}
