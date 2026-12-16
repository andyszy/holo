/**
 * Charter: petitions and the docket (LAWS/civil/petitions.md; charter,
 * article 2.2, "open government"). Only a citizen files; anyone, visitors
 * included, reads the docket with each petition's status. A petition is one
 * public, permanent `petition.filed` event with a number given in order of
 * filing and never reused. Its author alone may withdraw it, and only while it
 * waits; it stays in the record, marked withdrawn. A takedown hides its words
 * and keeps the record that it was filed. The docket is a view of the log and
 * rebuilds from the log alone.
 */
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, internal } from "../../convex/_generated/api";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import { LAW } from "../../convex/law";
import { sessionIdentity, type World, world } from "../setup";
import { tableCalls } from "./source";

const law = LAW.civil.petitions;
const DAY = 86_400_000;

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

async function signIn(t: World, tokens: { accessToken: string; userId: string }) {
  return { id: tokens.userId as Id<"citizens">, as: t.withIdentity(sessionIdentity(tokens.accessToken)) };
}

/** andy, the sovereign, signed in through a claim code as on a real deployment. */
async function andy(t: World) {
  const { code } = await t.mutation(internal.claim.mint, {});
  const result = await t.mutation(api.claim.claim, { code });
  if (result.status !== "complete") throw new Error("claim failed");
  return await signIn(t, result.tokens);
}

/** A plain citizen, invited by andy and signed in. */
async function citizen(t: World, sovereign: Awaited<ReturnType<typeof andy>>, name: string) {
  const { code } = await sovereign.as.mutation(api.invites.make, {});
  const result = await t.mutation(api.claim.redeemInvite, { code, name });
  if (result.status !== "complete") throw new Error(`redeem failed: ${JSON.stringify(result)}`);
  return await signIn(t, result.tokens);
}

const events = (t: World) => t.run((ctx) => ctx.db.query("events").collect());
const petitionEvents = async (t: World) => (await events(t)).filter((e) => e.kind.startsWith("petition."));
const rows = (t: World) => t.run((ctx) => ctx.db.query("petitions").collect());
const docket = (t: World, numItems = 50) => t.query(api.petitions.docket, { paginationOpts: { numItems, cursor: null } });

test("the law of petitions is read from LAWS/civil/petitions.md", () => {
  expect(law.maxPetitionCharacters).toBe(1000);
  expect(law.petitionsPerCitizenPerDay).toBe(10);
});

test("only a citizen files: a visitor is refused and nothing is written", async () => {
  const t = world();
  await andy(t);
  await expect(t.mutation(api.petitions.file, { text: "A bridge to the reef." })).rejects.toThrow(/NOT_A_CITIZEN/);
  expect(await petitionEvents(t)).toEqual([]);
  // Nor can a system actor write one through the internal append.
  await expect(
    t.mutation(internal.log.append, {
      reality: "main",
      author: { kind: "system", name: "steward" },
      kind: "petition.filed",
      payload: { number: 1, text: "A bridge." },
      visibility: "public",
    }),
  ).rejects.toThrow(/NOT_PERMITTED/);
});

test("a filed petition is one public, permanent event under the law of petitions, numbered 1", async () => {
  const t = world();
  const a = await andy(t);
  expect(await a.as.mutation(api.petitions.file, { text: "  A footbridge over the stream.\r\nWide enough for two.  " })).toEqual({ number: 1 });
  const [event] = await petitionEvents(t);
  expect(event).toMatchObject({
    kind: "petition.filed",
    visibility: "public",
    law: "LAWS/civil/petitions.md",
    author: { kind: "citizen", id: a.id },
    payload: { number: 1, text: "A footbridge over the stream.\nWide enough for two." },
  });
  const one = await t.query(api.petitions.one, { number: 1 });
  expect(one).toMatchObject({ number: 1, id: event!._id, by: "andy", text: "A footbridge over the stream.\nWide enough for two.", status: "filed", takenDown: null });
  expect(one!.history).toEqual([{ status: "filed", at: event!.at }]);
  // A petition must be public: a narrower visibility is refused.
  await expect(
    t.mutation(internal.log.append, {
      reality: "main",
      author: { kind: "citizen", id: a.id },
      kind: "petition.filed",
      payload: { number: 2, text: "Quietly." },
      visibility: "private",
    }),
  ).rejects.toThrow(/BAD_VISIBILITY/);
});

test("empty, too-long and control-character petitions are refused, and nothing is written", async () => {
  const t = world();
  const a = await andy(t);
  const file = (text: string) => a.as.mutation(api.petitions.file, { text });
  await expect(file("")).rejects.toThrow(/EMPTY_PETITION/);
  await expect(file("  \n\t ")).rejects.toThrow(/EMPTY_PETITION/);
  await expect(file("x".repeat(law.maxPetitionCharacters + 1))).rejects.toThrow(`A petition can be at most ${law.maxPetitionCharacters} characters.`);
  await expect(file("ring the \u0007 bell")).rejects.toThrow(/BAD_CHARACTERS/);
  expect(await petitionEvents(t)).toEqual([]);
  // Counted as a post is: an emoji is one character, so exactly the limit of them is fine.
  await file("🌺".repeat(law.maxPetitionCharacters));
  // Untrimmed text through the internal append is refused rather than stored.
  await expect(
    t.mutation(internal.log.append, {
      reality: "main",
      author: { kind: "citizen", id: a.id },
      kind: "petition.filed",
      payload: { number: 2, text: " padded " },
      visibility: "public",
    }),
  ).rejects.toThrow(/BAD_PAYLOAD/);
});

test("a citizen files at most the law's number in 24 hours, withdrawn ones included", async () => {
  const t = world();
  const sovereign = await andy(t);
  const a = await citizen(t, sovereign, "kai");
  const file = (text: string) => a.as.mutation(api.petitions.file, { text });
  await file("first");
  vi.advanceTimersByTime(60 * 60_000);
  for (let i = 1; i < law.petitionsPerCitizenPerDay; i++) await file(`more ${i}`);
  await a.as.mutation(api.petitions.withdraw, { number: 1 });
  await expect(file("one too many")).rejects.toThrow(/PETITION_LIMIT/);
  // Still the same day by the clock's 24 hours, though a calendar day may have turned.
  vi.advanceTimersByTime(DAY - 2 * 60 * 60_000);
  await expect(file("still too many")).rejects.toThrow(`You and your agents may file ${law.petitionsPerCitizenPerDay} petitions in any 24 hours.`);
  // Once the first is more than 24 hours old, one more may be filed, and only one.
  vi.advanceTimersByTime(60 * 60_000 + 1);
  await file("a day later");
  await expect(file("and another")).rejects.toThrow(/PETITION_LIMIT/);
  // The limit is each citizen's own.
  const bea = await citizen(t, sovereign, "bea");
  await bea.as.mutation(api.petitions.file, { text: "bea's first" });
  expect((await petitionEvents(t)).filter((e) => e.kind === "petition.filed")).toHaveLength(law.petitionsPerCitizenPerDay + 2);
});

test("numbers follow the order of filing with no gaps or repeats, even when several are filed at once", async () => {
  const t = world();
  const a = await andy(t);
  const people = [a, await citizen(t, a, "bea"), await citizen(t, a, "kai"), await citizen(t, a, "lani")];
  const results = await Promise.all(people.flatMap((p, i) => [p.as.mutation(api.petitions.file, { text: `from ${i}, one` }), p.as.mutation(api.petitions.file, { text: `from ${i}, two` })]));
  const numbers = results.map((r) => r.number).sort((x, y) => x - y);
  expect(numbers).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  // The number is in the record itself, and follows the log's order.
  const filed = (await petitionEvents(t)).sort((x, y) => x.seq - y.seq);
  expect(filed.map((e) => (e.payload as { number: number }).number)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  // A filing that names a number already taken (what the loser of a race would carry) is refused, not stored twice.
  for (const number of [1, 8, 10]) {
    await expect(
      t.mutation(internal.log.append, {
        reality: "main",
        author: { kind: "citizen", id: people[3]!.id },
        kind: "petition.filed",
        payload: { number, text: "late" },
        visibility: "public",
      }),
    ).rejects.toThrow(/BAD_PAYLOAD/);
  }
  // A withdrawn or taken-down petition keeps its number; the next filing takes 9.
  await a.as.mutation(api.petitions.withdraw, { number: results[0]!.number });
  const ninth = await people[3]!.as.mutation(api.petitions.file, { text: "ninth" });
  expect(ninth.number).toBe(9);
  expect(new Set((await rows(t)).map((r) => r.number)).size).toBe(9);
});

test("only the author withdraws, only while it waits, and it stays readable, marked withdrawn", async () => {
  const t = world();
  const a = await andy(t);
  const bea = await citizen(t, a, "bea");
  await bea.as.mutation(api.petitions.file, { text: "Shade trees by the landing." });
  await expect(t.mutation(api.petitions.withdraw, { number: 1 })).rejects.toThrow(/NOT_A_CITIZEN/);
  await expect(a.as.mutation(api.petitions.withdraw, { number: 1 })).rejects.toThrow(/NOT_YOUR_PETITION/);
  await expect(bea.as.mutation(api.petitions.withdraw, { number: 2 })).rejects.toThrow(/NO_SUCH_PETITION/);
  expect((await petitionEvents(t)).map((e) => e.kind)).toEqual(["petition.filed"]);

  await bea.as.mutation(api.petitions.withdraw, { number: 1 });
  await expect(bea.as.mutation(api.petitions.withdraw, { number: 1 })).rejects.toThrow(/NOT_WAITING/);
  const [filed, withdrawn] = (await petitionEvents(t)).sort((x, y) => x.seq - y.seq);
  expect(withdrawn).toMatchObject({
    kind: "petition.withdrawn",
    visibility: "public",
    law: "LAWS/civil/petitions.md",
    author: { kind: "citizen", id: bea.id },
    payload: { petition: filed!._id, number: 1 },
  });
  // Its words, author and date stay; only the status changes, and the history shows both steps.
  const one = await t.query(api.petitions.one, { number: 1 });
  expect(one).toMatchObject({ number: 1, by: "bea", text: "Shade trees by the landing.", status: "withdrawn", filedAt: filed!.at });
  expect(one!.history).toEqual([
    { status: "filed", at: filed!.at },
    { status: "withdrawn", at: withdrawn!.at },
  ]);
  // The filing event itself is untouched.
  expect((await events(t)).find((e) => e._id === filed!._id)).toEqual(filed);
  // Even through the internal append, another citizen cannot withdraw it, nor can the steward.
  await expect(
    t.mutation(internal.log.append, {
      reality: "main",
      author: { kind: "system", name: "steward" },
      kind: "petition.withdrawn",
      payload: { petition: filed!._id, number: 1 },
      visibility: "public",
    }),
  ).rejects.toThrow(/NOT_PERMITTED/);
});

test("a visitor reads the docket, newest first and in pages, and any one petition", async () => {
  const t = world();
  const a = await andy(t);
  const bea = await citizen(t, a, "bea");
  await a.as.mutation(api.petitions.file, { text: "first" });
  await bea.as.mutation(api.petitions.file, { text: "second" });
  await a.as.mutation(api.petitions.file, { text: "third" });
  await bea.as.mutation(api.petitions.withdraw, { number: 2 });
  // `t` itself is a visitor: no identity.
  const all = await docket(t);
  expect(all.page.map((p) => [p.number, p.by, p.text, p.status])).toEqual([
    [3, "andy", "third", "filed"],
    [2, "bea", "second", "withdrawn"],
    [1, "andy", "first", "filed"],
  ]);
  const first = await docket(t, 2);
  expect(first.page.map((p) => p.number)).toEqual([3, 2]);
  expect(first.isDone).toBe(false);
  const rest = await t.query(api.petitions.docket, { paginationOpts: { numItems: 2, cursor: first.continueCursor } });
  expect(rest.page.map((p) => p.number)).toEqual([1]);
  expect(await t.query(api.petitions.one, { number: 2 })).toMatchObject({ text: "second", status: "withdrawn" });
  expect(await t.query(api.petitions.one, { number: 99 })).toBeNull();
  // The public log carries them too.
  const log = await t.query(api.log.page, { reality: "main", paginationOpts: { numItems: 20, cursor: null } });
  expect(log.page.map((e) => e.kind)).toEqual(expect.arrayContaining(["petition.filed", "petition.withdrawn"]));
});

test("an agent files for its citizen and shares the browser's limits", async () => {
  const t = world();
  const a = await andy(t);
  const bea = await citizen(t, a, "bea");
  const { key } = await bea.as.mutation(api.agents.mint, { name: "Shipwright" });
  const file = (text: string) => t.fetch("/api/v1/petitions", {
    method: "POST",
    headers: { authorization: `Bearer ${key}` },
    body: JSON.stringify({ text, citizen: a.id, role: "sovereign", agent: "Someone else" }),
  });
  const long = await file("x".repeat(law.maxPetitionCharacters + 1));
  expect(long.status).toBe(422);
  expect(await long.json()).toMatchObject({ error: { code: "PETITION_TOO_LONG" } });

  const filed = await file("Let ships sail.");
  expect(filed.status).toBe(201);
  expect(await filed.json()).toEqual({ number: 1, link: expect.stringMatching(/^https?:\/\/[^/]+\/\?petition=1$/) });
  const [event] = await petitionEvents(t);
  expect(event!.author).toEqual({ kind: "citizen", id: bea.id });
  expect(event!.payload).toEqual({ number: 1, text: "Let ships sail.", agent: "Shipwright" });
  expect((await docket(t)).page[0]).toMatchObject({ by: "bea", agent: "Shipwright" });

  for (let i = 1; i < law.petitionsPerCitizenPerDay; i++) await bea.as.mutation(api.petitions.file, { text: `From the browser ${i}` });
  await expect(bea.as.mutation(api.petitions.file, { text: "One more" })).rejects.toThrow(/PETITION_LIMIT/);
  const over = await file("One more");
  expect(over.status).toBe(422);
  expect(await over.json()).toMatchObject({ error: { code: "PETITION_LIMIT" } });
});

test("the sovereign and an authorized agent may both file beyond the quota, with normal validation and attribution", async () => {
  const t = world();
  const a = await andy(t);
  const { key } = await a.as.mutation(api.agents.mint, { name: "Shipwright" });
  for (let i = 0; i < law.petitionsPerCitizenPerDay; i++) await a.as.mutation(api.petitions.file, { text: `Petition ${i}` });
  await expect(a.as.mutation(api.petitions.file, { text: "From the browser" })).resolves.toEqual({ number: 11 });
  const file = (text: string) => t.fetch("/api/v1/petitions", {
    method: "POST",
    headers: { authorization: `Bearer ${key}` },
    body: JSON.stringify({ text }),
  });
  expect((await file("x".repeat(law.maxPetitionCharacters + 1))).status).toBe(422);
  expect((await file("From the agent")).status).toBe(201);
  expect((await docket(t)).page.slice(0, 2)).toMatchObject([
    { number: 12, by: "andy", agent: "Shipwright", status: "filed" },
    { number: 11, by: "andy", agent: null, status: "filed" },
  ]);
  expect(await petitionEvents(t)).toHaveLength(12);
});

test("the HTTP docket and a single petition are public, with the newest first", async () => {
  const t = world();
  const a = await andy(t);
  await a.as.mutation(api.petitions.file, { text: "First" });
  await t.mutation(internal.petitions.fileFor, { citizen: a.id, text: "Second", agent: "Shipwright" });
  const res = await t.fetch("/api/v1/petitions?limit=1");
  expect(res.status).toBe(200);
  const first = (await res.json()) as { petitions: unknown[]; continueCursor: string };
  expect(first).toMatchObject({ isDone: false, petitions: [{ number: 2, text: "Second", by: "andy", agent: "Shipwright", status: "filed", bills: [] }] });
  const one = await t.fetch("/api/v1/petitions/2");
  expect(one.status).toBe(200);
  expect(await one.json()).toEqual(first.petitions[0]);
  const { key } = await t.mutation(internal.sand.issueVisitorKey, {});
  const next = await t.fetch(`/api/v1/petitions?cursor=${encodeURIComponent(first.continueCursor)}`, { headers: { authorization: `Bearer ${key}` } });
  expect(await next.json()).toMatchObject({ isDone: true, petitions: [{ number: 1, text: "First", agent: null }] });
  const missing = await t.fetch("/api/v1/petitions/99");
  expect(missing.status).toBe(404);
  expect(await missing.json()).toMatchObject({ error: { code: "NO_SUCH_PETITION", details: null } });
});

test("asking and filing both need a citizen's agent key", async () => {
  const t = world();
  const visitor = await t.mutation(internal.sand.issueVisitorKey, {});
  for (const route of ["/api/v1/petitions", "/api/v1/steward"]) {
    const post = (key?: string) => t.fetch(route, { method: "POST", headers: key ? { authorization: `Bearer ${key}` } : {}, body: JSON.stringify({ text: "Hello" }) });
    const refused = await post(visitor.key);
    expect(refused.status).toBe(403);
    expect(await refused.json()).toMatchObject({ error: { code: "NEEDS_CITIZENSHIP", beyondSand: expect.any(String) } });
    const missing = await post();
    expect(missing.status).toBe(401);
    expect(await missing.json()).toMatchObject({ error: { code: "NO_KEY" } });
    const bad = await post("holo_ak_unknown");
    expect(bad.status).toBe(401);
    expect(await bad.json()).toMatchObject({ error: { code: "BAD_KEY" } });
  }
  expect(await petitionEvents(t)).toEqual([]);
});

test("a takedown hides a petition's words and keeps its number, author, date and status; putting it back shows them again", async () => {
  const t = world();
  const a = await andy(t);
  const bea = await citizen(t, a, "bea");
  await bea.as.mutation(api.petitions.file, { text: "Something that should not be shown." });
  await bea.as.mutation(api.petitions.file, { text: "A fair request." });
  const [filed] = (await petitionEvents(t)).sort((x, y) => x.seq - y.seq);
  // Only the sovereign takes it down; a citizen is refused.
  await expect(bea.as.mutation(api.takedowns.takeDown, { target: filed!._id, reason: "Breaks the charter." })).rejects.toThrow(/NOT_PERMITTED/);
  await a.as.mutation(api.takedowns.takeDown, { target: filed!._id, reason: "Breaks the charter." });

  const list = await docket(t);
  expect(list.page.map((p) => [p.number, p.text, p.status, p.takenDown?.reason ?? null, p.takenDown?.by ?? null])).toEqual([
    [2, "A fair request.", "filed", null, null],
    [1, "", "filed", "Breaks the charter.", "sovereign"],
  ]);
  const one = await t.query(api.petitions.one, { number: 1 });
  expect(one).toMatchObject({ number: 1, by: "bea", text: "", status: "filed", filedAt: filed!.at });
  expect(JSON.stringify(one)).not.toContain("should not be shown");
  // The public log keeps the filing, without its words, and the notice.
  const log = await t.query(api.log.page, { reality: "main", paginationOpts: { numItems: 20, cursor: null } });
  const entry = log.page.find((e) => e.id === filed!._id)!;
  expect(entry).toMatchObject({ kind: "petition.filed", payload: null, takenDown: { reason: "Breaks the charter." } });
  // The event itself is untouched, and its author may still withdraw it while it waits.
  expect((await events(t)).find((e) => e._id === filed!._id)).toEqual(filed);
  await bea.as.mutation(api.petitions.withdraw, { number: 1 });
  // The docket row's id names it for a takedown too: here, putting it back.
  const row = (await rows(t)).find((r) => r.number === 1)!;
  await a.as.mutation(api.takedowns.putBack, { target: row._id, reason: "Reviewed again." });
  expect(await t.query(api.petitions.one, { number: 1 })).toMatchObject({ text: "Something that should not be shown.", status: "withdrawn", takenDown: null });
});

test("static: only the write path writes the docket", () => {
  for (const method of ["insert", "patch", "replace", "delete"] as const) {
    for (const call of tableCalls(method)) {
      if (call.table === "petitions") expect(call.file, `${call.file} ${method}s petitions`).toBe("kinds.ts");
    }
  }
  expect(tableCalls("delete").filter((c) => c.table === "petitions")).toEqual([]);
});

test("the docket rebuilds from the log alone", async () => {
  const t = world();
  const a = await andy(t);
  const bea = await citizen(t, a, "bea");
  await t.mutation(internal.log.append, {
    reality: "main", author: { kind: "citizen", id: a.id }, kind: "petition.filed", payload: { number: 1, text: "one" }, visibility: "public",
  });
  await bea.as.mutation(api.petitions.file, { text: "two" });
  await t.mutation(internal.petitions.fileFor, { citizen: bea.id, text: "three", agent: "Shipwright" });
  await bea.as.mutation(api.petitions.withdraw, { number: 2 });
  const log = (await events(t)).sort((x, y) => x.seq - y.seq);
  await a.as.mutation(api.takedowns.takeDown, { target: log.find((e) => e.kind === "petition.filed" && (e.payload as { number: number }).number === 3)!._id, reason: "Spam." });
  await a.as.mutation(api.takedowns.takeDown, { target: log.find((e) => e.kind === "petition.filed" && (e.payload as { number: number }).number === 1)!._id, reason: "Spam." });
  await a.as.mutation(api.takedowns.putBack, { target: log.find((e) => e.kind === "petition.filed" && (e.payload as { number: number }).number === 1)!._id, reason: "Fine." });

  const citizens = new Map((await t.run((ctx) => ctx.db.query("citizens").collect())).map((c) => [c._id as string, c.name]));
  type Rebuilt = Omit<Doc<"petitions">, "_id" | "_creationTime">;
  const rebuilt = new Map<string, Rebuilt>();
  const down = new Map<string, { takedown: string; reason: string }>();
  for (const e of (await events(t)).sort((x, y) => x.seq - y.seq)) {
    const p = e.payload as { number: number; text: string; agent?: string; petition: string; target: string; takedown: string; reason: string };
    if (e.kind === "petition.filed" && e.author.kind === "citizen") {
      rebuilt.set(e._id, {
        reality: e.reality,
        number: p.number,
        event: e._id,
        author: e.author.id,
        by: citizens.get(e.author.id)!,
        ...(p.agent !== undefined ? { agent: p.agent } : {}),
        text: p.text,
        filedAt: e.at,
        status: "filed",
        history: [{ status: "filed", at: e.at, event: e._id }],
      });
    } else if (e.kind === "petition.withdrawn") {
      const r = rebuilt.get(p.petition)!;
      r.status = "withdrawn";
      r.history = [...r.history, { status: "withdrawn", at: e.at, event: e._id }];
    } else if (e.kind === "takedown" && rebuilt.has(p.target)) {
      down.set(p.target, { takedown: e._id, reason: p.reason });
    } else if (e.kind === "takedown.lifted") {
      for (const [target, d] of down) if (d.takedown === p.takedown) down.delete(target);
    }
  }
  for (const [target, d] of down) rebuilt.get(target)!.takenDown = d.reason;

  const actual = (await rows(t))
    .map((r): Rebuilt => {
      const copy: Partial<Doc<"petitions">> = { ...r };
      delete copy._id;
      delete copy._creationTime;
      return copy as Rebuilt;
    })
    .sort((x, y) => x.number - y.number);
  expect(actual).toEqual([...rebuilt.values()].sort((x, y) => x.number - y.number));
  expect(actual[0]).not.toHaveProperty("agent");
  expect(actual[2]!.agent).toBe("Shipwright");
  expect(actual.map((r) => [r.number, r.status, r.takenDown ?? null])).toEqual([
    [1, "filed", null],
    [2, "withdrawn", null],
    [3, "filed", "Spam."],
  ]);
});
