/**
 * Charter: agents seen at work and the steward in the sky (LAWS/civil/agents.md,
 * "Seen at work"; LAWS/civil/steward.md, "In the sky"; convex/beings.ts). A
 * key's twinkle is one small row holding only what is public already: whose
 * agent it is, what it did, the site it holds and where a build landed. It
 * never holds where a person stands, a visitor's agent is never noted beside
 * its person, and rows are swept. An agent may say what it wants to be called
 * (X-Agent-Name); a name that breaks the rules is refused before anything is
 * done. The steward's moon reads only public facts.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { LAW } from "../../convex/law";
import { agentName } from "../../src/hooks/agent";
import { agentCaption, agentMark, agentWords, moonCaption } from "../../src/world/beings/label";
import { sessionIdentity, type World, world } from "../setup";

const QUIET_MS = LAW.civil.agents.seenAtWorkSeconds * 1000;
const HASH = createHash("sha256").update(readFileSync("CHARTER.md", "utf8")).digest("hex");
const MODEL = "claude-fable-5-2";
const OFFICE = { ANTHROPIC_API_KEY: "sk-ant-test-not-real", HOLO_STEWARD_MODEL: MODEL, HOLO_STEWARD_HELPER_MODEL: MODEL, HOLO_CHARTER_SHA256: HASH };

beforeEach(() => vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-14T12:00:00Z") }));
afterEach(() => {
  vi.useRealTimers();
  for (const k of Object.keys(OFFICE)) delete process.env[k];
});

async function citizen(t: World, name: string) {
  const id = await t.run(async (ctx) => await ctx.db.insert("citizens", { name, role: "citizen", foundedAt: Date.now() }));
  const key = await t.mutation(internal.agents.mintFor, { citizenName: name, name: `${name}'s agent` });
  return { id, key };
}

const note = (t: World, who: { id: Id<"citizens">; key: { id: Id<"agentKeys"> } }, act: "person" | "site" | "check" | "commit", place?: { x: number; y: number; z: number }) =>
  t.mutation(internal.beings.note, { holder: who.key.id, citizen: who.id, key: who.key.id, act, ...(place ? { place } : {}) });

const rows = (t: World) => t.run(async (ctx) => await ctx.db.query("agentActs").collect());

test("asking where its person stands notes the agent by name, and never where anyone stands", async () => {
  const t = world();
  const mika = await citizen(t, "mika");
  await note(t, mika, "person");
  const [row] = await rows(t);
  expect(row).toMatchObject({ act: "person", name: "mika", citizen: mika.id });
  expect(row!.site).toBeUndefined();
  expect(row!.place).toBeUndefined();
  const seen = await t.query(api.beings.atWork, {});
  expect(seen).toHaveLength(1);
  // What any page receives: no key, no holder, no position of a person.
  expect(Object.keys(seen[0]!).sort()).toEqual(["act", "at", "called", "citizen", "id", "name", "place", "site"]);
  expect(seen[0]).toMatchObject({ act: "person", name: "mika", called: null, site: null, place: null });
});

test("a visitor's agent is never noted beside its person", async () => {
  const t = world();
  await t.mutation(internal.beings.note, { holder: "visitor-holder", act: "person" });
  expect(await rows(t)).toHaveLength(0);
});

test("asking again is noted at most every ten seconds, and never calls a busy agent back from its site", async () => {
  const t = world();
  const mika = await citizen(t, "mika");
  await note(t, mika, "person");
  const first = (await rows(t))[0]!.at;
  vi.advanceTimersByTime(3_000);
  await note(t, mika, "person");
  expect((await rows(t))[0]!.at).toBe(first);
  vi.advanceTimersByTime(8_000);
  await note(t, mika, "person");
  expect((await rows(t))[0]!.at).toBeGreaterThan(first);

  await note(t, mika, "check");
  vi.advanceTimersByTime(QUIET_MS - 1_000);
  await note(t, mika, "person");
  expect((await rows(t))[0]!.act).toBe("check");
  vi.advanceTimersByTime(2_000);
  await note(t, mika, "person");
  expect((await rows(t))[0]!.act).toBe("person");
});

test("a site, a check and a commit keep the key's site; the commit adds where its build stands", async () => {
  const t = world();
  const mika = await citizen(t, "mika");
  await t.mutation(internal.sites.claim, { citizen: mika.id, key: mika.key.id, x: 40, z: 40, radius: 4, title: "A cup", etaMinutes: 10 });
  await note(t, mika, "site");
  expect((await rows(t))[0]).toMatchObject({ act: "site", site: { x: 40, z: 40, radius: 4 } });
  await note(t, mika, "check");
  expect((await rows(t))[0]).toMatchObject({ act: "check", site: { x: 40, z: 40, radius: 4 } });
  // A commit ends the site; the row keeps the one it worked at.
  await t.run(async (ctx) => {
    for (const s of await ctx.db.query("sites").collect()) await ctx.db.delete("sites", s._id);
  });
  await note(t, mika, "commit", { x: 40, y: 1.2, z: 40 });
  const [row] = await rows(t);
  expect(row).toMatchObject({ act: "commit", site: { x: 40, z: 40, radius: 4 }, place: { x: 40, y: 1.2, z: 40 } });
  // One row per key, replaced in place.
  expect(await rows(t)).toHaveLength(1);
});

test("rows are swept after ten minutes", async () => {
  const t = world();
  const mika = await citizen(t, "mika");
  const bea = await citizen(t, "bea");
  await note(t, mika, "check");
  vi.advanceTimersByTime(9 * 60_000);
  await note(t, bea, "check");
  vi.advanceTimersByTime(2 * 60_000);
  await t.mutation(internal.beings.sweep, {});
  expect((await rows(t)).map((r) => r.name)).toEqual(["bea"]);
});

test("the moon: out of office without the office, in office with it, ruling while the desk holds a live claim", async () => {
  const t = world();
  expect(await t.query(api.beings.sky, {})).toEqual({
    inOffice: false,
    budgetSpent: false,
    ruling: false,
    lastRuling: null,
    desk: null,
    reviewing: null,
    spentCents: 0,
    budgetCents: LAW.civil.steward.stewardBudgetUsdPerMonth * 100,
  });
  Object.assign(process.env, OFFICE);
  expect(await t.query(api.beings.sky, {})).toMatchObject({ inOffice: true, ruling: false, desk: null });
  await t.run(async (ctx) => await ctx.db.insert("stewardClaim", { number: 1, claimedAt: Date.now(), expiresAt: Date.now() + 60_000 }));
  // The desk names the petition; with no such petition on the docket, its title is empty.
  expect(await t.query(api.beings.sky, {})).toMatchObject({ inOffice: true, ruling: true, desk: { petition: 1, title: "" } });
  // A claim left behind past its time is not ruling.
  vi.advanceTimersByTime(61_000);
  expect(await t.query(api.beings.sky, {})).toMatchObject({ ruling: false });
});

test("the moon goes out when the month's steward lines on the public books reach the budget", async () => {
  const t = world();
  Object.assign(process.env, OFFICE);
  const budgetCents = LAW.civil.steward.stewardBudgetUsdPerMonth * 100;
  const spend = (seq: number, cents: number, at: number) =>
    t.run(async (ctx) => {
      await ctx.db.insert("events", {
        reality: "main",
        seq,
        at,
        author: { kind: "system", name: "steward" },
        kind: "treasury.spent",
        payload: { kind: "tokens", amountCents: cents },
        visibility: "public",
        law: "LAWS/civil/steward.md",
      });
    });
  // Last month's spending does not count.
  await spend(1, budgetCents, Date.now() - 40 * 86_400_000);
  expect(await t.query(api.beings.sky, {})).toMatchObject({ inOffice: true, budgetSpent: false });
  await spend(2, budgetCents - 1, Date.now() - 60_000);
  expect(await t.query(api.beings.sky, {})).toMatchObject({ inOffice: true, budgetSpent: false });
  expect(await t.query(api.beings.sky, {})).toMatchObject({ spentCents: budgetCents - 1, budgetCents });
  await spend(3, 1, Date.now());
  expect(await t.query(api.beings.sky, {})).toMatchObject({ inOffice: false, budgetSpent: true, spentCents: budgetCents });
});

test("the moon is reviewing while an open bill waits for the steward's review of its newest commit", async () => {
  const t = world();
  Object.assign(process.env, OFFICE);
  const mika = await citizen(t, "mika");
  const ids = await t.run(async (ctx) => {
    const event = await ctx.db.insert("events", {
      reality: "main",
      seq: 1,
      at: Date.now(),
      author: { kind: "citizen", id: mika.id },
      kind: "petition.filed",
      payload: { number: 7 },
      visibility: "public",
      law: "LAWS/civil/petitions.md",
    });
    await ctx.db.insert("petitions", { reality: "main", number: 7, event, author: mika.id, by: "mika", text: "\nA bench by the pond\nso we can sit.", filedAt: Date.now(), status: "filed", history: [] });
    const bill = await ctx.db.insert("bills", { reality: "main", pr: 12, petition: 7, petitionEvent: event, url: "https://example.invalid/12", branch: "bill/7", state: "under_test", headSha: "a1", openedAt: Date.now(), trail: [], reviews: [] });
    return { event, bill };
  });
  expect(await t.query(api.beings.sky, {})).toMatchObject({ reviewing: { petition: 7, title: "A bench by the pond", pr: 12 } });
  // A review of the newest commit ends it; a new commit starts it again.
  await t.run(async (ctx) => {
    const review = await ctx.db.insert("events", { reality: "main", seq: 2, at: Date.now(), author: { kind: "system", name: "steward" }, kind: "bill.reviewed", payload: { headSha: "a1" }, visibility: "public", law: "LAWS/civil/steward.md" });
    await ctx.db.patch("bills", ids.bill, { reviews: [{ event: review, at: Date.now(), checkRun: 1, verdict: "pass" }] });
  });
  expect(await t.query(api.beings.sky, {})).toMatchObject({ reviewing: null });
  await t.run(async (ctx) => await ctx.db.patch("bills", ids.bill, { headSha: "b2" }));
  expect(await t.query(api.beings.sky, {})).toMatchObject({ reviewing: { petition: 7 } });
  // Out of office, the steward reviews nothing.
  for (const k of Object.keys(OFFICE)) delete process.env[k];
  expect(await t.query(api.beings.sky, {})).toMatchObject({ reviewing: null });
});

test("another person's quiet key never reaches a public query: only its own citizen hears of it", async () => {
  const t = world();
  const { code } = await t.mutation(internal.claim.mint, {});
  const claimed = await t.mutation(api.claim.claim, { code });
  if (claimed.status !== "complete") throw new Error("claim failed");
  const andyAs = t.withIdentity(sessionIdentity(claimed.tokens.accessToken));
  const invite = await andyAs.mutation(api.invites.make, {});
  const joined = await t.mutation(api.claim.redeemInvite, { code: invite.code, name: "bea" });
  if (joined.status !== "complete") throw new Error("redeem failed");
  const beaAs = t.withIdentity(sessionIdentity(joined.tokens.accessToken));
  // bea has a key that has done nothing: a quiet key.
  await beaAs.mutation(api.agents.mint, { name: "bea's quiet one" });
  const heard = async (as: { query: World["query"] }) =>
    JSON.stringify([await as.query(api.beings.atWork, {}), await as.query(api.beings.sky, {}), await as.query(api.beings.mine, {})]);
  for (const as of [t, andyAs]) {
    const said = await heard(as);
    expect(said).not.toContain("quiet one");
    expect(said).not.toContain(joined.tokens.userId);
  }
  expect(await t.query(api.beings.mine, {})).toEqual([]);
  expect(await andyAs.query(api.beings.mine, {})).toEqual([]);
  // bea alone hears of her own key, as quiet.
  expect(await beaAs.query(api.beings.mine, {})).toEqual([{ name: "bea's quiet one", atWork: null, waiting: false }]);
});

// ---- What an agent asks to be called (LAWS/civil/agents.md, "Seen at work") ----

const NAME_LAW = "LAWS/civil/agents.md#max_agent_name_characters";

async function call(t: World, route: string, key: string, name: string | null, init: { method?: string; body?: unknown } = {}) {
  const headers: Record<string, string> = { authorization: `Bearer ${key}` };
  if (name !== null) headers["x-agent-name"] = name;
  if (init.body !== undefined) headers["content-type"] = "application/json";
  const res = await t.fetch(route, { method: init.method ?? "GET", headers, ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}) });
  return { status: res.status, body: (await res.json()) as { error?: { code: string; message: string; law: string | null; beyondSand?: string } } & Record<string, unknown> };
}

const SITE = { x: 40, z: 40, radius: 4, title: "A cup", etaMinutes: 10 };

/** Every row a refused call might have written: twinkles, sites, the key's counts, drafts, the books. */
const written = (t: World) =>
  t.run(async (ctx) => {
    const n = async (table: "agentActs" | "sites" | "keyUse" | "drafts" | "tokenEntries" | "waitingChecks" | "events") => (await ctx.db.query(table).collect()).length;
    return { agentActs: await n("agentActs"), sites: await n("sites"), keyUse: await n("keyUse"), drafts: await n("drafts"), tokenEntries: await n("tokenEntries"), waitingChecks: await n("waitingChecks"), events: await n("events") };
  });

test("the name follows a site title's rules, is at most the law's length, and may not name an office", () => {
  const law = { agents: LAW.civil.agents, building: LAW.natural.building };
  expect(LAW.civil.agents.maxAgentNameCharacters).toBe(24);
  expect(agentName("  Claude  ", law)).toEqual({ called: "Claude" });
  expect(agentName("x".repeat(24), law)).toEqual({ called: "x".repeat(24) });
  expect(agentName(null, law)).toEqual({ called: null });
  expect(agentName("   ", law)).toEqual({ called: null });
  expect(agentName("x".repeat(25), law).problem).toMatch(/at most 24 characters/);
  expect(agentName("Cl\u202eaude", law).problem).toMatch(/letters, digits, spaces/);
  expect(agentName("claude.ai/agent", law).problem).toMatch(/web address/);
  for (const office of ["Steward", "the SOVEREIGN", "stewardbot"]) expect(agentName(office, law).problem).toMatch(/steward or sovereign/);
});

test("a name sent with a site claim is kept with the act and returned by atWork", async () => {
  const t = world();
  const mika = await citizen(t, "mika");
  const res = await call(t, "/api/v1/sites", mika.key.key, " Claude ", { method: "POST", body: SITE });
  expect(res.status).toBe(201);
  const [seen] = await t.query(api.beings.atWork, {});
  expect(seen).toMatchObject({ act: "site", name: "mika", called: "Claude" });
  // The site keeps the name too, for the notice that says who claimed it.
  const [site] = await t.query(api.sites.live, { reality: "main" });
  expect(site).toMatchObject({ by: "mika", called: "Claude" });
  expect(agentCaption(seen!.name, seen!.called)).toBe("mika's Claude");
  expect(agentWords(seen!.name, seen!.called, "checking a plan")).toBe("mika's Claude · checking a plan");
});

test("asking where its person stands carries the name too", async () => {
  const t = world();
  const mika = await citizen(t, "mika");
  expect((await call(t, "/api/v1/person", mika.key.key, "Claude")).status).toBe(200);
  expect((await t.query(api.beings.atWork, {}))[0]).toMatchObject({ act: "person", called: "Claude" });
});

test("an agent that gives no name is its person's agent", async () => {
  const t = world();
  const mika = await citizen(t, "mika");
  expect((await call(t, "/api/v1/sites", mika.key.key, null, { method: "POST", body: SITE })).status).toBe(201);
  const [seen] = await t.query(api.beings.atWork, {});
  expect(seen).toMatchObject({ called: null });
  expect((await t.query(api.sites.live, { reality: "main" }))[0]).toMatchObject({ called: null });
  expect(agentCaption(seen!.name, seen!.called)).toBe("mika's agent");
});

test("a name that breaks a rule is refused before anything is written, counted or charged", async () => {
  const t = world();
  const mika = await citizen(t, "mika");
  const before = await written(t);
  for (const bad of ["x".repeat(25), "Cla\u0007ude", "Steward"]) {
    for (const [route, method, body] of [
      ["/api/v1/sites", "POST", SITE],
      ["/api/v1/builds/check", "POST", { calls: [] }],
      ["/api/v1/builds", "POST", { calls: [] }],
      ["/api/v1/person", "GET", undefined],
    ] as const) {
      const res = await call(t, route, mika.key.key, bad, { method, body });
      expect(res.status, `${route} ${bad}`).toBe(422);
      expect(res.body.error).toMatchObject({ code: "BAD_AGENT_NAME", law: NAME_LAW });
    }
  }
  expect(await written(t)).toEqual(before);
});

test("a visitor's agent is called a visitor's, with its name or without", async () => {
  const t = world();
  await t.mutation(internal.beings.note, { holder: "visitor-holder", act: "site", called: "Claude" });
  const [seen] = await t.query(api.beings.atWork, {});
  expect(seen).toMatchObject({ name: null, called: "Claude" });
  expect(agentCaption(seen!.name, seen!.called)).toBe("A visitor's Claude");
  expect(agentCaption(null, null)).toBe("A visitor's agent");
  // A visitor's refusal says what citizenship is for, as every visitor's refusal does.
  const key = ((await (await t.fetch("/api/v1/visitor", { method: "POST" })).json()) as { key: string }).key;
  const res = await call(t, "/api/v1/sites", key, "Sovereign", { method: "POST", body: SITE });
  expect(res.status).toBe(422);
  expect(res.body.error).toMatchObject({ code: "BAD_AGENT_NAME", law: NAME_LAW });
  expect(res.body.error!.beyondSand).toBeTruthy();
});

test("the caption's mark turns while the agent works and is a green dot otherwise", () => {
  expect(agentMark("site")).toBe("working");
  expect(agentMark("check")).toBe("working");
  expect(agentMark("person")).toBe("here");
  expect(agentMark("commit")).toBe("here");
});

test("the moon's caption says when the steward is out, and when it is out until next month", () => {
  expect(moonCaption({ inOffice: 0, working: 0 }, false)).toBe("the steward · out of office");
  expect(moonCaption({ inOffice: 0, working: 0 }, true)).toBe("the steward · out until next month");
  expect(moonCaption({ inOffice: 1, working: 1 }, false)).toBe("the steward · ruling on a petition");
  expect(moonCaption({ inOffice: 1, working: 0 }, false)).toBe("the steward · in office");
});
