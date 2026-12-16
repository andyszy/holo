/**
 * The output contract. The model is asked for JSON matching these schemas
 * (structured outputs), and the server then checks the JSON itself, strictly:
 * structured outputs make a valid shape likely, and this check is the
 * defence. Anything that does not pass is rejected whole.
 */
import type { Answer, ChangeKind, Decision, Ruling } from "./types";

export const DECISIONS: readonly Decision[] = ["declined", "accepted"];
export const CHANGE_KINDS: readonly ChangeKind[] = ["world", "natural_law", "civil_law"];

/** Length caps, in characters. The preamble tells the model the same numbers. */
export const CAPS = {
  summary: 200,
  reasons: 2400,
  costAndRisk: 4000,
  reply: 3000,
  citations: 12,
} as const;

/** Law files as a ruling cites them: "LAWS/" plus the path under LAWS/. */
export function citableLawFiles(laws: Record<string, string>): string[] {
  return Object.keys(laws)
    .sort()
    .map((f) => `LAWS/${f}`);
}

// The provider doesn't enforce arbitrary length limits. Describe them here and enforce them below.
const rulingText = (cap: number) => ({ type: "string", description: `Nonblank text, at most ${cap} characters. Stay comfortably below this limit.` });
const stringArrayOf = (values: string[]) => ({ type: "array", description: `At most ${CAPS.citations} citations.`, items: { type: "string", enum: values } });

/** JSON schema of a ruling, for output_config.format. Built only from the charter and the law, so it is stable between calls. */
export function rulingSchema(clauseIds: string[], lawFiles: string[]) {
  return {
    type: "object",
    additionalProperties: false,
    required: ["decision", "change_kind", "summary", "reasons", "cost_and_risk", "charter_clauses", "law_files"],
    properties: {
      decision: { type: "string", enum: [...DECISIONS] },
      change_kind: { anyOf: [{ type: "string", enum: [...CHANGE_KINDS] }, { type: "null" }] },
      summary: rulingText(CAPS.summary),
      reasons: rulingText(CAPS.reasons),
      cost_and_risk: rulingText(CAPS.costAndRisk),
      charter_clauses: stringArrayOf(clauseIds),
      law_files: stringArrayOf(lawFiles),
    },
  };
}

/** JSON schema of an answer. */
export function answerSchema(clauseIds: string[], lawFiles: string[]) {
  return {
    type: "object",
    additionalProperties: false,
    required: ["reply", "draft_petition", "charter_clauses", "law_files"],
    properties: {
      reply: { type: "string" },
      draft_petition: { anyOf: [{ type: "string" }, { type: "null" }] },
      charter_clauses: stringArrayOf(clauseIds),
      law_files: stringArrayOf(lawFiles),
    },
  };
}

/** Ruling problems become retry instructions: use only server-owned words, never rejected values or keys. */
export type Checked<T> = { ok: true; value: T } | { ok: false; problem: string };

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;
}

function exactKeys(o: Record<string, unknown>, keys: readonly string[]): string | null {
  const extra = Object.keys(o).filter((k) => !keys.includes(k));
  if (extra.length) return "unexpected field; use only the fields in the schema";
  const missing = keys.filter((k) => !Object.prototype.hasOwnProperty.call(o, k));
  if (missing.length) return `missing field ${JSON.stringify(missing[0])}`;
  return null;
}

// Control characters other than tab and newline, line separators and direction overrides have no place in text shown to citizens.
const CONTROL = new RegExp("[\\u0000-\\u0008\\u000b-\\u001f\\u007f\\u2028\\u2029\\u202a-\\u202e\\u2066-\\u2069]");

/** A text field: a string, not blank, at most `cap` characters, with no control or direction-override characters. */
export function checkText(v: unknown, name: string, cap: number): string | null {
  if (typeof v !== "string") return `${name} is not text`;
  if (v.trim().length === 0) return `${name} is empty`;
  if ([...v].length > cap) return `${name} is longer than ${cap} characters`;
  if (CONTROL.test(v)) return `${name} holds a control character`;
  return null;
}

function checkCitations(v: unknown, name: string, allowed: readonly string[]): Checked<string[]> {
  if (!Array.isArray(v)) return { ok: false, problem: `${name} is not a list` };
  if (v.length > CAPS.citations) return { ok: false, problem: `${name} cites more than ${CAPS.citations}` };
  const out: string[] = [];
  for (const item of v) {
    if (typeof item !== "string" || !allowed.includes(item)) return { ok: false, problem: `${name} contains a citation that does not exist; use only listed values` };
    if (!out.includes(item)) out.push(item);
  }
  return { ok: true, value: out };
}

/** Check a ruling the model returned, already parsed from JSON. */
export function checkRuling(raw: unknown, clauseIds: readonly string[], lawFiles: readonly string[]): Checked<Ruling> {
  if (!isPlainObject(raw)) return { ok: false, problem: "the ruling is not a JSON object" };
  const keys = exactKeys(raw, ["decision", "change_kind", "summary", "reasons", "cost_and_risk", "charter_clauses", "law_files"]);
  if (keys) return { ok: false, problem: keys };
  if (typeof raw.decision !== "string" || !(DECISIONS as readonly string[]).includes(raw.decision)) {
    return { ok: false, problem: 'decision must be "declined" or "accepted"' };
  }
  const decision = raw.decision as Decision;
  let changeKind: ChangeKind | null;
  if (decision === "accepted") {
    if (typeof raw.change_kind !== "string" || !(CHANGE_KINDS as readonly string[]).includes(raw.change_kind)) {
      return { ok: false, problem: "an accepted petition must name its kind of change: world, natural_law or civil_law" };
    }
    changeKind = raw.change_kind as ChangeKind;
  } else {
    if (raw.change_kind !== null) return { ok: false, problem: "a declined petition has no kind of change" };
    changeKind = null;
  }
  for (const [field, cap] of [
    ["summary", CAPS.summary],
    ["reasons", CAPS.reasons],
    ["cost_and_risk", CAPS.costAndRisk],
  ] as const) {
    const p = checkText(raw[field], field, cap);
    if (p) return { ok: false, problem: p };
  }
  const clauses = checkCitations(raw.charter_clauses, "charter_clauses", clauseIds);
  if (!clauses.ok) return clauses;
  const files = checkCitations(raw.law_files, "law_files", lawFiles);
  if (!files.ok) return files;
  return {
    ok: true,
    value: {
      decision,
      changeKind,
      summary: (raw.summary as string).trim(),
      reasons: (raw.reasons as string).trim(),
      costAndRisk: (raw.cost_and_risk as string).trim(),
      charterClauses: clauses.value,
      lawFiles: files.value,
    },
  };
}

/** Check an answer the model returned, already parsed from JSON. */
export function checkAnswer(raw: unknown, clauseIds: readonly string[], lawFiles: readonly string[], maxPetitionCharacters: number): Checked<Answer> {
  if (!isPlainObject(raw)) return { ok: false, problem: "the answer is not a JSON object" };
  const keys = exactKeys(raw, ["reply", "draft_petition", "charter_clauses", "law_files"]);
  if (keys) return { ok: false, problem: keys };
  const r = checkText(raw.reply, "reply", CAPS.reply);
  if (r) return { ok: false, problem: r };
  let draftPetition: string | null = null;
  if (raw.draft_petition !== null) {
    const d = checkText(raw.draft_petition, "draft_petition", maxPetitionCharacters);
    if (d) return { ok: false, problem: d };
    draftPetition = (raw.draft_petition as string).trim();
  }
  const clauses = checkCitations(raw.charter_clauses, "charter_clauses", clauseIds);
  if (!clauses.ok) return clauses;
  const files = checkCitations(raw.law_files, "law_files", lawFiles);
  if (!files.ok) return files;
  return { ok: true, value: { reply: (raw.reply as string).trim(), draftPetition, charterClauses: clauses.value, lawFiles: files.value } };
}
