/**
 * The docket's words for petitions, bills and acts (LAWS/civil/bills.md), and
 * how a law's text before and after is marked line by line. Plain functions,
 * no React, so the tests reach every case.
 */
import { type Gate, type Ground, type ReviewOutcome } from "../../../../convex/billKinds";
import { LAW } from "../../../../convex/law";
import type { BillState, BillStep, PetitionStatus } from "../../../../convex/model";

/**
 * A petition's status in plain words. An enacted petition is called by its act
 * when the number is known, and a merged one whose act stalled says it is not in force.
 */
export function statusWords(status: PetitionStatus, act: number | null = null, stalled = false): string {
  switch (status) {
    case "filed":
      return "Waiting for the steward";
    case "accepted":
      return "Accepted, waiting for its bill";
    case "declined":
      return "Declined";
    case "withdrawn":
      return "Withdrawn";
    case "drafting":
      return "Bill being drafted";
    case "under_test":
      return "Bill under test";
    case "merged":
      return stalled ? "Merged, not yet in force" : "Merged, taking effect";
    case "enacted":
      return act === null ? "Enacted" : `Act ${act}`;
  }
}

/**
 * What one step in a petition's history says. `again` is true for a status
 * the petition held before: a second "accepted" is a refused or closed bill
 * sending it back to wait for another.
 */
export function stepWords(status: PetitionStatus, again = false, act: number | null = null): string {
  switch (status) {
    case "filed":
      return "Filed";
    case "accepted":
      return again ? "Waiting for another bill" : "Accepted by the steward";
    case "declined":
      return "Declined by the steward";
    case "withdrawn":
      return "Withdrawn by its author";
    case "drafting":
      return "Bill being drafted";
    case "under_test":
      return "Bill sent to review";
    case "merged":
      return "Bill merged";
    case "enacted":
      return act === null ? "Proclaimed an act" : `Proclaimed Act ${act}`;
  }
}

/** Each step of a petition's history with its words, in order. */
export function historyWords<T extends { status: PetitionStatus }>(history: readonly T[], act: number | null = null): (T & { words: string })[] {
  const seen = new Set<PetitionStatus>();
  return history.map((h) => {
    const words = stepWords(h.status, seen.has(h.status), act);
    seen.add(h.status);
    return { ...h, words };
  });
}

/** Where one bill stands, in plain words. */
export function billStateWords(bill: { state: BillState; act: { number: number } | null; stalled: unknown; reviews?: readonly { gate: Gate | null }[] }): string {
  // A bill that touches what only the sovereign may change waits for him (LAWS/civil/bills.md).
  if (bill.state === "refused" && bill.reviews?.[bill.reviews.length - 1]?.gate === "PROTECTED_PATH") return "Waiting for the sovereign";
  switch (bill.state) {
    case "drafting":
      return "Being drafted";
    case "under_test":
      return "Under test";
    case "refused":
      return "Refused";
    case "passed":
      return "Passed, waiting to be merged";
    case "closed":
      return "Closed without being merged";
    case "merged":
      return bill.stalled ? "Merged, not yet in force" : "Merged, taking effect";
    case "enacted":
      return bill.act ? `Act ${bill.act.number}` : "Enacted";
  }
}

/** The line a stalled act shows. `step` is where putting it in place stopped, in the enact job's own few words. */
export function stalledWords(step: string): string {
  return `Merged, not yet in force: putting it in place stopped at ${step}.`;
}

/** A review's outcome as its headline. */
export function outcomeWords(outcome: ReviewOutcome): string {
  switch (outcome) {
    case "passed":
      return "Passed the steward's review";
    case "refused":
      return "Refused by the steward";
    case "stopped":
      return "Stopped before the steward read it";
    case "incomplete":
      return "The review could not be completed";
  }
}

/** The only grounds the steward may refuse a bill on (LAWS/civil/bills.md), each in plain words. */
export function groundWords(ground: Ground): string {
  switch (ground) {
    case "breaks_charter":
      return "It breaks the charter";
    case "not_the_petition":
      return "It is not what the petition asked for";
    case "beyond_the_petition":
      return "It goes beyond what the petition asked for";
    case "text_and_code_disagree":
      return "The law's text and the code disagree";
  }
}

/** A gate that stopped a review before any model call, in plain words. Its own reasons arrive in the review's description. */
export function gateWords(gate: Gate): string {
  switch (gate) {
    case "NOT_ACCEPTED":
      return "The petition was not accepted as a change to the law";
    case "PROTECTED_PATH":
      return "It changes a part of Holo that only the sovereign may change";
    case "TOO_LARGE":
      return `It changes more than ${LAW.civil.bills.maxBillChangedLines.toLocaleString("en-US")} lines`;
    case "WORLD_WAITING":
      return "An earlier act has not taken effect yet";
    case "OVER_BUDGET":
      return "The steward's budget has no room for a review this month";
    case "OUT_OF_OFFICE":
      return "The steward is not in office";
  }
}

/** One step of a bill's trail in plain words. A review's step says what it decided; `act` names a proclamation. */
export function trailWords(step: BillStep, outcome: ReviewOutcome | null = null, act: number | null = null): string {
  switch (step) {
    case "opened":
      return "Opened";
    case "ready":
      return "Sent to review";
    case "drafting":
      return "Turned back into a draft";
    case "reviewed":
      return outcome === "passed"
        ? "Passed review"
        : outcome === "refused"
          ? "Refused at review"
          : outcome === "stopped"
            ? "Stopped before review"
            : outcome === "incomplete"
              ? "Review not completed"
              : "Reviewed";
    case "closed":
      return "Closed without being merged";
    case "merged":
      return "Merged";
    case "enacted":
      return act === null ? "Proclaimed" : `Proclaimed Act ${act}`;
    case "stalled":
      return "Stopped while taking effect";
  }
}

/** The first seven characters of a commit, as GitHub shows it. */
export function shortSha(sha: string): string {
  return sha.slice(0, 7);
}

/** A commit's page on GitHub, from the bill's own pull request address (which the server built, never GitHub's payload). */
export function commitUrl(prUrl: string, sha: string): string | null {
  const m = /^(https:\/\/github\.com\/[A-Za-z0-9-]+\/[A-Za-z0-9._-]+)\/pull\/\d+$/.exec(prUrl);
  return m && /^[0-9a-f]{7,64}$/.test(sha) ? `${m[1]}/commit/${sha}` : null;
}

/** A run of a changed line's words, and whether the bill changed it. */
export interface MarkedPart {
  text: string;
  changed: boolean;
}

/**
 * One line of a law's text, and whether the bill changed it: removed from the
 * text before, or added to the text after. A changed line that pairs with a
 * line on the other side (an edit, not a new line) also says which of its
 * words changed, in `parts`.
 */
export interface MarkedLine {
  text: string;
  changed: boolean;
  parts?: MarkedPart[];
}

/** Past this many pairs, everything is marked changed rather than compared (the patches are capped well below it). */
const MAX_PAIRS = 4_000_000;

/** Which items of `a` and of `b` are kept: the longest run both share in order. */
function kept<T>(a: readonly T[], b: readonly T[]): { a: boolean[]; b: boolean[] } | null {
  if (a.length * b.length > MAX_PAIRS) return null;
  // lcs[i][j]: how many items a[i..] and b[j..] share in order.
  const lcs: Uint32Array[] = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      lcs[i]![j] = a[i] === b[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
    }
  }
  const keptA = new Array<boolean>(a.length).fill(false);
  const keptB = new Array<boolean>(b.length).fill(false);
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      keptA[i++] = true;
      keptB[j++] = true;
    } else if (lcs[i + 1]![j]! >= lcs[i]![j + 1]!) i++;
    else j++;
  }
  return { a: keptA, b: keptB };
}

/** Joins neighbouring words of the same kind, so a line reads as a few runs. */
function runs(words: readonly string[], keptWords: readonly boolean[]): MarkedPart[] {
  const out: MarkedPart[] = [];
  words.forEach((text, k) => {
    const changed = !keptWords[k] && text.trim() !== "";
    const last = out[out.length - 1];
    if (last && (last.changed === changed || text.trim() === "")) last.text += text;
    else out.push({ text, changed });
  });
  return out;
}

/**
 * The words of `a` and `b` that changed, when the two lines are one edited
 * line: at least a third of the shorter line's words stay. Null when they share
 * too little to read as an edit.
 */
function wordParts(a: string, b: string): { a: MarkedPart[]; b: MarkedPart[] } | null {
  const wa = a.split(/(\s+)/).filter((w) => w !== "");
  const wb = b.split(/(\s+)/).filter((w) => w !== "");
  const k = kept(wa, wb);
  if (!k) return null;
  const same = wa.filter((w, i) => k.a[i] && w.trim() !== "").length;
  const shorter = Math.min(wa.filter((w) => w.trim() !== "").length, wb.filter((w) => w.trim() !== "").length);
  if (shorter === 0 || same < shorter / 3) return null;
  return { a: runs(wa, k.a), b: runs(wb, k.b) };
}

/**
 * The text before and after, each line marked when the bill changed it: a
 * line of the text before that is not kept in the text after was removed, and
 * one of the text after that was not in the text before was added. The
 * longest run of lines both share in order is what was kept. Where lines were
 * removed and added in the same place, they pair up in order, and each pair
 * that reads as one edited line marks its changed words.
 */
export function markChanges(before: string, after: string): { before: MarkedLine[]; after: MarkedLine[] } {
  const a = before === "" ? [] : before.split("\n");
  const b = after === "" ? [] : after.split("\n");
  const k = kept(a, b);
  const outA: MarkedLine[] = a.map((text, i) => ({ text, changed: !k || !k.a[i] }));
  const outB: MarkedLine[] = b.map((text, j) => ({ text, changed: !k || !k.b[j] }));
  if (!k) return { before: outA, after: outB };
  // Walk both sides together; between two kept lines, pair the removed lines with the added ones.
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    const gapA: number[] = [];
    const gapB: number[] = [];
    while (i < a.length && !k.a[i]) gapA.push(i++);
    while (j < b.length && !k.b[j]) gapB.push(j++);
    for (let n = 0; n < Math.min(gapA.length, gapB.length); n++) {
      const parts = wordParts(a[gapA[n]!]!, b[gapB[n]!]!);
      if (parts) {
        outA[gapA[n]!]!.parts = parts.a;
        outB[gapB[n]!]!.parts = parts.b;
      }
    }
    i++;
    j++;
  }
  return { before: outA, after: outB };
}

/** The changed files a bill lists at first; the rest wait behind "Show all". */
export const FILES_SHOWN = 8;
