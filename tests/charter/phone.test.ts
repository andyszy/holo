/**
 * Charter: signing in by phone (LAWS/civil/citizenship.md, "Signing in"). A
 * code is texted to a citizen or someone joining; a number gets at most the law's
 * number of codes an hour; one number belongs to one citizen; the world keeps
 * only a keyed hash of it and shows it to no one. Twilio is a stub here.
 */
import { makeFunctionReference } from "convex/server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { LAW } from "../../convex/law";
import { keyedHash } from "../../convex/secrets";
import { normalizeNumber } from "../../convex/texts";
import { sessionIdentity, type World, world } from "../setup";
import { replayBalances } from "./replay";
import { serverSources, tableCalls } from "./source";

const law = LAW.civil.citizenship;
const BEA = "+18085550123";
const CAL = "+18085550145";

/** A stand-in for Twilio Verify: remembers the last code texted to each number. */
function stubTwilio() {
  const pending = new Map<string, string>();
  const calls: { path: string; to: string }[] = [];
  const fetchStub = vi.fn(async (url: string | URL, init?: RequestInit) => {
    const path = String(url).split("/").pop()!;
    const form = new URLSearchParams(String(init?.body ?? ""));
    const to = form.get("To") ?? "";
    calls.push({ path, to });
    const json = (status: number, body: object) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
    if (path === "Verifications") {
      pending.set(to, String(100000 + Math.floor(Math.random() * 900000)));
      return json(201, { status: "pending" });
    }
    const code = pending.get(to);
    if (code === undefined) return json(404, { code: 20404, status: 404 });
    if (form.get("Code") !== code) return json(200, { status: "pending" });
    pending.delete(to);
    return json(200, { status: "approved" });
  });
  vi.stubGlobal("fetch", fetchStub);
  return { calls, codeFor: (to: string) => pending.get(to), sends: () => calls.filter((c) => c.path === "Verifications") };
}

let twilio: ReturnType<typeof stubTwilio>;

/** What a phone step answered: the refusal's code, or its status when it went through. */
async function refused(result: Promise<{ status: string; error?: string }>): Promise<string> {
  const r = await result;
  return r.status === "error" ? r.error! : r.status;
}

/** The proof from a code that should be right. */
async function proven(result: Promise<{ status: "proven"; proof: string } | { status: "error"; error: string }>): Promise<string> {
  const r = await result;
  if (r.status !== "proven") throw new Error(`not proven: ${r.error}`);
  return r.proof;
}

function textsOn() {
  process.env.TWILIO_API_KEY_SID = "SK_test_not_real";
  process.env.TWILIO_API_KEY_SECRET = "test_secret_not_real";
  process.env.TWILIO_VERIFY_SERVICE_SID = "VA_test_not_real";
}

function textsOff() {
  delete process.env.TWILIO_API_KEY_SID;
  delete process.env.TWILIO_API_KEY_SECRET;
  delete process.env.TWILIO_VERIFY_SERVICE_SID;
  delete process.env.HOLO_FAKE_TEXTS;
}

beforeEach(() => {
  textsOn();
  twilio = stubTwilio();
});
afterEach(() => {
  textsOff();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

type As = ReturnType<World["withIdentity"]>;

function signedIn(t: World, tokens: { accessToken: string; userId: string }) {
  return { id: tokens.userId as Id<"citizens">, as: t.withIdentity(sessionIdentity(tokens.accessToken)) };
}

async function andy(t: World) {
  const { code } = await t.mutation(internal.claim.mint, {});
  const result = await t.mutation(api.claim.claim, { code });
  if (result.status !== "complete") throw new Error("claim failed");
  return signedIn(t, result.tokens);
}

/** Text a code for `number` and type it, returning the proof. */
async function prove(t: World | As, number: string, purpose: "signIn" | "join" | "change", invite?: string) {
  expect(await refused(t.action(api.phone.start, { number, purpose, ...(invite ? { invite } : {}) }))).toBe("sent");
  const code = twilio.codeFor(normalizeNumber(number) ?? number);
  if (!code) throw new Error("no code was texted");
  return await proven(t.action(api.phone.finish, { number, code }));
}

/** A new citizen by invite, joining with `number`. */
async function join(t: World, a: Awaited<ReturnType<typeof andy>>, name: string, number: string) {
  const { code } = await a.as.mutation(api.invites.make, {});
  const proof = await prove(t, number, "join", code);
  const result = await t.mutation(api.claim.redeemInvite, { code, name, proof });
  if (result.status !== "complete") throw new Error(`redeem failed: ${JSON.stringify(result)}`);
  return signedIn(t, result.tokens);
}

async function signInByPhone(t: World, number: string) {
  const proof = await prove(t, number, "signIn");
  return await t.mutation(api.claim.signInWithPhone, { proof });
}

test("a citizen signs in again with their number, as themselves", async () => {
  const t = world();
  const a = await andy(t);
  const bea = await join(t, a, "bea", BEA);
  const result = await signInByPhone(t, "(808) 555-0123");
  expect(result.status).toBe("complete");
  if (result.status !== "complete") return;
  expect(result.tokens.userId).toBe(bea.id);
  expect(await signedIn(t, result.tokens).as.query(api.citizens.whoAmI, {})).toMatchObject({ name: "bea" });
  expect(await t.run((ctx) => ctx.db.query("citizens").collect())).toHaveLength(2);
});

test("a number no citizen has gets the same answer and no text", async () => {
  const t = world();
  const a = await andy(t);
  await join(t, a, "bea", BEA);
  const before = twilio.calls.length;
  const known = await t.action(api.phone.start, { number: BEA, purpose: "signIn" });
  expect(twilio.calls.length).toBe(before + 1);
  const unknown = await t.action(api.phone.start, { number: CAL, purpose: "signIn" });
  expect(unknown).toEqual(known);
  expect(twilio.calls.length).toBe(before + 1);
  // Typing a code for it answers as a wrong code would, and still reaches no one.
  expect(await refused(t.action(api.phone.finish, { number: CAL, code: "123456" }))).toBe("WRONG_CODE");
  expect(await refused(t.action(api.phone.finish, { number: BEA, code: "000001" }))).toBe("WRONG_CODE");
  expect(twilio.calls.filter((c) => c.to === CAL)).toEqual([]);
});

test("a proven number founds a citizen with the sovereign's welcome gift, once", async () => {
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_charter_not_a_real_key");
  const t = world();
  await andy(t);
  const proof = await prove(t, BEA, "join");
  const result = await t.mutation(api.claim.join, { name: "bea", proof });
  if (result.status !== "complete") throw new Error(result.userError.error);
  const bea = signedIn(t, result.tokens);
  expect(await bea.as.query(api.citizens.whoAmI, {})).toMatchObject({ name: "bea", role: "citizen" });
  expect(await bea.as.query(api.phone.mine, {})).toMatchObject({ set: true });
  expect(await bea.as.query(api.payments.account, {})).toMatchObject({
    balanceMicros: 5_000_000,
    recent: [{ kind: "giftIn", micros: 5_000_000 }],
    treasuryCents: 0,
    reserveCents: 0,
  });
  const events = await t.run((ctx) => ctx.db.query("events").collect());
  expect(events.slice(-3)).toMatchObject([
    { kind: "citizen.founded", visibility: "public", payload: { name: "bea" } },
    { kind: "welcome.gift", visibility: "private", payload: { citizen: bea.id, funding: "sovereign", number: 1, micros: 5_000_000 } },
    { kind: "citizen.phone.set", visibility: "private" },
  ]);
  expect(replayBalances(events).get(bea.id)).toBe(5_000_000);
  expect((await bea.as.query(api.billing.transactions, {}))?.rows).toMatchObject([{ kind: "giftIn", who: "the sovereign", micros: 5_000_000 }]);
  await expect(
    t.mutation(internal.log.append, {
      reality: "main",
      author: { kind: "system", name: "registrar" },
      kind: "welcome.gift",
      visibility: "private",
      payload: { citizen: bea.id, funding: "sovereign", number: 2, mode: "sandbox", micros: 5_000_000, memo: "Welcome gift" },
    }),
  ).rejects.toThrow(/BAD_PAYLOAD/);
  expect(await t.mutation(api.claim.join, { name: "cal", proof })).toEqual({ status: "error", userError: { error: "PHONE_UNPROVEN" } });
  const again = await prove(t, BEA, "join");
  expect(await t.mutation(api.claim.join, { name: "cal", proof: again })).toEqual({ status: "error", userError: { error: "NUMBER_TAKEN" } });
  expect(await t.query(api.citizens.population, {})).toBe(2);
});

test("the 500th welcome gift lands and the 501st person still joins", async () => {
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_charter_not_a_real_key");
  const t = world();
  // Start at the last gift before the final place, without making hundreds of sessions.
  await t.run(async (ctx) => {
    const at = Date.now();
    const citizen = await ctx.db.insert("citizens", { name: "kai", role: "citizen", foundedAt: at });
    await ctx.db.insert("events", {
      reality: "main", seq: 1, at, author: { kind: "system", name: "registrar" }, kind: "welcome.gift",
      payload: { citizen, funding: "sovereign", number: 499, mode: "sandbox", micros: 5_000_000, memo: "Welcome gift" },
      visibility: "private", law: "LAWS/civil/citizenship.md",
    });
    await ctx.db.insert("clock", { reality: "main", seq: 1, genesisAt: at, lastAt: at });
  });
  for (const [name, number, balanceMicros] of [["bea", BEA, 5_000_000], ["cal", CAL, 0]] as const) {
    const result = await t.mutation(api.claim.join, { name, proof: await prove(t, number, "join") });
    if (result.status !== "complete") throw new Error(result.userError.error);
    const { as, id } = signedIn(t, result.tokens);
    expect(await as.query(api.payments.account, {})).toMatchObject({ name, balanceMicros });
    if (name === "cal") {
      await expect(t.mutation(internal.log.append, {
        reality: "main", author: { kind: "system", name: "registrar" }, kind: "welcome.gift", visibility: "private",
        payload: { citizen: id, funding: "sovereign", number: 501, mode: "sandbox", micros: 5_000_000 },
      })).rejects.toThrow(/NO_GIFT/);
    }
  }
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_live_charter_not_a_real_key");
  const live = await t.mutation(api.claim.join, { name: "dee", proof: await prove(t, "+18085550146", "join") });
  if (live.status !== "complete") throw new Error(live.userError.error);
  expect(await signedIn(t, live.tokens).as.query(api.payments.account, {})).toMatchObject({ mode: "live", balanceMicros: 5_000_000 });

  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_charter_not_a_real_key");
  const back = await t.mutation(api.claim.join, { name: "eve", proof: await prove(t, "+18085550147", "join") });
  if (back.status !== "complete") throw new Error(back.userError.error);
  expect(await signedIn(t, back.tokens).as.query(api.payments.account, {})).toMatchObject({ mode: "sandbox", balanceMicros: 0 });
  const events = await t.run((ctx) => ctx.db.query("events").collect());
  expect(events.filter((e) => e.kind === "welcome.gift")).toMatchObject([
    { payload: { mode: "sandbox", number: 499 } },
    { payload: { mode: "sandbox", number: 500 } },
    { payload: { mode: "live", number: 1 } },
  ]);
});

test("closed books pause open joins before a text or a founding and leave a live proof usable", async () => {
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_charter_not_a_real_key");
  const t = world();
  const proof = await prove(t, BEA, "join");
  vi.stubEnv("STRIPE_SECRET_KEY", undefined);
  expect(await refused(t.action(api.phone.start, { number: CAL, purpose: "join" }))).toBe("CLOSED");
  expect(twilio.sends()).toHaveLength(1);
  expect(await t.mutation(api.claim.join, { name: "bea", proof })).toEqual({ status: "error", userError: { error: "CLOSED" } });
  expect(await t.query(api.citizens.population, {})).toBe(0);
  expect(await t.run((ctx) => ctx.db.query("events").first())).toBeNull();
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_charter_not_a_real_key");
  expect((await t.mutation(api.claim.join, { name: "bea", proof })).status).toBe("complete");
});

test("an invitation gives its own gift and leaves the first welcome gift for the next person", async () => {
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_charter_not_a_real_key");
  const t = world();
  const a = await andy(t);
  const { code } = await a.as.mutation(api.invites.make, { giftUsd: 12 });
  const joined = await t.mutation(api.claim.redeemInvite, { code, name: "bea", proof: await prove(t, BEA, "join", code) });
  if (joined.status !== "complete") throw new Error(joined.userError.error);
  expect(await signedIn(t, joined.tokens).as.query(api.payments.account, {})).toMatchObject({ balanceMicros: 12_000_000 });
  const next = await t.mutation(api.claim.join, { name: "cal", proof: await prove(t, CAL, "join") });
  if (next.status !== "complete") throw new Error(next.userError.error);
  const events = await t.run((ctx) => ctx.db.query("events").collect());
  expect(events.filter((e) => e.kind === "welcome.gift")).toMatchObject([{ payload: { number: 1, citizen: next.tokens.userId } }]);
});

test("name refusals count against the proven number even with a fresh proof", async () => {
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_charter_not_a_real_key");
  const t = world();
  const a = await andy(t);
  await join(t, a, "bea", BEA);
  const proof = await prove(t, CAL, "join");
  for (const [name, error] of [["Bad", "BAD_NAME"], ["andy", "NAME_RESERVED"], ["steward", "NAME_RESERVED"], ["bea", "NAME_TAKEN"]] as const) {
    expect(await t.mutation(api.claim.join, { name, proof })).toEqual({ status: "error", userError: { error } });
  }
  for (let i = 4; i < 30; i++) await t.mutation(api.claim.join, { name: "bea", proof });
  const fresh = await prove(t, CAL, "join");
  expect(await t.mutation(api.claim.join, { name: "cal", proof: fresh })).toEqual({ status: "error", userError: { error: "SLOW_DOWN" } });
});

test("closing sign-up stops both an open join and its texts, even with a live proof", async () => {
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_charter_not_a_real_key");
  const t = world();
  const proof = await prove(t, BEA, "join");
  const open = law.openSignUp;
  law.openSignUp = false;
  try {
    expect(await refused(t.action(api.phone.start, { number: CAL, purpose: "join" }))).toBe("CLOSED");
    expect(await t.mutation(api.claim.join, { name: "bea", proof })).toEqual({ status: "error", userError: { error: "CLOSED" } });
  } finally {
    law.openSignUp = open;
  }
  textsOff();
  expect(await t.mutation(api.claim.join, { name: "bea", proof })).toEqual({ status: "error", userError: { error: "NO_TEXTS" } });
  expect(await t.query(api.citizens.population, {})).toBe(0);
});

test("the world-wide hourly limit covers join texts with and without invites, and leaves sign-in open", async () => {
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_charter_not_a_real_key");
  const t = world();
  const a = await andy(t);
  const { code } = await a.as.mutation(api.invites.make, {});
  await t.run(async (ctx) => {
    const at = Date.now() - 60_000;
    for (let i = 0; i < law.joinTextsPerHour - 2; i++) {
      await ctx.db.insert("keyUse", { holder: "joins", kind: "text", n: 1, at, expiresAt: at + 3_600_000 });
    }
  });
  expect(await refused(t.action(api.phone.start, { number: BEA, purpose: "join" }))).toBe("sent");
  expect(await refused(t.action(api.phone.start, { number: CAL, purpose: "join", invite: code }))).toBe("sent");
  expect(await refused(t.action(api.phone.start, { number: "+18085550199", purpose: "join" }))).toBe("SLOW_DOWN");
  expect(await refused(t.action(api.phone.start, { number: BEA, purpose: "join", invite: code }))).toBe("SLOW_DOWN");
  expect(twilio.sends()).toHaveLength(2);
  const proof = await prove(a.as, "+18085550199", "change");
  expect(await refused(a.as.mutation(api.phone.setPhone, { proof }))).toBe("saved");
  expect((await signInByPhone(t, "+18085550199")).status).toBe("complete");
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    vi.setSystemTime(Date.now() + 3_600_000);
    expect(await refused(t.action(api.phone.start, { number: BEA, purpose: "join" }))).toBe("sent");
  } finally {
    vi.useRealTimers();
  }
});

test("a supplied invite must be open before a code goes out", async () => {
  const t = world();
  const a = await andy(t);
  expect(await refused(t.action(api.phone.start, { number: BEA, purpose: "join", invite: "AAAA-BBBB-CCCC-DDDD-EEEE" }))).toBe("INVALID_CODE");
  const { id, code } = await a.as.mutation(api.invites.make, {});
  await a.as.mutation(api.invites.cancel, { id });
  expect(await refused(t.action(api.phone.start, { number: BEA, purpose: "join", invite: code }))).toBe("CODE_CANCELLED");
  // Changing a number needs a signed-in citizen.
  expect(await refused(t.action(api.phone.start, { number: BEA, purpose: "change" }))).toBe("NOT_A_CITIZEN");
  expect(twilio.calls).toEqual([]);
});

test("a wrong code, a code that ran out, and a number that is no number", async () => {
  const t = world();
  const a = await andy(t);
  const { code: invite } = await a.as.mutation(api.invites.make, {});
  expect(await refused(t.action(api.phone.start, { number: "12345", purpose: "join", invite }))).toBe("BAD_NUMBER");
  expect(await refused(t.action(api.phone.start, { number: "+1 808 555 01x3", purpose: "join", invite }))).toBe("BAD_NUMBER");
  // No code was ever texted to this number.
  expect(await refused(t.action(api.phone.finish, { number: BEA, code: "123456" }))).toBe("CODE_EXPIRED");
  expect(await refused(t.action(api.phone.start, { number: BEA, purpose: "join", invite }))).toBe("sent");
  const right = twilio.codeFor(BEA)!;
  expect(await refused(t.action(api.phone.finish, { number: BEA, code: right === "111111" ? "222222" : "111111" }))).toBe("WRONG_CODE");
  expect(await refused(t.action(api.phone.finish, { number: BEA, code: "abc" }))).toBe("WRONG_CODE");
  const proof = await proven(t.action(api.phone.finish, { number: BEA, code: right }));
  expect(proof).toMatch(/^holo_pp_/);
  // Twilio has spent the code: typing it again finds nothing.
  expect(await refused(t.action(api.phone.finish, { number: BEA, code: right }))).toBe("CODE_EXPIRED");
});

test("too many tries of a code wait", async () => {
  const t = world();
  const a = await andy(t);
  const { code: invite } = await a.as.mutation(api.invites.make, {});
  expect(await refused(t.action(api.phone.start, { number: BEA, purpose: "join", invite }))).toBe("sent");
  const wrong = twilio.codeFor(BEA) === "999999" ? "888888" : "999999";
  for (let i = 0; i < 5; i++) expect(await refused(t.action(api.phone.finish, { number: BEA, code: wrong }))).toBe("WRONG_CODE");
  expect(await refused(t.action(api.phone.finish, { number: BEA, code: twilio.codeFor(BEA)! }))).toBe("SLOW_DOWN");
});

test("a proof works once and runs out", async () => {
  const t = world();
  const a = await andy(t);
  await join(t, a, "bea", BEA);
  const proof = await prove(t, BEA, "signIn");
  expect((await t.mutation(api.claim.signInWithPhone, { proof })).status).toBe("complete");
  expect(await t.mutation(api.claim.signInWithPhone, { proof })).toEqual({ status: "error", userError: { error: "PHONE_UNPROVEN" } });
  expect(await t.mutation(api.claim.signInWithPhone, { proof: "holo_pp_made_up" })).toEqual({ status: "error", userError: { error: "PHONE_UNPROVEN" } });

  const late = await prove(t, BEA, "signIn");
  await t.run(async (ctx) => {
    for (const row of await ctx.db.query("phoneProofs").collect()) await ctx.db.patch("phoneProofs", row._id, { expiresAt: Date.now() - 1 });
  });
  expect(await t.mutation(api.claim.signInWithPhone, { proof: late })).toEqual({ status: "error", userError: { error: "PHONE_UNPROVEN" } });
  // The proof is kept only as its keyed hash.
  const rows = await t.run((ctx) => ctx.db.query("phoneProofs").collect());
  expect(JSON.stringify(rows)).not.toContain(late);
});

test("a proof is swept when it runs out", async () => {
  vi.useFakeTimers();
  try {
    const t = world();
    const a = await andy(t);
    const { code: invite } = await a.as.mutation(api.invites.make, {});
    await prove(t, BEA, "join", invite);
    expect(await t.run((ctx) => ctx.db.query("phoneProofs").collect())).toHaveLength(1);
    vi.advanceTimersByTime(11 * 60_000);
    await t.finishInProgressScheduledFunctions();
    expect(await t.run((ctx) => ctx.db.query("phoneProofs").collect())).toHaveLength(0);
  } finally {
    vi.useRealTimers();
  }
});

test("joining with an invite needs a proven number while texts are on, and none while they are off", async () => {
  const t = world();
  const a = await andy(t);
  const { code } = await a.as.mutation(api.invites.make, {});
  expect(await t.query(api.phone.available, {})).toBe(true);
  expect(await t.mutation(api.claim.redeemInvite, { code, name: "bea" })).toEqual({ status: "error", userError: { error: "PHONE_UNPROVEN" } });
  expect(await t.mutation(api.claim.redeemInvite, { code, name: "bea", proof: "holo_pp_made_up" })).toEqual({
    status: "error",
    userError: { error: "PHONE_UNPROVEN" },
  });
  const proof = await prove(t, BEA, "join", code);
  const joined = await t.mutation(api.claim.redeemInvite, { code, name: "bea", proof });
  expect(joined.status).toBe("complete");
  const bea = signedIn(t, (joined as { tokens: { accessToken: string; userId: string } }).tokens);
  expect(await bea.as.query(api.phone.mine, {})).toEqual({ set: true, since: expect.any(Number) });
  // The number is recorded in the same transaction as the founding, right after it.
  const events = await t.run((ctx) => ctx.db.query("events").collect());
  const founded = events.findIndex((e) => e.kind === "citizen.founded" && (e.payload as { name: string }).name === "bea");
  expect(events[founded + 1]).toMatchObject({ kind: "citizen.phone.set", visibility: "private", author: { kind: "citizen", id: bea.id } });

  textsOff();
  expect(await t.query(api.phone.available, {})).toBe(false);
  const { code: two } = await a.as.mutation(api.invites.make, {});
  const cal = await t.mutation(api.claim.redeemInvite, { code: two, name: "cal" });
  expect(cal.status).toBe("complete");
  const calIn = signedIn(t, (cal as { tokens: { accessToken: string; userId: string } }).tokens);
  expect(await calIn.as.query(api.phone.mine, {})).toEqual({ set: false, since: null });
});

test("with texts off, every phone function says so and nothing reaches Twilio", async () => {
  textsOff();
  const t = world();
  const a = await andy(t);
  expect(await refused(t.action(api.phone.start, { number: BEA, purpose: "signIn" }))).toBe("NO_TEXTS");
  expect(await refused(t.action(api.phone.finish, { number: BEA, code: "123456" }))).toBe("NO_TEXTS");
  expect(await refused(a.as.mutation(api.phone.setPhone, { proof: "holo_pp_x" }))).toBe("NO_TEXTS");
  expect(await t.mutation(api.claim.signInWithPhone, { proof: "holo_pp_x" })).toEqual({ status: "error", userError: { error: "NO_TEXTS" } });
  expect(twilio.calls).toEqual([]);
});

test("one number belongs to one citizen, on joining and on setting it", async () => {
  const t = world();
  const a = await andy(t);
  await join(t, a, "bea", BEA);
  const { code } = await a.as.mutation(api.invites.make, {});
  const proof = await prove(t, BEA, "join", code);
  expect(await t.mutation(api.claim.redeemInvite, { code, name: "cal", proof })).toEqual({ status: "error", userError: { error: "NUMBER_TAKEN" } });
  expect(await t.run((ctx) => ctx.db.query("citizens").collect())).toHaveLength(2);

  const andyProof = await prove(a.as, BEA, "change");
  expect(await refused(a.as.mutation(api.phone.setPhone, { proof: andyProof }))).toBe("NUMBER_TAKEN");
  expect(await a.as.query(api.phone.mine, {})).toEqual({ set: false, since: null });
  // The log refuses it too, whoever asks.
  const hash = (await keyedHash("phone", BEA))!;
  await expect(
    t.mutation(internal.log.append, { reality: "main", author: { kind: "citizen", id: a.id }, kind: "citizen.phone.set", payload: { hash }, visibility: "private" }),
  ).rejects.toThrow(/NUMBER_TAKEN/);
  await expect(
    t.mutation(internal.log.append, { reality: "main", author: { kind: "citizen", id: a.id }, kind: "citizen.phone.set", payload: { hash, number: BEA }, visibility: "private" }),
  ).rejects.toThrow(/BAD_PAYLOAD/);
});

test("changing a number replaces it, and the old one signs in no one", async () => {
  const t = world();
  const a = await andy(t);
  const bea = await join(t, a, "bea", BEA);
  const proof = await prove(bea.as, CAL, "change");
  expect(await refused(bea.as.mutation(api.phone.setPhone, { proof }))).toBe("saved");
  expect(await t.run((ctx) => ctx.db.query("phones").collect())).toHaveLength(1);
  expect(await t.run((ctx) => ctx.db.query("events").filter((q) => q.eq(q.field("kind"), "citizen.phone.set")).collect())).toHaveLength(2);

  const before = twilio.sends().length;
  expect(await refused(t.action(api.phone.start, { number: BEA, purpose: "signIn" }))).toBe("sent");
  expect(twilio.sends().length).toBe(before);
  const again = await signInByPhone(t, CAL);
  expect(again.status === "complete" && again.tokens.userId).toBe(bea.id);
  // Andy, who has no number, adds the one bea gave up.
  const andyProof = await prove(a.as, BEA, "change");
  expect(await refused(a.as.mutation(api.phone.setPhone, { proof: andyProof }))).toBe("saved");
  const andyAgain = await signInByPhone(t, BEA);
  expect(andyAgain.status === "complete" && andyAgain.tokens.userId).toBe(a.id);
});

test("a number is texted at most the law's number of codes an hour; an invite or a citizen at most ten", async () => {
  const t = world();
  const a = await andy(t);
  await join(t, a, "bea", BEA);
  // One send was spent joining.
  for (let i = 1; i < law.signInCodesPerNumberPerHour; i++) expect(await refused(t.action(api.phone.start, { number: BEA, purpose: "signIn" }))).toBe("sent");
  expect(await refused(t.action(api.phone.start, { number: BEA, purpose: "signIn" }))).toBe("SLOW_DOWN");
  // A number no citizen has is limited the same way, so the limit tells nothing either.
  for (let i = 0; i < law.signInCodesPerNumberPerHour; i++) expect(await refused(t.action(api.phone.start, { number: CAL, purpose: "signIn" }))).toBe("sent");
  expect(await refused(t.action(api.phone.start, { number: CAL, purpose: "signIn" }))).toBe("SLOW_DOWN");
  // Another number is untouched: no limit is shared by everyone.
  expect(await refused(t.action(api.phone.start, { number: "+18085550199", purpose: "signIn" }))).toBe("sent");

  const { code } = await a.as.mutation(api.invites.make, {});
  for (let i = 0; i < 10; i++) expect(await refused(t.action(api.phone.start, { number: `+1808555${String(1000 + i)}`, purpose: "join", invite: code }))).toBe("sent");
  expect(await refused(t.action(api.phone.start, { number: "+18085552000", purpose: "join", invite: code }))).toBe("SLOW_DOWN");
  for (let i = 0; i < 10; i++) expect(await refused(a.as.action(api.phone.start, { number: `+1808555${String(3000 + i)}`, purpose: "change" }))).toBe("sent");
  expect(await refused(a.as.action(api.phone.start, { number: "+18085554000", purpose: "change" }))).toBe("SLOW_DOWN");
  // The limits keep the number's keyed hash, never the number.
  const rows = JSON.stringify(await t.run((ctx) => ctx.db.query("keyUse").collect()));
  expect(rows).not.toContain("8085550123");
  expect(rows).toContain((await keyedHash("phone", BEA))!);
});

test("a shared code may have texts sent for each person it is good for", async () => {
  const t = world();
  const a = await andy(t);
  const { code } = await a.as.mutation(api.invites.make, { uses: 3 });
  for (let i = 0; i < 30; i++) expect(await refused(t.action(api.phone.start, { number: `+1808556${String(1000 + i)}`, purpose: "join", invite: code }))).toBe("sent");
  expect(await refused(t.action(api.phone.start, { number: "+18085562000", purpose: "join", invite: code }))).toBe("SLOW_DOWN");
});

test("fake numbers never reach Twilio, and their code is 000000", async () => {
  process.env.HOLO_FAKE_TEXTS = "1";
  textsOffExceptFake();
  const t = world();
  const a = await andy(t);
  expect(await t.query(api.phone.available, {})).toBe(true);
  const { code } = await a.as.mutation(api.invites.make, {});
  expect(await refused(t.action(api.phone.start, { number: "5555550101", purpose: "join", invite: code }))).toBe("sent");
  expect(await refused(t.action(api.phone.finish, { number: "+15555550101", code: "123456" }))).toBe("WRONG_CODE");
  const proof = await proven(t.action(api.phone.finish, { number: "+15555550101", code: "000000" }));
  expect((await t.mutation(api.claim.redeemInvite, { code, name: "bea", proof })).status).toBe("complete");
  expect(await refused(t.action(api.phone.start, { number: "+15555550101", purpose: "signIn" }))).toBe("sent");
  const again = await proven(t.action(api.phone.finish, { number: "+15555550101", code: "000000" }));
  expect((await t.mutation(api.claim.signInWithPhone, { proof: again })).status).toBe("complete");
  expect(twilio.calls).toEqual([]);
  // Outside the fictional block, a number still needs Twilio, which is not set up here.
  const { code: other } = await a.as.mutation(api.invites.make, {});
  expect(await refused(t.action(api.phone.start, { number: "+15555550200", purpose: "join", invite: other }))).toBe("TEXT_FAILED");
  expect(twilio.calls).toEqual([]);
});

function textsOffExceptFake() {
  delete process.env.TWILIO_API_KEY_SID;
  delete process.env.TWILIO_API_KEY_SECRET;
  delete process.env.TWILIO_VERIFY_SERVICE_SID;
}

test("the sovereign's recovery code signs in as the named citizen, once", async () => {
  const t = world();
  const a = await andy(t);
  const bea = await join(t, a, "bea", BEA);
  await expect(t.mutation(internal.claim.mintFor, { name: "nobody" })).rejects.toThrow(/NO_SUCH_CITIZEN/);
  const { code } = await t.mutation(internal.claim.mintFor, { name: "bea" });
  expect(code).toMatch(/^[A-Z2-9]{4}(-[A-Z2-9]{4}){4}$/);
  expect(await t.mutation(api.claim.identify, { code })).toBe("claim");
  const result = await t.mutation(api.claim.claim, { code });
  expect(result.status === "complete" && result.tokens.userId).toBe(bea.id);
  expect(await t.mutation(api.claim.claim, { code })).toEqual({ status: "error", userError: { error: "CODE_USED" } });
  expect(await t.run((ctx) => ctx.db.query("citizens").collect())).toHaveLength(2);
  const minted = (await t.run((ctx) => ctx.db.query("events").collect())).filter((e) => e.kind === "claim.minted");
  expect(minted.at(-1)).toMatchObject({ visibility: "private", payload: { citizen: bea.id, name: "bea" } });

  // A recovery code and the founder's claim code do not revoke each other.
  const { code: founder } = await t.mutation(internal.claim.mint, {});
  const { code: recover } = await t.mutation(internal.claim.mintFor, { name: "bea" });
  expect(await t.mutation(api.claim.identify, { code: founder })).toBe("claim");
  expect((await t.mutation(api.claim.claim, { code: recover })).status).toBe("complete");
  const f = await t.mutation(api.claim.claim, { code: founder });
  expect(f.status === "complete" && f.tokens.userId).toBe(a.id);
});

test("the number and its hash appear in no public event and no public query", async () => {
  const t = world();
  const a = await andy(t);
  const bea = await join(t, a, "bea", BEA);
  expect(await refused(bea.as.mutation(api.phone.setPhone, { proof: await prove(bea.as, CAL, "change") }))).toBe("saved");
  expect(await refused(a.as.mutation(api.phone.setPhone, { proof: await prove(a.as, BEA, "change") }))).toBe("saved");
  const secrets = [BEA, CAL, BEA.slice(-4), CAL.slice(-4), (await keyedHash("phone", BEA))!, (await keyedHash("phone", CAL))!];

  // The number itself is nowhere in the database.
  const all = await t.run(async (ctx) => {
    const tables = ["events", "citizens", "phones", "phoneProofs", "keyUse", "invites"] as const;
    return JSON.stringify(await Promise.all(tables.map((name) => ctx.db.query(name).collect())));
  });
  for (const s of [BEA, CAL, "8085550123", "8085550145"]) expect(all).not.toContain(s);

  // No public event carries the number or its hash.
  const events = await t.run((ctx) => ctx.db.query("events").collect());
  const visible = JSON.stringify(events.filter((e) => e.visibility !== "private"));
  for (const s of secrets.slice(4)) expect(visible).not.toContain(s);
  for (const e of events.filter((e) => e.kind === "citizen.phone.set")) expect(e.visibility).toBe("private");

  // Every public query that takes no arguments, as each citizen and as a visitor, plus the log.
  const results: unknown[] = [];
  for (const { file } of serverSources()) {
    if (file.startsWith("authClaim/") || file.includes("config")) continue;
    const mod = (await import(`../../convex/${file}`)) as Record<string, unknown>;
    for (const [name, fn] of Object.entries(mod)) {
      const flags = fn as { isPublic?: boolean; isQuery?: boolean };
      if (typeof fn !== "function" || !flags.isPublic || !flags.isQuery) continue;
      const ref = makeFunctionReference<"query">(`${file.replace(/\.ts$/, "")}:${name}`);
      for (const who of [t, a.as, bea.as]) {
        try {
          results.push(await who.query(ref, {}));
        } catch {
          // Needs arguments; the ones that matter are read below.
        }
      }
    }
  }
  for (const who of [t, a.as, bea.as]) results.push(await who.query(api.log.page, { reality: "main", paginationOpts: { numItems: 100, cursor: null } }));
  const read = JSON.stringify(results);
  expect(read).toContain('"set":true');
  for (const s of secrets) expect(read).not.toContain(s);
});

test("static: phones are written only by kinds.ts; proofs only by phone.ts and claim.ts", () => {
  for (const method of ["insert", "patch", "replace", "delete"] as const) {
    const calls = tableCalls(method).filter((c) => c.table === "phones");
    expect(new Set(calls.map((c) => c.file)), method).toEqual(method === "insert" || method === "patch" ? new Set(["kinds.ts"]) : new Set());
    const proofs = tableCalls(method).filter((c) => c.table === "phoneProofs");
    for (const c of proofs) expect(["phone.ts", "claim.ts"]).toContain(c.file);
  }
});
