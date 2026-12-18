/**
 * Charter: bills and acts (LAWS/civil/bills.md; charter, article 1.3 and the
 * steward's office). The record of a bill comes only from GitHub's signed
 * webhook and the sovereign's enact job:
 *
 * - no public function can append `bill.*` or `act.*`, and only the webhook
 *   reaches the functions that record bills;
 * - an act is proclaimed once per commit, however often the job runs;
 * - what the review program may ask (`acts.reviewGate`) answers three things
 *   and no more: never the month's spending, which would show when someone
 *   talked with the steward in private;
 * - the steward may refuse a bill only on the grounds the law lists, and
 *   whether a change is wise is not among them.
 */
import { readFileSync } from "node:fs";

import { afterEach, beforeEach, describe, expect, test } from "vitest";

import { api, internal } from "../../convex/_generated/api";
import { GROUNDS, reviewProblem } from "../../convex/billKinds";
import { PULL_REQUEST_KINDS } from "../../convex/bills";
import { KINDS } from "../../convex/kinds";
import { LAW } from "../../convex/law";
import { SYSTEM_ACTORS } from "../../convex/model";
import { MERGE, ofKind, ruled, withCitizen } from "../bills-fixture";
import { serverSources } from "./source";

const BILL_KINDS = ["bill.opened", "bill.ready", "bill.drafting", "bill.reviewed", "bill.closed", "bill.merged"];
const ACT_KINDS = ["act.enacted", "act.stalled"];

type Registered = { isPublic?: boolean; isInternal?: boolean; isQuery?: boolean; isMutation?: boolean; isAction?: boolean; exportReturns?: () => string };

async function functionsOf(file: string): Promise<[string, Registered][]> {
  const mod = (await import(/* @vite-ignore */ `../../convex/${file}`)) as Record<string, unknown>;
  return Object.entries(mod).filter(([, f]) => typeof f === "function" && ((f as Registered).isPublic || (f as Registered).isInternal)) as [string, Registered][];
}

beforeEach(() => {
  process.env.STRIPE_SECRET_KEY = "sk_test_acts_not_a_real_key";
});
afterEach(() => {
  delete process.env.STRIPE_SECRET_KEY;
});

describe("no public function writes a bill or an act", () => {
  test("the bill and act kinds exist, public, written by github, the steward or the sovereign, never a citizen", () => {
    for (const kind of [...BILL_KINDS, ...ACT_KINDS]) {
      const rule = KINDS[kind]!;
      expect(rule, kind).toBeDefined();
      expect(rule.authors.citizens, kind).toBe(false);
      expect(rule.visibility, kind).toBe("public");
      expect(rule.law, kind).toBe("LAWS/civil/bills.md");
    }
    expect(KINDS["bill.reviewed"]!.authors.system).toEqual(["steward"]);
    for (const kind of ACT_KINDS) expect(KINDS[kind]!.authors.system).toEqual(["sovereign"]);
    for (const kind of BILL_KINDS.filter((k) => k !== "bill.reviewed")) expect(KINDS[kind]!.authors.system).toEqual(["github"]);
    expect(SYSTEM_ACTORS).toContain("github");
  });

  test("only the bill and act writers, registry and read-only repair gate name these kinds", async () => {
    const naming = serverSources()
      .filter(({ code }) => /["'`](bill|act)\.(opened|ready|drafting|reviewed|closed|merged|enacted|stalled)["'`]/.test(code))
      .map((s) => s.file)
      .sort();
    // The repair gate may verify the proclamation, never append it or expose a function.
    expect(naming).toEqual(["acts.ts", "bills.ts", "kinds.ts", "repairKinds.ts"]);
    const gate = serverSources().find(s => s.file === "repairKinds.ts")!.code;
    expect(gate.match(/["'`](bill|act)\.[^"'`]+["'`]/g)).toEqual(['"act.enacted"']);
    expect(gate).not.toMatch(/\bappendEvent\b/);
    expect(await functionsOf("repairKinds.ts")).toEqual([]);
    expect(Object.values(PULL_REQUEST_KINDS).sort()).toEqual(["bill.closed", "bill.drafting", "bill.merged", "bill.opened", "bill.ready"]);
    for (const file of ["bills.ts", "acts.ts", "github.ts", "billKinds.ts"]) {
      for (const [name, f] of await functionsOf(file)) {
        if (f.isPublic) expect(f.isQuery, `${file} ${name}`).toBe(true);
      }
    }
    const pub = [...(await functionsOf("bills.ts")), ...(await functionsOf("acts.ts"))].filter(([, f]) => f.isPublic).map(([n]) => n);
    expect(pub.sort()).toEqual(["forPetition", "reviewGate"]);
  });

  test("the functions that record bills are reached only from the webhook; the ones that proclaim, from nowhere but the command line", () => {
    const callers = (ref: string) =>
      serverSources()
        .filter(({ code }) => code.includes(ref))
        .map((s) => s.file)
        .sort();
    expect(callers("internal.bills.pullRequest")).toEqual(["github.ts"]);
    expect(callers("internal.bills.review")).toEqual(["github.ts"]);
    for (const fn of ["proclaim", "stall", "deployed"]) expect(callers(`internal.acts.${fn}`), fn).toEqual([]);
    // And no browser code reaches them (tests/charter/doors.test.ts checks every internal reference in src/).
  });

  test("the write path refuses a citizen, and every actor the kind does not name, for every bill and act kind", async () => {
    const { t, andy } = await withCitizen();
    await ruled(t, andy, "Let ships sail 60 m offshore.", "accepted", "natural_law");
    const citizen = (await andy.query(api.citizens.whoAmI, {}))!.id;
    for (const kind of [...BILL_KINDS, ...ACT_KINDS]) {
      const allowed = KINDS[kind]!.authors.system;
      const authors = [{ kind: "citizen" as const, id: citizen }, ...SYSTEM_ACTORS.filter((a) => !allowed.includes(a)).map((name) => ({ kind: "system" as const, name }))];
      for (const author of authors) {
        await expect(t.mutation(internal.log.append, { reality: "main", author, kind, payload: {}, visibility: "public" }), `${JSON.stringify(author)} ${kind}`).rejects.toThrow(/NOT_PERMITTED/);
      }
    }
    expect((await t.run((ctx) => ctx.db.query("events").collect())).filter((e) => e.kind.startsWith("bill.") || e.kind.startsWith("act."))).toEqual([]);
  });
});

describe("an act is proclaimed once per commit", () => {
  async function merged() {
    const { t, andy } = await withCitizen();
    await ruled(t, andy, "Let ships sail 60 m offshore.", "accepted", "natural_law");
    const base = { petition: 1, pr: 7, url: "https://github.com/holo-test/holo/pull/7", branch: "bill/1-ships", headSha: "a".repeat(40), draft: false };
    await t.mutation(internal.bills.pullRequest, { ...base, delivery: "d1", action: "opened", mergeSha: null });
    await t.mutation(internal.bills.pullRequest, { ...base, delivery: "d2", action: "merged", mergeSha: MERGE });
    return t;
  }

  test("proclaiming the same commit again changes nothing and returns the same act", async () => {
    const t = await merged();
    expect(await t.mutation(internal.acts.proclaim, { sha: MERGE, pr: 7, petition: 1 })).toEqual({ act: 1, already: false });
    expect(await t.mutation(internal.acts.proclaim, { sha: MERGE, pr: 7, petition: 1 })).toEqual({ act: 1, already: true });
    expect(await t.mutation(internal.acts.proclaim, { sha: MERGE.toUpperCase(), pr: 7, petition: 1 })).toEqual({ act: 1, already: true });
    expect(await ofKind(t, "act.enacted")).toHaveLength(1);
    expect(await t.run((ctx) => ctx.db.query("acts").collect())).toHaveLength(1);
  });

  test("the same commit cannot be proclaimed for another bill, nor written twice through the log", async () => {
    const t = await merged();
    await t.mutation(internal.acts.proclaim, { sha: MERGE, pr: 7, petition: 1 });
    await expect(t.mutation(internal.acts.proclaim, { sha: MERGE, pr: 8, petition: 1 })).rejects.toThrow(/ACT_EXISTS/);
    const [act] = await ofKind(t, "act.enacted");
    await expect(
      t.mutation(internal.log.append, { reality: "main", author: { kind: "system", name: "sovereign" }, kind: "act.enacted", payload: { ...(act!.payload as object), act: 2 }, visibility: "public" }),
    ).rejects.toThrow(/ACT_EXISTS/);
    expect(await ofKind(t, "act.enacted")).toHaveLength(1);
  });

  test("only a merged bill's own commit can be proclaimed", async () => {
    const t = await merged();
    await expect(t.mutation(internal.acts.proclaim, { sha: "f".repeat(40), pr: 7, petition: 1 })).rejects.toThrow(/NOT_MERGED/);
    await expect(t.mutation(internal.acts.proclaim, { sha: MERGE, pr: 99, petition: 1 })).rejects.toThrow(/NOT_A_BILL/);
    await expect(t.mutation(internal.acts.proclaim, { sha: "main", pr: 7, petition: 1 })).rejects.toThrow(/BAD_SHA/);
    expect(await ofKind(t, "act.enacted")).toHaveLength(0);
  });
});

describe("what the review program may ask", () => {
  const OFFICE = ["ANTHROPIC_API_KEY", "HOLO_STEWARD_MODEL", "HOLO_STEWARD_HELPER_MODEL", "HOLO_CHARTER_SHA256"];

  test("acts.reviewGate takes nothing and returns exactly in office, budget room and the commit in force", async () => {
    const gate = (await functionsOf("acts.ts")).find(([n]) => n === "reviewGate")![1];
    const returns = JSON.parse(gate.exportReturns!()) as { type: string; value: Record<string, unknown> };
    expect(returns.type).toBe("object");
    expect(Object.keys(returns.value).sort()).toEqual(["budgetRoom", "inForceSha", "inOffice"]);

    const { t } = await withCitizen();
    for (const k of OFFICE) delete process.env[k];
    expect(await t.query(api.acts.reviewGate, {})).toEqual({ inOffice: false, budgetRoom: true, inForceSha: null });
    await t.mutation(internal.acts.deployed, { sha: "c".repeat(40) });
    expect(await t.query(api.acts.reviewGate, {})).toEqual({ inOffice: false, budgetRoom: true, inForceSha: "c".repeat(40) });
  });

  test("budget room is yes or no only: yes while the month's spending and the review reserve fit the cap, no from one micro-dollar past it", async () => {
    const { t } = await withCitizen();
    const cap = LAW.civil.steward.stewardBudgetUsdPerMonth * 1_000_000;
    const reserve = LAW.civil.bills.reviewReserveUsd * 1_000_000;
    const month = new Date().toISOString().slice(0, 7);
    const set = (micros: number) =>
      t.run(async (ctx) => {
        const row = await ctx.db
          .query("stewardMonths")
          .withIndex("by_month", (q) => q.eq("month", month))
          .unique();
        if (row) await ctx.db.patch("stewardMonths", row._id, { micros });
        else await ctx.db.insert("stewardMonths", { month, micros });
      });
    await set(cap - reserve);
    const room = await t.query(api.acts.reviewGate, {});
    expect(room.budgetRoom).toBe(true);
    await set(cap - reserve + 1);
    const full = await t.query(api.acts.reviewGate, {});
    expect(full.budgetRoom).toBe(false);
    // Nothing else came back: no spending, no cap, no figure of any kind.
    for (const answer of [room, full]) {
      expect(Object.keys(answer).sort()).toEqual(["budgetRoom", "inForceSha", "inOffice"]);
      expect(JSON.stringify(answer)).not.toMatch(/\d{3,}/);
    }
  });
});

describe("the grounds for refusing a bill", () => {
  const law = readFileSync("LAWS/civil/bills.md", "utf8");

  test("the law lists four grounds, none about whether a change is wise, and says the steward's view of that is advice", () => {
    const start = law.indexOf("The steward may refuse a bill only on these grounds:");
    expect(start).toBeGreaterThan(0);
    const list = law
      .slice(start)
      .split("\n")
      .slice(1)
      .filter((l) => l.trim().length > 0);
    const grounds = list.slice(0, list.findIndex((l) => !l.startsWith("- ")));
    expect(grounds).toEqual(["- it breaks the charter;", "- it is not what the petition asked for;", "- it goes beyond what the petition asked for;", "- the text of the law and the code disagree."]);
    for (const g of grounds) expect(g).not.toMatch(/wis|prudent|good idea|benefit|harm|unpopular|cost/i);
    expect(law).toContain("The steward's view of whether a change is wise is advice.");
    expect(law).toContain("it is never a ground to refuse a bill");
  });

  test("the review's grounds are those four, and a review that refuses on any other ground is not recorded", () => {
    expect([...GROUNDS]).toEqual(["breaks_charter", "not_the_petition", "beyond_the_petition", "text_and_code_disagree"]);
    for (const g of GROUNDS) expect(g).not.toMatch(/wis|prudent/i);
    const review = {
      verdict: "fail",
      gate: null,
      description: "Refused.",
      costAndRisk: "",
      advice: "",
      charterClauses: [],
      lawFiles: [],
      lawPatches: [],
      files: [],
      model: "claude-fable-5-2",
      costMicros: 1,
    };
    for (const ground of ["unwise", "not_wise", "imprudent", "bad_idea"]) expect(reviewProblem({ ...review, grounds: [ground] }), ground).not.toBeNull();
    for (const ground of GROUNDS) expect(reviewProblem({ ...review, grounds: [ground] }), ground).toBeNull();
  });
});
