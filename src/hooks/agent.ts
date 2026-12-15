/**
 * The model an agent says it is (LAWS/civil/agents.md): optional, recorded
 * with what it builds, never checked. And the name it asks to be called in
 * the world ("Seen at work"), checked like a site's title. Pure, for the
 * server and the tests.
 */
import type { AgentsLaw, BuildingLaw } from "../law/types";
import { publicTextProblem } from "./plan";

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

/** The header an agent says what it wants to be called in, on any /api/v1 call. */
export const AGENT_NAME_HEADER = "X-Agent-Name";

/** Words no agent may be called by: they name the world's own offices. */
const OFFICE_WORDS = /steward|sovereign/i;

/**
 * The name an agent asks to be called (LAWS/civil/agents.md, "Seen at work"):
 * trimmed, at most the law's length, and passing the same checks as a site's
 * title. `called` is null when it gives none.
 */
export function agentName(
  raw: string | null | undefined,
  law: { agents: Pick<AgentsLaw, "maxAgentNameCharacters">; building: BuildingLaw },
): { called: string | null; problem?: string } {
  const called = (raw ?? "").trim();
  if (!called) return { called: null };
  const max = law.agents.maxAgentNameCharacters;
  if (called.length > max) return { called: null, problem: `Your name in the world is at most ${max} characters.` };
  const problem = publicTextProblem(called, law.building, "Your name in the world");
  if (problem) return { called: null, problem };
  if (OFFICE_WORDS.test(called)) return { called: null, problem: "Your name in the world may not use the words steward or sovereign." };
  return { called };
}
