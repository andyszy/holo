/**
 * Charter: invites (LAWS/civil/citizenship.md, "Invites"). A citizen whose
 * dues are paid may invite the law's number of people, counted by uses, the
 * sovereign as many as he likes; a code makes one citizen for each use it was
 * made good for, before it runs out; the person who enters it picks a name the
 * law allows; the record says who invited them.
 */
import { afterEach, beforeEach, expect, test } from "vitest";

import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { LAW } from "../../convex/law";
import { sessionIdentity, type World, world } from "../setup";
import { tableCalls } from "./source";

const law = LAW.civil.citizenship;

beforeEach(() => {
  // Dues are read from the books of the deployment's mode: a made-up sandbox key here.
  process.env.STRIPE_SECRET_KEY = "sk_test_charter_not_a_real_key";
});
afterEach(() => {
  delete process.env.STRIPE_SECRET_KEY;
});

async function signIn(t: World, tokens: { accessToken: string; userId: string }) {
  return { id: tokens.userId as Id<"citizens">, as: t.withIdentity(sessionIdentity(tokens.accessToken)) };
}

async function andy(t: World) {
  const { code } = await t.mutation(internal.claim.mint, {});
  const result = await t.mutation(api.claim.claim, { code });
  if (result.status !== "complete") throw new Error("claim failed");
  return await signIn(t, result.tokens);
}

async function redeem(t: World, code: string, name: string) {
  return await t.mutation(api.claim.redeemInvite, { code, name });
}

/** A new citizen by invite, signed in. */
async function join(t: World, code: string, name: string) {
  const result = await redeem(t, code, name);
  if (result.status !== "complete") throw new Error(`redeem failed: ${JSON.stringify(result)}`);
  return await signIn(t, result.tokens);
}

/** Record a month of dues for a citizen, as Stripe's webhook would. */
async function payDues(t: World, citizen: Id<"citizens">) {
  const now = Date.now();
  await t.mutation(internal.log.append, {
    reality: "main",
    author: { kind: "system", name: "stripe" },
    kind: "dues.paid",
    payload: {
      citizen,
      mode: "sandbox",
      amountCents: 100,
      periodStart: now - 1000,
      periodEnd: now + 30 * 86_400_000,
      stripeAt: Math.floor(now / 1000),
      stripe: { eventId: `evt_${citizen}`, invoiceId: "in_1", customerId: "cus_1", subscriptionId: `sub_${citizen}` },
    },
    visibility: "private",
  });
}

/** A paid citizen named `name`, invited by andy. */
async function paidCitizen(t: World, sovereign: Awaited<ReturnType<typeof andy>>, name: string) {
  const { code } = await sovereign.as.mutation(api.invites.make, {});
  const c = await join(t, code, name);
  await payDues(t, c.id);
  // Enough balance to set aside the gifts of every invitation the law allows them (convex/invites.ts).
  await t.mutation(internal.tokens.grant, { name, usd: 500, memo: "for invitation gifts in these tests" });
  return c;
}

test("an invite code has a claim code's shape and is kept only as its keyed hash", async () => {
  const t = world();
  const a = await andy(t);
  const { code } = await a.as.mutation(api.invites.make, {});
  expect(code).toMatch(/^[A-Z2-9]{4}(-[A-Z2-9]{4}){4}$/);
  const rows = await t.run((ctx) => ctx.db.query("invites").collect());
  expect(rows).toHaveLength(1);
  expect(JSON.stringify(rows)).not.toContain(code);
  expect(JSON.stringify(rows)).not.toContain(code.replace(/-/g, ""));
  const events = await t.run((ctx) => ctx.db.query("events").collect());
  expect(JSON.stringify(events)).not.toContain(code.replace(/-/g, ""));
  expect(rows[0]).toMatchObject({ maker: a.id });
  expect(rows[0]!.expiresAt - rows[0]!.madeAt).toBe(law.inviteLifetimeDays * 86_400_000);
});

test("a visitor cannot make or cancel an invite", async () => {
  const t = world();
  await expect(t.mutation(api.invites.make, {})).rejects.toThrow(/NOT_A_CITIZEN/);
  expect(await t.query(api.invites.mine, {})).toBeNull();
});

test("the paid gate: invites come with paid dues", async () => {
  const t = world();
  const a = await andy(t);
  const { code } = await a.as.mutation(api.invites.make, {});
  const bea = await join(t, code, "bea");
  await expect(bea.as.mutation(api.invites.make, {})).rejects.toThrow(/DUES_UNPAID/);
  expect(await bea.as.query(api.invites.mine, {})).toMatchObject({ sovereign: false, paid: false, limit: law.invitesPerPaidCitizen, invites: [] });
  await payDues(t, bea.id);
  expect(await bea.as.query(api.invites.mine, {})).toMatchObject({ paid: true });
  await bea.as.mutation(api.invites.make, {});
  // Dues in the other mode's books do not count.
  process.env.STRIPE_SECRET_KEY = "sk_live_charter_not_a_real_key";
  await expect(bea.as.mutation(api.invites.make, {})).rejects.toThrow(/DUES_UNPAID/);
});

test("a lapsed citizen cannot make invites", async () => {
  const t = world();
  const a = await andy(t);
  const bea = await paidCitizen(t, a, "bea");
  await t.run(async (ctx) => {
    const row = (await ctx.db.query("dues").collect())[0]!;
    await ctx.db.patch("dues", row._id, { lapsedAt: Date.now() });
  });
  await expect(bea.as.mutation(api.invites.make, {})).rejects.toThrow(/DUES_UNPAID/);
});

test("the limit counts used and open invites; cancelled and expired unused ones come back", async () => {
  const t = world();
  const a = await andy(t);
  const bea = await paidCitizen(t, a, "bea");
  const made: { id: Id<"invites">; code: string }[] = [];
  for (let i = 0; i < law.invitesPerPaidCitizen; i++) made.push(await bea.as.mutation(api.invites.make, {}));
  await expect(bea.as.mutation(api.invites.make, {})).rejects.toThrow(/NO_INVITES_LEFT/);

  // Cancelling one gives it back.
  await bea.as.mutation(api.invites.cancel, { id: made[0]!.id });
  const again = await bea.as.mutation(api.invites.make, {});
  await expect(bea.as.mutation(api.invites.make, {})).rejects.toThrow(/NO_INVITES_LEFT/);

  // One running out unused gives it back.
  await t.run((ctx) => ctx.db.patch("invites", made[1]!.id, { expiresAt: Date.now() - 1 }));
  await bea.as.mutation(api.invites.make, {});
  await expect(bea.as.mutation(api.invites.make, {})).rejects.toThrow(/NO_INVITES_LEFT/);

  // A used one stays counted, even after it would have run out.
  await join(t, again.code, "cal");
  await expect(bea.as.mutation(api.invites.cancel, { id: again.id })).rejects.toThrow(/CODE_USED/);
  await t.run((ctx) => ctx.db.patch("invites", again.id, { expiresAt: Date.now() - 1 }));
  await expect(bea.as.mutation(api.invites.make, {})).rejects.toThrow(/NO_INVITES_LEFT/);
});

test("the sovereign has no limit and needs no dues", async () => {
  const t = world();
  const a = await andy(t);
  for (let i = 0; i < law.invitesPerPaidCitizen + 3; i++) await a.as.mutation(api.invites.make, {});
  expect(await a.as.query(api.invites.mine, {})).toMatchObject({ sovereign: true, paid: true, limit: null });
  expect((await a.as.query(api.invites.mine, {}))!.invites).toHaveLength(law.invitesPerPaidCitizen + 3);
});

test("the command line makes an invite on the sovereign's behalf, once he exists", async () => {
  const t = world();
  await expect(t.mutation(internal.invites.makeForSovereign, {})).rejects.toThrow(/NO_SOVEREIGN/);
  const a = await andy(t);
  const { code } = await t.mutation(internal.invites.makeForSovereign, {});
  const bea = await join(t, code, "bea");
  expect(await bea.as.query(api.citizens.whoAmI, {})).toMatchObject({ name: "bea", role: "citizen" });
  const row = await t.run((ctx) => ctx.db.query("citizens").withIndex("by_name", (q) => q.eq("name", "bea")).unique());
  expect(row?.invitedBy).toBe(a.id);
});

test("only the maker cancels, and only an open invite", async () => {
  const t = world();
  const a = await andy(t);
  const bea = await paidCitizen(t, a, "bea");
  const mine = await bea.as.mutation(api.invites.make, {});
  await expect(a.as.mutation(api.invites.cancel, { id: mine.id })).rejects.toThrow(/NO_SUCH_INVITE/);
  await bea.as.mutation(api.invites.cancel, { id: mine.id });
  await expect(bea.as.mutation(api.invites.cancel, { id: mine.id })).rejects.toThrow(/CODE_CANCELLED/);
  expect(await redeem(t, mine.code, "dan")).toEqual({ status: "error", userError: { error: "CODE_CANCELLED" } });
});

test("a code works once, and makes a citizen who is signed in on that browser", async () => {
  const t = world();
  const a = await andy(t);
  const { code } = await a.as.mutation(api.invites.make, {});
  expect(await t.mutation(api.claim.identify, { code })).toBe("invite");
  const first = await redeem(t, code.toLowerCase().replace(/-/g, " "), "bea");
  expect(first.status).toBe("complete");
  if (first.status !== "complete") return;
  const bea = await signIn(t, first.tokens);
  expect(await bea.as.query(api.citizens.whoAmI, {})).toMatchObject({ name: "bea", role: "citizen" });
  expect(await redeem(t, code, "cal")).toEqual({ status: "error", userError: { error: "CODE_USED" } });
  expect(await t.mutation(api.claim.identify, { code })).toBe("CODE_USED");
  expect(await t.run((ctx) => ctx.db.query("citizens").collect())).toHaveLength(2);
  expect(await t.query(api.citizens.population, {})).toBe(2);
});

test("a code that has run out makes no one", async () => {
  const t = world();
  const a = await andy(t);
  const { id, code } = await a.as.mutation(api.invites.make, {});
  await t.run((ctx) => ctx.db.patch("invites", id, { expiresAt: Date.now() - 1 }));
  expect(await t.mutation(api.claim.identify, { code })).toBe("CODE_EXPIRED");
  expect(await redeem(t, code, "bea")).toEqual({ status: "error", userError: { error: "CODE_EXPIRED" } });
  await expect(a.as.mutation(api.invites.cancel, { id })).rejects.toThrow(/CODE_EXPIRED/);
  expect(await t.run((ctx) => ctx.db.query("citizens").collect())).toHaveLength(1);
});

test("every name refusal, and none of them spends the code", async () => {
  const t = world();
  const a = await andy(t);
  const { code } = await a.as.mutation(api.invites.make, {});
  const refused = async (name: string) => {
    const r = await redeem(t, code, name);
    return r.status === "error" ? r.userError.error : "complete";
  };
  await join(t, (await a.as.mutation(api.invites.make, {})).code, "bea");

  expect(await refused("x")).toBe("BAD_NAME"); // too short
  expect(await refused("Bea2")).toBe("BAD_NAME"); // capitals
  expect(await refused("2bea")).toBe("BAD_NAME"); // starts with a digit
  expect(await refused("a".repeat(25))).toBe("BAD_NAME"); // too long
  expect(await refused("bea cal")).toBe("BAD_NAME");
  expect(await refused("a".repeat(200))).toBe("BAD_NAME");
  for (const name of law.reservedNames) expect(await refused(name)).toBe("NAME_RESERVED");
  expect(await refused(law.foundingCitizenName)).toBe("NAME_RESERVED");
  expect(await refused("bea")).toBe("NAME_TAKEN");
  expect(await refused("  cal  ")).toBe("complete");
  expect(await t.run((ctx) => ctx.db.query("citizens").withIndex("by_name", (q) => q.eq("name", "cal")).unique())).not.toBeNull();
});

test("an invited citizen never takes the founding name", async () => {
  const t = world();
  const a = await andy(t);
  const { code } = await a.as.mutation(api.invites.make, {});
  // The log itself refuses an invited citizen with the founding name, whatever the caller.
  const row = await t.run((ctx) => ctx.db.query("invites").first());
  await expect(
    t.mutation(internal.log.append, {
      reality: "main",
      author: { kind: "system", name: "registrar" },
      kind: "citizen.founded",
      payload: { name: law.foundingCitizenName, invitedBy: a.id, inviter: "andy", invite: row!._id },
      visibility: "public",
    }),
  ).rejects.toThrow(/NAME_TAKEN|NAME_RESERVED/);
  expect(await redeem(t, code, law.foundingCitizenName)).toEqual({ status: "error", userError: { error: "NAME_RESERVED" } });
});

test("the record: an invited citizen's founding is public and says who invited them; making and cancelling are private", async () => {
  const t = world();
  const a = await andy(t);
  const one = await a.as.mutation(api.invites.make, {});
  const two = await a.as.mutation(api.invites.make, {});
  await a.as.mutation(api.invites.cancel, { id: two.id });
  const bea = await join(t, one.code, "bea");

  const events = await t.run((ctx) => ctx.db.query("events").collect());
  const made = events.filter((e) => e.kind === "invite.made");
  const cancelled = events.filter((e) => e.kind === "invite.cancelled");
  expect(made).toHaveLength(2);
  expect(cancelled).toHaveLength(1);
  for (const e of [...made, ...cancelled]) {
    expect(e.visibility).toBe("private");
    expect(e.author).toEqual({ kind: "citizen", id: a.id });
  }
  const { page } = await t.query(api.log.page, { reality: "main", paginationOpts: { numItems: 50, cursor: null } });
  expect(page.map((e) => e.kind).filter((k) => k.startsWith("invite."))).toEqual([]);
  const founded = page.filter((e) => e.kind === "citizen.founded");
  expect(founded.map((e) => (e.payload as { name: string }).name)).toEqual(["bea", "andy"]);
  expect(founded[0]!.payload).toMatchObject({ name: "bea", invitedBy: a.id, inviter: "andy" });
  expect(founded[0]!.author).toEqual({ kind: "system", name: "registrar" });

  expect(await t.query(api.citizens.list, {})).toEqual([
    { name: "andy", role: "sovereign", foundedAt: expect.any(Number), invitedBy: null },
    { name: "bea", role: "citizen", foundedAt: expect.any(Number), invitedBy: "andy" },
  ]);
  const mine = await a.as.query(api.invites.mine, {});
  expect(mine!.invites.find((i) => i.id === one.id)).toMatchObject({ joined: "bea" });
  expect(mine!.invites.find((i) => i.id === two.id)?.cancelledAt).toEqual(expect.any(Number));
  // Another citizen sees none of andy's invites.
  expect((await bea.as.query(api.invites.mine, {}))!.invites).toEqual([]);
});

test("a citizen cannot be founded with an invite that is not open, or that names the wrong inviter", async () => {
  const t = world();
  const a = await andy(t);
  const bea = await paidCitizen(t, a, "bea");
  const { id } = await a.as.mutation(api.invites.make, {});
  const found = (payload: object) =>
    t.mutation(internal.log.append, { reality: "main", author: { kind: "system", name: "registrar" }, kind: "citizen.founded", payload, visibility: "public" });
  await expect(found({ name: "eve", invitedBy: bea.id, inviter: "bea", invite: id })).rejects.toThrow(/BAD_PAYLOAD/);
  await expect(found({ name: "eve", invitedBy: a.id, inviter: "andy" })).rejects.toThrow(/BAD_PAYLOAD/);
  await a.as.mutation(api.invites.cancel, { id });
  await expect(found({ name: "eve", invitedBy: a.id, inviter: "andy", invite: id })).rejects.toThrow(/CODE_CANCELLED/);
});

test("the founder's claim code still works, and the two kinds of code never stand in for each other", async () => {
  const t = world();
  const { code: claimCode } = await t.mutation(internal.claim.mint, {});
  expect(await t.mutation(api.claim.identify, { code: claimCode })).toBe("claim");
  // A claim code is no invite.
  expect(await redeem(t, claimCode, "bea")).toEqual({ status: "error", userError: { error: "INVALID_CODE" } });
  const claimed = await t.mutation(api.claim.claim, { code: claimCode });
  expect(claimed.status).toBe("complete");
  if (claimed.status !== "complete") return;
  const a = await signIn(t, claimed.tokens);
  expect(await a.as.query(api.citizens.whoAmI, {})).toMatchObject({ name: "andy", role: "sovereign" });
  expect(await t.mutation(api.claim.identify, { code: claimCode })).toBe("CODE_USED");

  // An invite code is no claim code.
  const { code: inviteCode } = await a.as.mutation(api.invites.make, {});
  expect(await t.mutation(api.claim.claim, { code: inviteCode })).toEqual({ status: "error", userError: { error: "INVALID_CODE" } });
  expect(await t.mutation(api.claim.identify, { code: inviteCode })).toBe("invite");

  // A later claim code still signs andy in again, and makes no one new.
  const { code: again } = await t.mutation(internal.claim.mint, {});
  const second = await t.mutation(api.claim.claim, { code: again });
  expect(second.status === "complete" && second.tokens.userId).toBe(a.id);
  expect(await t.run((ctx) => ctx.db.query("citizens").collect())).toHaveLength(1);
});

test("wrong codes shut no one out, and a code's name tries are limited", async () => {
  const t = world();
  const a = await andy(t);
  const { code } = await a.as.mutation(api.invites.make, {});
  for (let i = 0; i < 40; i++) expect(await t.mutation(api.claim.identify, { code: `WRNG-CODE-${String(i).padStart(4, "2")}-AAAA-AAAA` })).toBe("INVALID_CODE");
  // A flood of wrong codes keeps no record and leaves a good code working.
  expect(await t.run((ctx) => ctx.db.query("keyUse").collect())).toHaveLength(0);
  expect(await t.mutation(api.claim.identify, { code })).toBe("invite");

  // Thirty name refusals on one code, then it waits.
  for (let i = 0; i < 30; i++) expect(await redeem(t, code, "admin")).toEqual({ status: "error", userError: { error: "NAME_RESERVED" } });
  expect(await redeem(t, code, "bea")).toEqual({ status: "error", userError: { error: "SLOW_DOWN" } });
});

test("a code good for three admits three people and refuses a fourth", async () => {
  const t = world();
  const a = await andy(t);
  const { id, code } = await a.as.mutation(api.invites.make, { uses: 3 });
  for (const name of ["bea", "cal", "dan"]) {
    expect(await t.mutation(api.claim.identify, { code })).toBe("invite");
    await join(t, code, name);
  }
  expect(await redeem(t, code, "eve")).toEqual({ status: "error", userError: { error: "CODE_USED" } });
  expect(await t.mutation(api.claim.identify, { code })).toBe("CODE_USED");
  await expect(a.as.mutation(api.invites.cancel, { id })).rejects.toThrow(/CODE_USED/);
  const row = (await a.as.query(api.invites.mine, {}))!.invites.find((i) => i.id === id)!;
  expect(row).toMatchObject({ uses: 3, joinedCount: 3, usesLeft: 0, usedAt: expect.any(Number) });
  expect(row.people.map((p) => p.name)).toEqual(["bea", "cal", "dan"]);
  const citizens = await t.query(api.citizens.list, {});
  expect(citizens.filter((c) => c.invitedBy === "andy").map((c) => c.name)).toEqual(["bea", "cal", "dan"]);
});

test("two people racing for a code's last use cannot both join", async () => {
  const t = world();
  const a = await andy(t);
  const { code } = await a.as.mutation(api.invites.make, { uses: 2 });
  await join(t, code, "bea");
  const results = await Promise.all([redeem(t, code, "cal"), redeem(t, code, "dan")]);
  expect(results.filter((r) => r.status === "complete")).toHaveLength(1);
  expect(results.filter((r) => r.status === "error")).toEqual([{ status: "error", userError: { error: "CODE_USED" } }]);
  expect(await t.run((ctx) => ctx.db.query("citizens").collect())).toHaveLength(3);
});

test("the allowance counts uses: a 7-use code leaves room for 3, not 4", async () => {
  const t = world();
  const a = await andy(t);
  const bea = await paidCitizen(t, a, "bea");
  expect(law.invitesPerPaidCitizen).toBe(10);
  await bea.as.mutation(api.invites.make, { uses: 7 });
  expect(await bea.as.query(api.invites.mine, {})).toMatchObject({ limit: 10, left: 3 });
  await expect(bea.as.mutation(api.invites.make, { uses: 4 })).rejects.toThrow(/NO_INVITES_LEFT.*3 invites left/);
  await bea.as.mutation(api.invites.make, { uses: 3 });
  expect(await bea.as.query(api.invites.mine, {})).toMatchObject({ left: 0 });
  await expect(bea.as.mutation(api.invites.make, {})).rejects.toThrow(/NO_INVITES_LEFT.*none of your 10/);
});

test("cancelling a partly used code gives back only the rest and keeps who joined", async () => {
  const t = world();
  const a = await andy(t);
  const bea = await paidCitizen(t, a, "bea");
  const shared = await bea.as.mutation(api.invites.make, { uses: 5 });
  await join(t, shared.code, "cal");
  await join(t, shared.code, "dan");
  expect(await bea.as.query(api.invites.mine, {})).toMatchObject({ left: 5 });
  await bea.as.mutation(api.invites.cancel, { id: shared.id });
  const mine = (await bea.as.query(api.invites.mine, {}))!;
  // Two joined and stay counted; the three left came back.
  expect(mine.left).toBe(8);
  expect(mine.invites[0]).toMatchObject({ uses: 5, joinedCount: 2, usesLeft: 3, cancelledAt: expect.any(Number), usedAt: null });
  expect(mine.invites[0]!.people.map((p) => p.name)).toEqual(["cal", "dan"]);
  expect(await redeem(t, shared.code, "eve")).toEqual({ status: "error", userError: { error: "CODE_CANCELLED" } });
  await expect(bea.as.mutation(api.invites.cancel, { id: shared.id })).rejects.toThrow(/CODE_CANCELLED/);
  expect((await t.run((ctx) => ctx.db.query("citizens").collect())).map((c) => c.name).sort()).toEqual(["andy", "bea", "cal", "dan"]);
});

test("a partly used code that runs out gives back the rest", async () => {
  const t = world();
  const a = await andy(t);
  const bea = await paidCitizen(t, a, "bea");
  const shared = await bea.as.mutation(api.invites.make, { uses: 4 });
  await join(t, shared.code, "cal");
  expect(await bea.as.query(api.invites.mine, {})).toMatchObject({ left: 6 });
  await t.run((ctx) => ctx.db.patch("invites", shared.id, { expiresAt: Date.now() - 1 }));
  expect(await bea.as.query(api.invites.mine, {})).toMatchObject({ left: 9 });
  expect(await redeem(t, shared.code, "dan")).toEqual({ status: "error", userError: { error: "CODE_EXPIRED" } });
});

test("a code is good for a whole number of people from 1 to the law's most", async () => {
  const t = world();
  const a = await andy(t);
  const bea = await paidCitizen(t, a, "bea");
  for (const uses of [0, -1, 1.5, law.inviteCodeMaxUses + 1, Number.NaN]) {
    await expect(a.as.mutation(api.invites.make, { uses })).rejects.toThrow(/BAD_USES/);
    await expect(bea.as.mutation(api.invites.make, { uses })).rejects.toThrow(/BAD_USES/);
  }
  await expect(t.mutation(internal.invites.makeForSovereign, { uses: law.inviteCodeMaxUses + 1 })).rejects.toThrow(/BAD_USES/);
  // The log itself refuses a bad `uses`, whoever writes it.
  await expect(
    t.mutation(internal.log.append, {
      reality: "main",
      author: { kind: "citizen", id: a.id },
      kind: "invite.made",
      payload: { expiresAt: Date.now() + 86_400_000, uses: "3" },
      visibility: "private",
    }),
  ).rejects.toThrow(/BAD_USES/);
  // None of the refusals wrote anything.
  expect(await t.run((ctx) => ctx.db.query("invites").collect())).toHaveLength(1);
  await a.as.mutation(api.invites.make, { uses: law.inviteCodeMaxUses });
});

test("the sovereign can make a code good for ten, from the drawer and the command line", async () => {
  const t = world();
  const a = await andy(t);
  const made = await a.as.mutation(api.invites.make, { uses: 10 });
  await a.as.mutation(api.invites.make, { uses: 10 });
  const { code } = await t.mutation(internal.invites.makeForSovereign, { uses: 10 });
  for (let i = 0; i < 10; i++) await join(t, code, `p${i}x`);
  expect(await redeem(t, code, "late")).toEqual({ status: "error", userError: { error: "CODE_USED" } });
  const mine = (await a.as.query(api.invites.mine, {}))!;
  expect(mine).toMatchObject({ sovereign: true, limit: null, left: null });
  expect(mine.invites.find((i) => i.id === made.id)).toMatchObject({ uses: 10, joinedCount: 0, usesLeft: 10 });
});

test("a row from before shared codes reads as a one-use code", async () => {
  const t = world();
  const a = await andy(t);
  const bea = await paidCitizen(t, a, "bea");
  // Rows in the old shape: no `uses` or `joined`; a used one has `usedAt`/`usedBy`.
  const insertOld = (code: string, used: boolean) =>
    t.run(async (ctx) => {
      const { keyedHash } = await import("../../convex/secrets");
      const { normalizeCode } = await import("../../convex/claim");
      const hash = (await keyedHash("invite-code", normalizeCode(code)))!;
      const made = (await ctx.db.query("events").first())!._id;
      const now = Date.now();
      return await ctx.db.insert("invites", {
        maker: bea.id,
        hash,
        madeAt: now - 1000,
        expiresAt: now + 86_400_000,
        made,
        ...(used ? { usedAt: now - 500, usedBy: a.id } : {}),
      });
    });
  const usedCode = "OLDU-SEDC-ODEA-AAAA-AAAA";
  const freshCode = "OLDF-RESH-CODE-AAAA-AAAA";
  const usedId = await insertOld(usedCode, true);
  const freshId = await insertOld(freshCode, false);

  expect(await t.mutation(api.claim.identify, { code: usedCode })).toBe("CODE_USED");
  expect(await redeem(t, usedCode, "cal")).toEqual({ status: "error", userError: { error: "CODE_USED" } });
  await expect(bea.as.mutation(api.invites.cancel, { id: usedId })).rejects.toThrow(/CODE_USED/);

  let mine = (await bea.as.query(api.invites.mine, {}))!;
  expect(mine.left).toBe(law.invitesPerPaidCitizen - 2);
  expect(mine.invites.find((i) => i.id === usedId)).toMatchObject({ uses: 1, joinedCount: 1, usesLeft: 0, joined: "andy", usedAt: expect.any(Number) });
  expect(mine.invites.find((i) => i.id === freshId)).toMatchObject({ uses: 1, joinedCount: 0, usesLeft: 1, joined: null, usedAt: null, people: [] });

  // The unused old row admits exactly one person.
  expect(await t.mutation(api.claim.identify, { code: freshCode })).toBe("invite");
  await join(t, freshCode, "cal");
  expect(await redeem(t, freshCode, "dan")).toEqual({ status: "error", userError: { error: "CODE_USED" } });
  mine = (await bea.as.query(api.invites.mine, {}))!;
  expect(mine.invites.find((i) => i.id === freshId)).toMatchObject({ joinedCount: 1, usesLeft: 0, joined: "cal" });
  expect(mine.left).toBe(law.invitesPerPaidCitizen - 2);
});

test("a shared code's name tries scale with its uses", async () => {
  const t = world();
  const a = await andy(t);
  const { code } = await a.as.mutation(api.invites.make, { uses: 3 });
  for (let i = 0; i < 90; i++) expect(await redeem(t, code, "admin")).toEqual({ status: "error", userError: { error: "NAME_RESERVED" } });
  expect(await redeem(t, code, "bea")).toEqual({ status: "error", userError: { error: "SLOW_DOWN" } });
});

test("static: the invites table is written only by invites.ts (insert) and kinds.ts (changes)", () => {
  const inserts = tableCalls("insert").filter((c) => c.table === "invites");
  expect(new Set(inserts.map((c) => c.file))).toEqual(new Set(["invites.ts"]));
  for (const method of ["patch", "replace", "delete"] as const) {
    const calls = tableCalls(method).filter((c) => c.table === "invites");
    expect(new Set(calls.map((c) => c.file)), method).toEqual(method === "patch" ? new Set(["kinds.ts"]) : new Set());
  }
});
