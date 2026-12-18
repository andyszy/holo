/**
 * Charter, articles 1.2 and 1.3: a citizen's name and record cannot be erased,
 * and the record of the world is never rewritten. A takedown hides content (a
 * build, an object, a post, a petition's words) and nothing else: it cannot hide that a citizen
 * was founded, any money that came in or went out, or anything else in the
 * record. Tried against an event of every kind that is not content, through
 * both doors a takedown has (the sovereign's command line and the log itself).
 */
import { afterEach, beforeEach, expect, test } from "vitest";

import { api, internal } from "../../convex/_generated/api";
import { KINDS } from "../../convex/kinds";
import { sessionIdentity, world } from "../setup";

const CONTENT = ["build.committed", "object.placed", "object.revised", "chat.posted", "petition.filed"];

beforeEach(() => {
  process.env.STRIPE_SECRET_KEY = "sk_test_charter_not_a_real_key";
});
afterEach(() => {
  delete process.env.STRIPE_SECRET_KEY;
});

test("a takedown can hide content only: never a founding, money, an invite, a number, a code, or a takedown", async () => {
  const t = world();
  const { code } = await t.mutation(internal.claim.mint, {});
  const claimed = await t.mutation(api.claim.claim, { code });
  if (claimed.status !== "complete") throw new Error("claim failed");
  const andy = t.withIdentity(sessionIdentity(claimed.tokens.accessToken));
  const author = { kind: "citizen" as const, id: (await andy.query(api.citizens.whoAmI, {}))!.id };
  const sovereign = { kind: "system" as const, name: "sovereign" as const };
  const steward = { kind: "system" as const, name: "steward" as const };
  const append = (a: typeof author | typeof sovereign | typeof steward, kind: string, payload: unknown, visibility: "public" | "private") =>
    t.mutation(internal.log.append, { reality: "main", author: a, kind, payload, visibility });

  // One event of as many kinds as can be made here, content and not.
  await andy.mutation(api.invites.make, {});
  const invites = await t.run((ctx) => ctx.db.query("invites").collect());
  await andy.mutation(api.invites.cancel, { id: invites[0]!._id });
  await append(author, "citizen.phone.set", { hash: "ab".repeat(32) }, "private");
  await append(sovereign, "payment.received", { source: "subsidy", amountCents: 1000, memo: "seed" }, "public");
  await append(steward, "treasury.spent", { kind: "compute", amountCents: 900, memo: "compute" }, "public");
  await append(steward, "reserve.spent", { kind: "emergency_compute", amountCents: 10, memo: "compute" }, "public");
  await t.mutation(internal.tokens.grant, { name: "andy", usd: 1, memo: "a gift" });
  await t.mutation(internal.tokens.draw, { name: "andy", modelCostMicros: 1, memo: "a build" });
  const now = Date.now();
  const stripe = { kind: "system" as const, name: "stripe" as const };
  const dues = { citizen: author.id, mode: "sandbox", stripeAt: Math.floor(now / 1000) };
  await t.mutation(internal.log.append, {
    reality: "main",
    author: stripe,
    kind: "dues.paid",
    payload: { ...dues, amountCents: 100, periodStart: now - 1000, periodEnd: now + 86_400_000, stripe: { eventId: "evt_1", invoiceId: "in_1", customerId: "cus_1", subscriptionId: "sub_1" } },
    visibility: "private",
  });
  await t.mutation(internal.log.append, {
    reality: "main",
    author: stripe,
    kind: "dues.lapsed",
    payload: { ...dues, stripeAt: dues.stripeAt + 1, reason: "Cancelled.", ended: true, stripe: { eventId: "evt_2", subscriptionId: "sub_1" } },
    visibility: "private",
  });
  await andy.mutation(api.chat.post, { channel: "general", text: "hello" });
  // A petition filed and then withdrawn: the filing is content, the withdrawal is not.
  await andy.mutation(api.petitions.file, { text: "Plant more trees." });
  await andy.mutation(api.petitions.withdraw, { number: 1 });
  // A petition the steward rules on: the filing is content; the ruling is not. A takedown of the
  // petition hides only its author's words and the ruling stays readable (LAWS/civil/steward.md).
  await andy.mutation(api.petitions.file, { text: "Light the harbour." });
  const filed = (await t.run((ctx) => ctx.db.query("petitions").collect())).find((p) => p.number === 2)!;
  await append(
    steward,
    "petition.ruled",
    {
      petition: filed.event,
      number: 2,
      decision: "declined",
      changeKind: null,
      summary: "Declined.",
      reasons: "The harbour has no lights to light.",
      costAndRisk: "None.",
      charterClauses: [],
      lawFiles: [],
      model: "claude-fable-5-2",
      usage: { inputTokens: 1, cacheWrite5mTokens: 0, cacheWrite1hTokens: 0, cacheReadTokens: 0, outputTokens: 1 },
      costMicros: 48,
      requestId: null,
    },
    "public",
  );
  const placed = await append(author, "object.placed", { kind: "lamp", position: { x: 1, y: 0, z: 1 } }, "public");
  await append(author, "object.revised", { object: placed.made, data: { lit: true } }, "public");

  const events = await t.run((ctx) => ctx.db.query("events").collect());
  const notContent = events.filter((e) => !CONTENT.includes(e.kind));
  // Every non-content kind made above, so the test cannot pass by trying nothing.
  expect(new Set(notContent.map((e) => e.kind))).toEqual(
    new Set([
      "claim.minted",
      "citizen.founded",
      "invite.made",
      "invite.cancelled",
      "citizen.phone.set",
      "payment.received",
      "treasury.spent",
      "reserve.spent",
      "dues.paid",
      "dues.lapsed",
      "tokens.granted",
      "tokens.drawn",
      "petition.withdrawn",
      "petition.ruled",
    ]),
  );
  // Kinds not made here: the takedowns themselves (tests/charter/takedown.test.ts), and two that need a Stripe checkout or a recorded payment (refused by the same list of content kinds).
  // Money and invitation kinds made elsewhere (tests/charter/money-rules.test.ts) are not content either.
  expect(Object.keys(KINDS).filter((k) => !CONTENT.includes(k) && !notContent.some((e) => e.kind === k)).sort()).toEqual([
    // Bills and acts (tests/charter/acts.test.ts): a takedown refuses them by the same list of content kinds.
    "act.enacted",
    "act.stalled",
    // A charge for the built-in agent's work is a private draw, not content (tests/builtin-agent.test.ts).
    "agent.billed",
    "bill.closed",
    "bill.drafting",
    "bill.merged",
    "bill.opened",
    "bill.ready",
    "bill.reviewed",
    "check.charged",
    "invite.expired",
    "invite.funded",
    "invite.gift",
    "payment.reversed",
    "repair.appealed",
    "repair.applied",
    "repair.decided",
    "repair.filed",
    "repair.objected",
    "repair.reversed",
    "takedown",
    "takedown.lifted",
    "tokens.purchased",
    "tokens.restated",
    "welcome.gift",
  ]);
  const before = events.length;
  for (const e of notContent) {
    await expect(t.mutation(internal.takedowns.takeDownFor, { target: e._id, reason: "Hide it." }), e.kind).rejects.toThrow(/BAD_TARGET/);
    await expect(andy.mutation(api.takedowns.takeDown, { target: e._id, reason: "Hide it." }), e.kind).rejects.toThrow(/BAD_TARGET/);
    await expect(append(steward, "takedown", { target: e._id, reason: "Hide it." }, "public"), e.kind).rejects.toThrow(/BAD_TARGET/);
  }
  expect((await t.run((ctx) => ctx.db.query("events").collect())).length).toBe(before);

  // Content of each kind made here can come down.
  const content = events.filter((x) => CONTENT.includes(x.kind));
  expect(new Set(content.map((e) => e.kind))).toEqual(new Set(["chat.posted", "object.placed", "object.revised", "petition.filed"]));
  for (const e of content) await t.mutation(internal.takedowns.takeDownFor, { target: e._id, reason: "Down." });
  // The ruled petition's words came down with its filing; its ruling did not.
  const ruled = (await t.query(api.petitions.one, { number: 2 }))!;
  expect(ruled.text).not.toContain("harbour");
  expect(ruled.ruling?.reasons).toBe("The harbour has no lights to light.");
});
