/**
 * Charter: the doors. Every way in to the world's record is listed here, so a
 * new one cannot open without a change to these tests (which only the
 * sovereign reviews).
 *
 * - The event kinds are a closed list: who may write each, at what visibility,
 *   under which law. Money kinds have no citizen author; only the steward
 *   spends; only the sovereign and Stripe bring money in.
 * - Which source file appends which kind. The steward's books (stewardBooks.ts)
 *   are the only code that spends from the treasury or brings money in, and
 *   then only for the steward's tokens and the sovereign's subsidy that covers
 *   them. Spending from the reserve and bare objects are appended by no file
 *   at all: only `log.append`, which only the deploy key reaches.
 * - Every internal function is reached either from a listed place in the code
 *   or from nowhere but the command line. The sovereign's powers (minting
 *   codes, gifts, takedowns, money in) are in the second group. The crons are
 *   a closed list.
 * - The public functions are a closed list, each with who may call it.
 * - The HTTP routes are a closed list.
 * - No public function lets the caller name the citizen it acts as.
 * - Nothing deletes a row of the permanent record; only short-lived tables
 *   are ever deleted from.
 */
import { describe, expect, test } from "vitest";

import { internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import http from "../../convex/http";
import { KINDS } from "../../convex/kinds";
import { SYSTEM_ACTORS } from "../../convex/model";
import { applyStripeEvent } from "../../convex/payments";
import { world } from "../setup";
import { serverSources, tableCalls } from "./source";

type Registered = { isPublic?: boolean; isInternal?: boolean; isQuery?: boolean; isMutation?: boolean; isAction?: boolean; exportArgs?: () => string };

/** Every registered Convex function in convex/, by "module.name". The auth component's own files are left out. */
async function registered(): Promise<Map<string, Registered>> {
  const out = new Map<string, Registered>();
  for (const { file } of serverSources()) {
    if (file.startsWith("authClaim/") || file.includes("config")) continue;
    const mod = (await import(/* @vite-ignore */ `../../convex/${file}`)) as Record<string, unknown>;
    for (const [name, fn] of Object.entries(mod)) {
      const f = fn as Registered;
      if (typeof fn === "function" && (f.isPublic || f.isInternal)) out.set(`${file.replace(/\.ts$/, "")}.${name}`, f);
    }
  }
  return out;
}

describe("the event kinds", () => {
  test("are exactly these, with these authors, visibilities and laws", () => {
    const table = Object.fromEntries(
      Object.entries(KINDS).map(([kind, rule]) => [
        kind,
        { citizens: rule.authors.citizens, system: [...rule.authors.system].sort(), visibility: rule.visibility ?? "any", law: rule.law },
      ]),
    );
    const civil = (f: string) => `LAWS/civil/${f}.md`;
    expect(table).toEqual({
      "citizen.founded": { citizens: false, system: ["registrar"], visibility: "public", law: civil("citizenship") },
      "invite.made": { citizens: true, system: [], visibility: "private", law: civil("citizenship") },
      "invite.cancelled": { citizens: true, system: [], visibility: "private", law: civil("citizenship") },
      // A code that ran out gives the gifts of its untaken places back to its maker (invites.returnWhenRunOut).
      "invite.expired": { citizens: false, system: ["registrar"], visibility: "private", law: civil("citizenship") },
      // The gift a new citizen arrives with, credited as they are founded (citizens.createFromInvite).
      "invite.gift": { citizens: false, system: ["registrar"], visibility: "private", law: civil("citizenship") },
      "welcome.gift": { citizens: false, system: ["registrar"], visibility: "private", law: civil("citizenship") },
      "claim.minted": { citizens: false, system: ["sovereign"], visibility: "private", law: civil("citizenship") },
      "citizen.phone.set": { citizens: true, system: [], visibility: "private", law: civil("citizenship") },
      takedown: { citizens: false, system: ["sovereign", "steward"], visibility: "public", law: "charter" },
      "takedown.lifted": { citizens: false, system: ["sovereign", "steward"], visibility: "public", law: "charter" },
      "object.placed": { citizens: true, system: ["steward"], visibility: "any", law: "LAWS/natural/movement.md" },
      "object.revised": { citizens: true, system: ["steward"], visibility: "any", law: "LAWS/natural/movement.md" },
      "build.committed": { citizens: true, system: [], visibility: "public", law: "LAWS/natural/building.md" },
      "payment.received": { citizens: false, system: ["sovereign"], visibility: "public", law: civil("money") },
      "treasury.spent": { citizens: false, system: ["steward"], visibility: "public", law: "charter" },
      "reserve.spent": { citizens: false, system: ["steward"], visibility: "public", law: "charter" },
      "dues.paid": { citizens: false, system: ["stripe"], visibility: "private", law: civil("money") },
      "dues.lapsed": { citizens: false, system: ["stripe"], visibility: "private", law: civil("money") },
      "tokens.purchased": { citizens: false, system: ["stripe"], visibility: "private", law: civil("money") },
      "payment.reversed": { citizens: false, system: ["stripe"], visibility: "private", law: civil("money") },
      "tokens.granted": { citizens: false, system: ["sovereign"], visibility: "private", law: civil("money") },
      "tokens.drawn": { citizens: true, system: [], visibility: "private", law: civil("money") },
      // Gifts paid for at Stripe, for an invitation the payer's balance could not cover.
      "invite.funded": { citizens: false, system: ["stripe"], visibility: "private", law: civil("money") },
      // A check by the citizen's agent, drawn from their balance after it ran (checks.chargeCheck).
      "check.charged": { citizens: true, system: [], visibility: "private", law: civil("money") },
      // What the citizen's built-in agent session used since its last charge, drawn from their own balance (builtinAgent.charge).
      "agent.billed": { citizens: true, system: [], visibility: "private", law: civil("money") },
      // The one-time restatement, dollar for dollar, in the citizen's favour (tokens.restate, command line only).
      "tokens.restated": { citizens: false, system: ["steward"], visibility: "private", law: civil("money") },
      "chat.posted": { citizens: true, system: [], visibility: "public", law: civil("speech") },
      // Filing and withdrawing a petition: a citizen's own, public and permanent (petitions.file, petitions.withdraw).
      "petition.filed": { citizens: true, system: [], visibility: "public", law: civil("petitions") },
      "petition.withdrawn": { citizens: true, system: [], visibility: "public", law: civil("petitions") },
      // The steward's ruling on a petition: only the steward writes it, public and permanent (rulings.finish).
      "petition.ruled": { citizens: false, system: ["steward"], visibility: "public", law: civil("steward") },
      "repair.filed": { citizens: true, system: [], visibility: "public", law: civil("repairs") },
      "repair.objected": { citizens: true, system: [], visibility: "public", law: civil("repairs") },
      "repair.appealed": { citizens: true, system: [], visibility: "public", law: civil("repairs") },
      "repair.applied": { citizens: true, system: [], visibility: "public", law: civil("repairs") },
      "repair.decided": { citizens: false, system: ["steward"], visibility: "public", law: civil("repairs") },
      "repair.reversed": { citizens: false, system: ["steward"], visibility: "public", law: civil("repairs") },
      // A bill's pull request, as GitHub's signed webhook reports it (bills.pullRequest, from convex/github.ts).
      "bill.opened": { citizens: false, system: ["github"], visibility: "public", law: civil("bills") },
      "bill.ready": { citizens: false, system: ["github"], visibility: "public", law: civil("bills") },
      "bill.drafting": { citizens: false, system: ["github"], visibility: "public", law: civil("bills") },
      "bill.closed": { citizens: false, system: ["github"], visibility: "public", law: civil("bills") },
      "bill.merged": { citizens: false, system: ["github"], visibility: "public", law: civil("bills") },
      // The steward's review, from its own App's check run only (bills.review).
      "bill.reviewed": { citizens: false, system: ["steward"], visibility: "public", law: civil("bills") },
      // The sovereign's enact job, from the command line with the deploy key (acts.proclaim, acts.stall).
      "act.enacted": { citizens: false, system: ["sovereign"], visibility: "public", law: civil("bills") },
      "act.stalled": { citizens: false, system: ["sovereign"], visibility: "public", law: civil("bills") },
    });
  });

  test("the write path refuses every author the table does not name, for every kind", async () => {
    const t = world();
    const citizen = await t.run(async (ctx) => await ctx.db.insert("citizens", { name: "bea", role: "citizen", foundedAt: Date.now() }));
    const authors = [{ kind: "citizen" as const, id: citizen as Id<"citizens"> }, ...SYSTEM_ACTORS.map((name) => ({ kind: "system" as const, name }))];
    for (const [kind, rule] of Object.entries(KINDS)) {
      for (const author of authors) {
        const allowed = author.kind === "citizen" ? rule.authors.citizens : rule.authors.system.includes(author.name);
        const attempt = t.mutation(internal.log.append, { reality: "main", author, kind, payload: {}, visibility: rule.visibility ?? "public" });
        const error = await attempt.then(
          () => null,
          (e: unknown) => String(e),
        );
        const who = author.kind === "citizen" ? "a citizen" : author.name;
        if (kind.startsWith("repair.")) expect(error, `${who} bypassing repair checks`).toMatch(/NOT_PERMITTED/);
        else if (allowed) expect(error ?? "", `${who} writing ${kind}`).not.toMatch(/NOT_PERMITTED/);
        else expect(error, `${who} writing ${kind}`).toMatch(/NOT_PERMITTED/);
      }
    }
  });
});

/** The top-level `kind:` of each `appendEvent(ctx, {...})` call in a file, or the bare argument when it is not an object literal. */
function appendedKinds(code: string): string[] {
  const out: string[] = [];
  for (const m of code.matchAll(/\bappendEvent\(\s*\w+\s*,\s*/g)) {
    const start = m.index + m[0].length;
    if (code[start] !== "{") {
      out.push(`(${/^[\w.]+/.exec(code.slice(start))?.[0] ?? "?"})`);
      continue;
    }
    let depth = 0;
    let end = start;
    for (; end < code.length; end++) {
      if (code[end] === "{") depth++;
      else if (code[end] === "}" && --depth === 0) break;
    }
    // Collapse nested objects (the author, the payload) so only the outer object's own keys are left.
    let inner = code.slice(start + 1, end);
    for (let prev = ""; prev !== inner; ) [prev, inner] = [inner, inner.replace(/\{[^{}]*\}/g, "{}")];
    const kind = /\bkind\s*:\s*("([\w.]+)"|[\w.]+)/.exec(inner);
    out.push(kind ? (kind[2] ?? `(${kind[1]})`) : "?");
  }
  return out;
}

describe("who appends what", () => {
  test("each kind is appended only from its own file", () => {
    const byFile: Record<string, string[]> = {};
    for (const { file, code } of serverSources()) {
      const kinds = appendedKinds(code);
      if (kinds.length) byFile[file] = [...new Set(kinds)].sort();
    }
    expect(byFile).toEqual({
      // The internal append: reached only with the deploy key (see the next describe).
      "log.ts": ["(args)"],
      "citizens.ts": ["citizen.founded", "invite.gift", "welcome.gift"],
      "invites.ts": ["invite.cancelled", "invite.expired", "invite.made"],
      "claim.ts": ["claim.minted"],
      "phone.ts": ["citizen.phone.set"],
      "takedowns.ts": ["takedown", "takedown.lifted"],
      "builds.ts": ["build.committed"],
      "repairs.ts": ["repair.appealed", "repair.applied", "repair.decided", "repair.filed", "repair.objected", "repair.reversed"],
      "chat.ts": ["chat.posted"],
      "petitions.ts": ["petition.filed", "petition.withdrawn"],
      // The steward's ruling, authored as the steward (rulings.finish).
      "rulings.ts": ["petition.ruled"],
      // A bill's steps from GitHub and the steward's review: PULL_REQUEST_KINDS holds the five github kinds (tests/charter/acts.test.ts).
      "bills.ts": ["(PULL_REQUEST_KINDS)", "bill.reviewed"],
      // An act proclaimed, or where putting one into effect stalled: the enact job, from the command line only.
      "acts.ts": ["act.enacted", "act.stalled"],
      // The steward's cost on the books: treasury.spent of kind "tokens", authored as the steward, and, when the
      // treasury cannot carry it, a payment.received of source "subsidy" authored as the sovereign (next test).
      "stewardBooks.ts": ["payment.received", "treasury.spent"],
      "tokens.ts": ["tokens.drawn", "tokens.granted", "tokens.restated"],
      "checks.ts": ["check.charged"],
      // Each rise in OpenAI's count is charged as it is read; starting a session takes nothing.
      "builtinAgent.ts": ["agent.billed"],
      // The Stripe webhook: `a.kind` is one of the kinds its validator admits (next test).
      "payments.ts": ["(a.kind)", "payment.reversed"],
    });
  });

  test("the webhook can append only Stripe's five kinds", () => {
    const args = JSON.parse((applyStripeEvent as unknown as Required<Registered>).exportArgs()) as { value: { kind: { fieldType: { value: { type: string; value?: string }[] } } } };
    const kinds = args.value.kind.fieldType.value.map((v) => (v.type === "literal" ? v.value : v.type)).sort();
    expect(kinds).toEqual(["dues.lapsed", "dues.paid", "invite.funded", "null", "payment.reversed", "tokens.purchased"]);
  });

  test("spending from the reserve, and objects outside the hooks, are appended by no code at all", () => {
    const appended = new Set(serverSources().flatMap(({ code }) => appendedKinds(code)));
    for (const kind of ["reserve.spent", "object.placed", "object.revised"]) {
      expect(appended.has(kind), kind).toBe(false);
    }
  });

  test("the steward's books bring in only the sovereign's subsidy and spend only on tokens, each by its own author", () => {
    const code = serverSources().find((s) => s.file === "stewardBooks.ts")!.code;
    const calls = [...code.matchAll(/\bappendEvent\(\s*ctx\s*,\s*\{/g)].map((m) => {
      let depth = 1;
      let end = m.index + m[0].length;
      for (; depth > 0 && end < code.length; end++) depth += code[end] === "{" ? 1 : code[end] === "}" ? -1 : 0;
      return code.slice(m.index, end).replace(/\s+/g, " ");
    });
    expect(calls).toHaveLength(2);
    const received = calls.find((c) => c.includes('kind: "payment.received"'))!;
    expect(received).toContain('author: { kind: "system", name: "sovereign" }');
    expect(received).toContain('source: "subsidy"');
    expect(received).toContain('visibility: "public"');
    const spent = calls.find((c) => c.includes('kind: "treasury.spent"'))!;
    expect(spent).toContain('author: { kind: "system", name: "steward" }');
    expect(spent).toContain('payload: { kind: "tokens"');
    expect(spent).toContain('visibility: "public"');
  });
});

describe("internal functions", () => {
  test("the sovereign's powers are reached from nowhere but the command line", async () => {
    const fns = await registered();
    const internalNames = [...fns].filter(([, f]) => f.isInternal).map(([n]) => n);
    // Every reference in server and browser code: `internal.mod.fn`, a string reference "mod:fn", and the scheduler's targets (which use `internal.`).
    const referenced = new Set<string>();
    const texts = serverSources().map((s) => s.code);
    for (const text of texts) {
      for (const m of text.matchAll(/\binternal\.(\w+)\.(\w+)/g)) referenced.add(`${m[1]}.${m[2]}`);
      for (const m of text.matchAll(/makeFunctionReference\(\s*["'`](\w+):(\w+)["'`]/g)) referenced.add(`${m[1]}.${m[2]}`);
      expect(text).not.toMatch(/\banyApi\b/);
    }
    const cliOnly = internalNames.filter((n) => !referenced.has(n)).sort();
    expect(cliOnly).toEqual(
      [
        // The sovereign's enact job, with the deploy key: proclaim an act, record a deploy, or say where one stalled.
        "acts.deployed",
        "acts.proclaim",
        "acts.stall",
        "agents.mintFor",
        "agents.revokeFor",
        // Aggregate build results for deployment operators; not exposed to a visitor or citizen.
        "agentDiagnostics.recent",
        // Ends one built-in agent session now and charges its count as usual, for an operator or a trial (convex/builtinAgent.ts).
        "builtinAgent.finish",
        // A built-in agent trial on a world nobody can sign in to: found a citizen by the sovereign's invite, then start, send, read and close as that citizen. All refuse unless HOLO_BUILTIN_AGENT=1 (convex/builtinAgent.ts).
        "builtinAgent.trialCitizen",
        "builtinAgent.trialClose",
        "builtinAgent.trialRead",
        "builtinAgent.trialSend",
        "builtinAgent.trialStart",
        // For the operator: built-in agent sessions whose count Holo could not settle, which Holo pays for (convex/builtinAgent.ts).
        "builtinAgent.unreconciled",
        "claim.mint",
        "claim.mintFor",
        "invites.makeForSovereign",
        "log.append",
        "repairs.retry",
        "payments.setAsideEvents",
        "takedowns.putBackFor",
        "takedowns.takeDownFor",
        "tokens.draw",
        "tokens.grant",
        "tokens.restate",
        "waitlist.all",
        "waitlist.join",
        "waitlist.remove",
      ].sort(),
    );
    // References to functions that do not exist would hide a door: every one must name a real function.
    for (const name of referenced) expect(fns.has(name), name).toBe(true);
  });

  test("the steward's internal functions are reached only from its own files and the crons", async () => {
    const fns = await registered();
    const steward = [...fns].filter(([n, f]) => f.isInternal && /^(rulings|stewardBooks|conversations|office|billDrafts|repairs)\./.test(n)).map(([n]) => n);
    expect(steward.sort()).toEqual(
      [
        // A citizen's message from the browser or an agent key, through conversations.sendFor.
        "conversations.begin",
        "conversations.finish",
        "billDrafts.wake",
        "billDrafts.dispatch",
        "billDrafts.claim",
        "billDrafts.finish",
        "billDrafts.expire",
        "repairs.claim", "repairs.review", "repairs.finish", "repairs.docket", "repairs.submit", "repairs.retry",
        // Rulings: the runner takes the desk and the oldest waiting petition, rules, and records the outcome.
        "rulings.claim",
        "rulings.finish",
        "rulings.run",
        // The hourly sweep and the daily line on the books (crons).
        "rulings.sweep",
        "stewardBooks.postDays",
      ].sort(),
    );
    const callers = (name: string) =>
      serverSources()
        .filter(({ code }) => code.includes(`internal.${name}`))
        .map((s) => s.file)
        .sort();
    expect(callers("conversations.begin")).toEqual(["conversations.ts"]);
    expect(callers("conversations.finish")).toEqual(["conversations.ts"]);
    expect(callers("billDrafts.wake")).toEqual(["billDrafts.ts", "kinds.ts"]);
    expect(callers("billDrafts.dispatch")).toEqual(["billDrafts.ts"]);
    expect(callers("billDrafts.claim")).toEqual(["http.ts"]);
    expect(callers("billDrafts.finish")).toEqual(["http.ts"]);
    expect(callers("billDrafts.expire")).toEqual(["billDrafts.ts"]);
    for (const name of ["claim", "review", "finish"]) expect(callers(`repairs.${name}`)).toEqual(["repairs.ts"]);
    for (const name of ["docket", "submit"]) expect(callers(`repairs.${name}`)).toEqual(["http.ts"]);
    expect(callers("repairs.retry")).toEqual([]);
    expect(callers("rulings.claim")).toEqual(["rulings.ts"]);
    expect(callers("rulings.finish")).toEqual(["rulings.ts"]);
    expect(callers("rulings.run")).toEqual(["rulings.ts"]);
    expect(callers("rulings.sweep")).toEqual(["crons.ts"]);
    expect(callers("stewardBooks.postDays")).toEqual(["crons.ts"]);
  });

  test("the crons are exactly these", async () => {
    const crons = (await import("../../convex/crons")).default as unknown as { crons: Record<string, { name: string; schedule: unknown }> };
    const table = Object.fromEntries(Object.entries(crons.crons).map(([label, c]) => [label, { fn: c.name, schedule: c.schedule }]));
    expect(table).toEqual({
      // Wakes the steward for petitions still waiting; does nothing while it is out of office (rulings.wakeSteward).
      "steward's hourly sweep": { fn: "rulings:sweep", schedule: { type: "hourly", minuteUTC: 17 } },
      // Posts each earlier day's private answers as one line on the public books; does nothing while payments are closed.
      "steward's daily line": { fn: "stewardBooks:postDays", schedule: { type: "daily", hourUTC: 0, minuteUTC: 23 } },
      // Drops waiting plans and stored answers that ran out, with their files (checks.sweepExpired).
      "waiting plans' daily sweep": { fn: "checks:sweepExpired", schedule: { type: "daily", hourUTC: 1, minuteUTC: 41 } },
      // Forgets agents' twinkles no page shows any more (LAWS/civil/agents.md, "Seen at work").
      "agents seen at work, swept": { fn: "beings:sweep", schedule: { type: "interval", minutes: 5 } },
      "agent diagnostics' daily sweep": { fn: "agentDiagnostics:sweep", schedule: { type: "daily", hourUTC: 2, minuteUTC: 19 } },
      // Deletes rows of visitors' pages that went quiet; each holds only a time (LAWS/natural/presence.md).
      "visitors' rows, swept": { fn: "visitors:sweep", schedule: { type: "interval", minutes: 5 } },
    });
  });

  test("no browser code reaches the server except through the public API", async () => {
    const { readdirSync, readFileSync } = await import("node:fs");
    const path = await import("node:path");
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, e.name);
        if (e.isDirectory()) walk(full);
        else if (/\.(ts|tsx|js|mjs)$/.test(e.name)) files.push(full);
      }
    };
    walk(path.join(process.cwd(), "src"));
    expect(files.length).toBeGreaterThan(10);
    for (const f of files) {
      const code = readFileSync(f, "utf8");
      expect(code, f).not.toMatch(/\binternal\.\w+\.\w+|makeFunctionReference|CONVEX_DEPLOY_KEY|setAdminAuth/);
    }
  });
});

describe("the public functions", () => {
  test("are exactly these, each with who may use it", async () => {
    // Who may call a function follows from the wrapper that defines it (convex/functions.ts, convex/claim.ts, convex/auth.ts).
    const WHO: Record<string, string> = {
      query: "anyone reads, and sees only what the session may see",
      action: "anyone",
      mutation: "anyone",
      citizenMutation: "a signed-in citizen, as themselves",
      citizenAction: "a signed-in citizen, as themselves",
      authMutation: "anyone, to sign in with a claim code",
      inviteMutation: "anyone, to join with an invite code",
      joinMutation: "anyone, to join with a proven number",
      phoneMutation: "anyone, to sign in with a proven number",
      auth: "the sign-in library, for the session's own holder",
    };
    const wrapper = new Map<string, string>();
    for (const { file, code } of serverSources()) {
      for (const m of code.matchAll(/^export const (\w+) = (\w+)\(/gm)) wrapper.set(`${file.replace(/\.ts$/, "")}.${m[1]}`, m[2]!);
      for (const m of code.matchAll(/^export const \{([^}]*)\} = auth;/gm)) for (const n of m[1]!.split(",")) wrapper.set(`${file.replace(/\.ts$/, "")}.${n.trim()}`, "auth");
    }
    const table = Object.fromEntries(
      [...(await registered())]
        .filter(([, f]) => f.isPublic)
        .map(([name]) => [name, WHO[wrapper.get(name) ?? "?"] ?? `unknown wrapper ${wrapper.get(name)}`])
        .sort(([a], [b]) => (a! < b! ? -1 : 1)),
    );
    const anyone = WHO.query!;
    const citizen = WHO.citizenMutation!;
    expect(table).toEqual({
      // What the steward's review program asks first: in office, room in the budget (yes or no only), and the commit in force.
      "acts.reviewGate": anyone,
      "messages.alert": anyone,
      "messages.inbox": anyone,
      "messages.thread": anyone,
      "messages.change": citizen,
      "agents.list": anyone,
      "agents.mint": citizen,
      "agents.revoke": citizen,
      "repairs.contest": citizen,
      "repairs.notices": anyone,
      "auth.isAuthenticated": WHO.auth,
      "auth.refreshSession": WHO.auth,
      "auth.signOut": WHO.auth,
      // Agents seen at work and the steward's moon, from public facts only (convex/beings.ts).
      "beings.atWork": anyone,
      "beings.sky": anyone,
      // A signed-in citizen's own keys, quiet or at work; empty for anyone else.
      "beings.mine": anyone,
      // A citizen's own transactions, the card that pays their dues, and Stripe's page to change it (convex/billing.ts).
      "billing.paymentMethod": citizen,
      "billing.startCardPortal": citizen,
      "billing.transactions": anyone,
      // A petition's bills on the docket: public, like the petition (LAWS/civil/bills.md).
      "bills.forPetition": anyone,
      "builds.draft": anyone,
      // A visitor sees only availability; a citizen sees only their own session.
      "builtinAgent.state": anyone,
      // Start a session with the caller's own key and balance.
      "builtinAgent.start": citizen,
      // Speak only to the caller's open session.
      "builtinAgent.send": citizen,
      // End that session; its last count is charged when read.
      "builtinAgent.close": citizen,
      // A citizen's own plans waiting for balance (LAWS/civil/agents.md).
      "checks.mine": anyone,
      "chat.list": anyone,
      "chat.mentions": anyone,
      "chat.readMention": citizen,
      "chat.post": citizen,
      "citizens.list": anyone,
      "citizens.population": anyone,
      "citizens.whoAmI": anyone,
      "claim.claim": WHO.authMutation,
      "claim.identify": WHO.mutation,
      "claim.join": WHO.joinMutation,
      "claim.joinLink": WHO.mutation,
      "claim.redeemInvite": WHO.inviteMutation,
      "claim.signInWithPhone": WHO.phoneMutation,
      "clock.now": WHO.action,
      "clock.state": anyone,
      // The steward's private conversation: only the caller's own, by the session, never by an id of a citizen.
      "conversations.earlier": anyone,
      "conversations.mine": anyone,
      "conversations.send": citizen,
      "conversations.startNew": citizen,
      "invites.cancel": citizen,
      "invites.make": citizen,
      "invites.mine": anyone,
      // The gift the signed-in citizen arrived with, and the code of an invitation they paid for.
      "invites.myGift": anyone,
      "invites.reveal": citizen,
      "log.page": anyone,
      // Whether the steward is in office: read from the deployment's settings and the charter's text, nothing private.
      "office.status": anyone,
      "payments.account": anyone,
      "payments.books": anyone,
      "payments.startDuesCheckout": citizen,
      "payments.startInviteCheckout": citizen,
      "payments.startTokenCheckout": citizen,
      // The docket: anyone reads it; a citizen files, and withdraws their own (LAWS/civil/petitions.md).
      "petitions.docket": anyone,
      "petitions.file": citizen,
      "petitions.one": anyone,
      "petitions.withdraw": citizen,
      "phone.available": anyone,
      "phone.finish": WHO.action,
      "phone.mine": anyone,
      "phone.setPhone": citizen,
      "phone.start": WHO.action,
      "presence.here": anyone,
      "presence.leave": citizen,
      "presence.move": citizen,
      // What a share link shows (LAWS/natural/building.md, "Share links").
      "share.find": anyone,
      "sites.live": anyone,
      "sites.recentRefusals": anyone,
      "sites.releaseMine": citizen,
      "takedowns.builds": anyone,
      // A citizen's session, and then only the sovereign's (sovereignOnly in convex/takedowns.ts; tests/charter/takedown.test.ts).
      "takedowns.putBack": citizen,
      "takedowns.takeDown": citizen,
      // The visitor count (LAWS/natural/presence.md): a page reports or drops its own row, which holds only a time,
      // and a signed-in citizen's report is refused by deleting the row; everyone reads only the number.
      "visitors.count": anyone,
      "visitors.leave": WHO.mutation,
      "visitors.report": WHO.mutation,
      // Registered before enactment but must return nothing/refuse writes until the new law is proclaimed.
      "visitors.here": anyone,
      "visitors.move": WHO.mutation,
      "visitors.playTidebell": WHO.mutation,
      "visitors.clearPosition": WHO.mutation,
      "world.objects": anyone,
      // One thing's record for the inspector's card: only what the world view already lets the caller see.
      "world.record": anyone,
    });
  });
});

describe("the HTTP routes", () => {
  test("are exactly these", () => {
    const routes = http
      .getRoutes()
      .map(([path, method]) => `${method} ${path}`)
      .sort();
    expect(routes).toEqual(
      [
        "GET /api/v1/guide",
        "GET /api/v1/share-picture",
        "GET /api/v1/laws",
        "GET /api/v1/terrain",
        "POST /api/v1/terrain",
        "GET /api/v1/objects",
        "GET /api/v1/repairs",
        "POST /api/v1/repairs",
        "GET /api/v1/petitions",
        "GET /api/v1/petitions/*",
        "POST /api/v1/petitions",
        // Private worker only: no authority to record a bill, review or act.
        "POST /api/v1/bills/claim",
        "POST /api/v1/bills/finish",
        "POST /api/v1/steward",
        "POST /api/v1/sites",
        "DELETE /api/v1/sites/*",
        "POST /api/v1/visitor",
        "POST /api/v1/visitor/join",
        "GET /api/v1/visitor/join",
        "OPTIONS /api/v1/visitor/join",
        "POST /api/v1/waitlist",
        "POST /api/v1/builds/check",
        "POST /api/v1/builds",
        "GET /api/v1/drafts/*",
        // Where the key's own citizen stands, for "build it here" (LAWS/civil/agents.md); it writes nothing.
        "GET /api/v1/person",
        // A visitor's page says where the visitor stands, for the key it put in their line, and nothing else (LAWS/natural/presence.md).
        "PUT /api/v1/visitor/where",
        "DELETE /api/v1/visitor/where",
        // A watch link's page asks what its code shows: a visitor key's site or sand build, which anyone can see (convex/watch.ts).
        "POST /api/v1/watch",
        // The quick start and its worked examples on the deployment's own site address, for the built-in agent on a world with no Next site in front; 404 unless HOLO_BUILTIN_AGENT=1 (convex/http.ts).
        "GET /build",
        "GET /build/*",
        "POST /stripe/webhook",
        // GitHub's signed webhook for bills (convex/github.ts): the docket's only source for them.
        "POST /github",
      ].sort(),
    );
  });
});

describe("no one acts as someone else", () => {
  test("no public function takes a citizen's id as an argument; the citizen comes from the session", async () => {
    for (const [name, f] of await registered()) {
      if (!f.isPublic || !f.exportArgs) continue;
      expect(f.exportArgs(), name).not.toMatch(/"tableName"\s*:\s*"citizens"/);
    }
  });
});

describe("nothing in the record is deleted", () => {
  test("only short-lived tables are ever deleted from", () => {
    const deleted = new Set(tableCalls("delete").map((c) => c.table));
    expect([...deleted].sort()).toEqual(
      [
        // Ephemeral by law or by design: none is part of the permanent record.
        "agentActs", // an agent's last act, for its twinkle; the world keeps no record of twinkles (LAWS/civil/agents.md)
        "agentDiagnostics", // daily aggregates of observed server responses, kept for 90 days
        "drafts", // a checked plan, kept for a law-set time
        "inviteHolds", // a half-hour hold while a citizen is on Stripe's page for an invitation's gifts
        "keyUse", // rate-limit counters
        "phoneProofs", // one-time proofs of a number
        "presence", // where a citizen stands now (LAWS/natural/presence.md)
        "rulingTries", // the steward's failed tries at one petition, cleared when it is ruled or tried again
        "sandBuilds", // sand washes away (LAWS/civil/sand.md)
        "sites", // construction sites end
        "stewardClaim", // the steward's desk while it rules on one petition; a ruling itself is an event
        "takedowns", // which takedowns stand now; both events stay in the log
        "visitorKeyMinutes", // visitor-key counters
        "visitorKeys", // a visitor key expires
        "visitorsHere", // a visitor's page in view, holding only the time it last spoke under current law (LAWS/natural/presence.md)
        "visitorPresence", // a temporary avatar only after the new law is proclaimed, never a log event
        "tidebells", // only the last four pitches per bell, after proclamation
        "waitingChecks", // a plan waiting for balance, for at most the law's hours; its charge stays in the log
        "waitlist", // deleted when its owner asks (LAWS/civil/citizenship.md)
        "watchMinutes", // watch-link lookup counters
      ].sort(),
    );
  });

  test("files are deleted only for drafts, refused plans, sand and plans that waited for balance", () => {
    const files = serverSources()
      .filter(({ code }) => /\bstorage\s*\.\s*delete\(/.test(code))
      .map((s) => s.file)
      .sort();
    expect(files).toEqual(["builds.ts", "checks.ts", "sand.ts"]);
  });
});
