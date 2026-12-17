/**
 * Shapes of bills and acts (LAWS/civil/bills.md): the steward's review
 * grounds and gates, the caps on what a review may carry, and how a law's
 * patch reads as before and after text. Pure values and functions, no Convex
 * functions, so the event kinds (convex/kinds.ts), the webhook
 * (convex/github.ts) and the docket (convex/bills.ts) share one definition.
 */

/**
 * The only grounds on which the steward may refuse a bill (LAWS/civil/bills.md).
 * Whether a change is wise is advice, never a ground: there is no such entry here.
 */
export const GROUNDS = ["breaks_charter", "not_the_petition", "beyond_the_petition", "text_and_code_disagree"] as const;
export type Ground = (typeof GROUNDS)[number];

/** Mechanical refusals the review program makes before any model call, each a closed code. */
export const GATES = ["NOT_ACCEPTED", "PROTECTED_PATH", "TOO_LARGE", "WORLD_WAITING", "OVER_BUDGET", "OUT_OF_OFFICE"] as const;
export type Gate = (typeof GATES)[number];

/** Caps on what one review may carry, in characters or entries. GitHub's check-run text holds at most 65,535 characters. */
export const REVIEW_CAPS = {
  document: 65_535,
  description: 4000,
  costAndRisk: 4000,
  advice: 4000,
  citations: 12,
  lawPatches: 20,
  patch: 20_000,
  files: 300,
  path: 300,
  /** The most one review may cost, in micro-dollars: the whole of a month's budget is far above any real review. */
  costMicros: 100_000_000,
} as const;

/** A commit id: 40 hex characters (SHA-1), or 64 (SHA-256 repositories). */
export const SHA = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;
/** A citation of a charter clause, as rulings carry them. */
export const CLAUSE = /^[A-Za-z0-9][A-Za-z0-9./_-]{0,120}$/;
/** A law file a bill may name or add: a Markdown file under LAWS/. */
export const LAW_FILE = /^LAWS\/[A-Za-z0-9][A-Za-z0-9._/-]{0,150}\.md$/;
/** A model id, or "" when the review made no model call (a gate refused it first). */
export const MODEL = /^(?:[a-z0-9][a-z0-9.-]{0,63})?$/;
/** A pull request's head branch that is a bill. */
export const BILL_BRANCH = /^bill\/[A-Za-z0-9._/-]{1,120}$/;
/** Where the enact job stopped, in a word or a few: "snapshot", "convex deploy", "vercel". */
export const STEP = /^[A-Za-z0-9][A-Za-z0-9 ._:-]{0,79}$/;
/** Control characters other than the newline (and, in patches, the tab). */
export const CONTROL = /[\u0000-\u0009\u000B-\u001F\u007F-\u009F]/;
export const PATCH_CONTROL = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/;

/** The steward's review of one bill, as `bill.reviewed` carries it (camel case; the document from GitHub is snake case). */
export interface Review {
  verdict: "pass" | "fail";
  gate: Gate | null;
  grounds: Ground[];
  description: string;
  costAndRisk: string;
  advice: string;
  charterClauses: string[];
  lawFiles: string[];
  lawPatches: { file: string; patch: string }[];
  files: string[];
  model: string;
  costMicros: number;
}

/**
 * What a review decided, for the docket:
 * - `passed`: the bill passed (no gate, no ground);
 * - `refused`: the steward refused it on one or more of the grounds;
 * - `stopped`: a gate stopped it before any model call (the gate says why);
 * - `incomplete`: the review could not be completed (an API error, a refusal
 *   to answer, an answer that failed its checks, a read failure). It decides
 *   nothing about the bill; any cost still goes on the books.
 */
export type ReviewOutcome = "passed" | "refused" | "stopped" | "incomplete";

export function reviewOutcome(r: Pick<Review, "verdict" | "gate" | "grounds">): ReviewOutcome {
  if (r.verdict === "pass") return "passed";
  if (r.gate !== null) return "stopped";
  return r.grounds.length > 0 ? "refused" : "incomplete";
}

/**
 * Gates that turn a bill away. The others (an earlier act not yet in force, no
 * room in the budget, the steward out of office) make it wait: the bill stays
 * where it was and is reviewed again later.
 */
export const REFUSING_GATES: readonly Gate[] = ["NOT_ACCEPTED", "PROTECTED_PATH", "TOO_LARGE"];

/**
 * Why a review is not one the docket can show, or null when it is. Checks
 * the fields, the caps, and that the verdict and its grounds agree: a pass has
 * no gate and no ground; a gate fails with no grounds; a failure with neither
 * is a review that could not be completed.
 */
export function reviewProblem(r: Record<string, unknown>): string | null {
  if (r.verdict !== "pass" && r.verdict !== "fail") return 'the verdict is "pass" or "fail"';
  if (r.gate !== null && !(GATES as readonly unknown[]).includes(r.gate)) return `the gate is null or one of ${GATES.join(", ")}`;
  const grounds = r.grounds;
  if (!Array.isArray(grounds) || grounds.length > GROUNDS.length || !grounds.every((g) => (GROUNDS as readonly unknown[]).includes(g)) || new Set(grounds).size !== grounds.length) {
    return `the grounds are a list drawn from ${GROUNDS.join(", ")}, each at most once`;
  }
  if (r.gate !== null) {
    if (r.verdict !== "fail" || grounds.length > 0) return "a review a gate stopped fails, and names no ground";
  } else if (r.verdict === "pass" && grounds.length > 0) {
    return "a review that passes names no ground";
  }
  // A failure with no gate and no ground is a review that could not be completed (reviewOutcome).
  for (const [key, cap, empty] of [
    ["description", REVIEW_CAPS.description, false],
    ["costAndRisk", REVIEW_CAPS.costAndRisk, true],
    ["advice", REVIEW_CAPS.advice, true],
  ] as const) {
    const t = r[key];
    if (typeof t !== "string" || [...t].length > cap || CONTROL.test(t) || (!empty && t.trim().length === 0)) {
      return `the ${key} is plain text of ${empty ? 0 : 1} to ${cap} characters`;
    }
  }
  const list = (v: unknown, max: number, ok: (s: string) => boolean) => Array.isArray(v) && v.length <= max && v.every((s) => typeof s === "string" && ok(s));
  if (!list(r.charterClauses, REVIEW_CAPS.citations, (s) => CLAUSE.test(s))) return `the charter clauses are at most ${REVIEW_CAPS.citations} clause ids`;
  if (!list(r.lawFiles, REVIEW_CAPS.citations, (s) => LAW_FILE.test(s))) return `the law files are at most ${REVIEW_CAPS.citations} files under LAWS/`;
  const patches = r.lawPatches;
  if (
    !Array.isArray(patches) ||
    patches.length > REVIEW_CAPS.lawPatches ||
    !patches.every((p) => {
      if (typeof p !== "object" || p === null || Array.isArray(p)) return false;
      const q = p as Record<string, unknown>;
      return (
        Object.keys(q).sort().join() === "file,patch" &&
        typeof q.file === "string" &&
        LAW_FILE.test(q.file) &&
        typeof q.patch === "string" &&
        q.patch.length <= REVIEW_CAPS.patch &&
        !PATCH_CONTROL.test(q.patch)
      );
    })
  ) {
    return `the law patches are at most ${REVIEW_CAPS.lawPatches} patches of files under LAWS/, each at most ${REVIEW_CAPS.patch} characters`;
  }
  if (!list(r.files, REVIEW_CAPS.files, (s) => s.length > 0 && s.length <= REVIEW_CAPS.path && !s.startsWith("/") && !CONTROL.test(s) && !s.includes("\n"))) {
    return `the files are at most ${REVIEW_CAPS.files} paths in the repository`;
  }
  if (typeof r.model !== "string" || !MODEL.test(r.model)) return "the model is a model id";
  const cost = r.costMicros;
  if (!Number.isSafeInteger(cost) || (cost as number) < 0 || (cost as number) > REVIEW_CAPS.costMicros) return "the cost is a whole number of micro-dollars";
  if (r.model === "" && cost !== 0) return "a review that cost something names its model";
  return null;
}

/**
 * A unified diff of one file, read as the text before and the text after:
 * context lines go in both, removed lines only before, added lines only after.
 * Hunk headers become a line "…" between hunks, so separate parts of the file
 * do not read as one passage. Anything before the first hunk (file headers)
 * and "\ No newline at end of file" are left out. Plain text in, plain text out.
 */
export function patchSides(patch: string): { before: string; after: string } {
  const before: string[] = [];
  const after: string[] = [];
  let hunks = 0;
  const lines = patch.replace(/\r\n/g, "\n").split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  for (const line of lines) {
    if (line.startsWith("@@")) {
      if (hunks++ > 0) {
        before.push("…");
        after.push("…");
      }
      continue;
    }
    if (hunks === 0 || line.startsWith("\\")) continue;
    const mark = line[0];
    const rest = line.slice(1);
    if (mark === "-") before.push(rest);
    else if (mark === "+") after.push(rest);
    else {
      // A context line, or an empty one whose leading space was trimmed.
      before.push(mark === " " ? rest : line);
      after.push(mark === " " ? rest : line);
    }
  }
  return { before: before.join("\n"), after: after.join("\n") };
}
