/**
 * Visitors cannot change the world while the operative law keeps them
 * invisible. Every public mutation outside sign-in and the visitor count
 * goes through `citizenMutation`, which refuses visitors. A later law may
 * open only the temporary, anonymous visitor-presence doors below.
 */
import { readFileSync } from "node:fs";

import { expect, test } from "vitest";

import { api, internal } from "../../convex/_generated/api";
import { LAW_TEXTS } from "../../convex/law";
import schema from "../../convex/schema";
import { visitorAvatarsInForce } from "../../convex/visitors";
import { world } from "../setup";
import { serverSources, VISITOR_VISIBILITY_RULE, visitorAvatarsInLaw } from "./source";

/** Public mutations that sign in or out, and so must accept visitors. */
const SIGN_IN_FILES = new Set(["auth.ts", "claim.ts"]);

/**
 * Temporary visitor count, pose and the proclaimed Tidebell exchange.
 * None may append to the permanent record.
 */
const VISITOR_COUNT_FILE = "visitors.ts";

test("static: no public mutation or action bypasses the visitor check", () => {
  for (const { file, code } of serverSources()) {
    if (file.startsWith("authClaim/")) continue; // a component: not reachable from clients
    if (file === "functions.ts") continue; // defines citizenMutation
    if (SIGN_IN_FILES.has(file)) continue;
    if (file === VISITOR_COUNT_FILE) continue;
    expect(code, `${file} defines a raw public mutation`).not.toMatch(/\bmutation\s*\(/);
    expect(code, `${file} imports the raw mutation builder`).not.toMatch(/import\s*{[^}]*\bmutation\b[^}]*}\s*from\s*["']\.\/_generated\/server["']/);
  }
});

test("static: the only raw public actions are the clock's and phone sign-in's; every other public action refuses visitors", () => {
  // functions.ts defines citizenAction, which refuses visitors before its handler runs. phone.ts texts and
  // checks sign-in codes, which visitors must reach to sign in; they write only limits and one-time proofs.
  const withActions = serverSources().filter(({ code }) => /\baction\s*\(/.test(code)).map((s) => s.file);
  expect(withActions).toEqual(["clock.ts", "functions.ts", "phone.ts"]);
  // The citizen-only actions talk to Stripe or the steward: payments.ts starts checkouts, billing.ts reads the card
  // and opens the portal, conversations.ts sends a citizen's message to the steward, and builtinAgent.ts
  // starts, speaks to and ends a citizen's session with the built-in agent.
  const citizenActions = serverSources().filter(({ code }) => /\bcitizenAction\s*\(/.test(code)).map((s) => s.file);
  expect(citizenActions.sort()).toEqual(["billing.ts", "builtinAgent.ts", "conversations.ts", "payments.ts"]);
});

test("static: a client can reach only the expected public functions", async () => {
  const reachable: string[] = [];
  for (const { file } of serverSources()) {
    if (file.startsWith("authClaim/") || file.includes("config")) continue;
    const mod = (await import(`../../convex/${file}`)) as Record<string, unknown>;
    for (const [name, fn] of Object.entries(mod)) {
      if (typeof fn === "function" && (fn as { isPublic?: boolean }).isPublic) reachable.push(`${file.replace(/\.ts$/, "")}.${name}`);
    }
  }
  expect(reachable.sort()).toEqual(
    [
      "agents.list",
      "messages.alert",
      "messages.inbox",
      "messages.thread",
      "messages.change",
      "agents.mint",
      "agents.revoke",
      "beings.atWork",
      "beings.mine",
      "beings.sky",
      "billing.paymentMethod",
      "billing.startCardPortal",
      "billing.transactions",
      "builds.draft",
      "chat.list",
      "chat.mentions",
      "chat.post",
      "chat.readMention",
      "citizens.list",
      "citizens.population",
      "conversations.earlier",
      "conversations.mine",
      "conversations.send",
      "conversations.startNew",
      "office.status",
      "payments.books",
      "petitions.docket",
      "petitions.file",
      "petitions.one",
      "petitions.withdraw",
      "share.find",
      "sites.live",
      "sites.recentRefusals",
      "sites.releaseMine",
      "takedowns.builds",
      "takedowns.putBack",
      "takedowns.takeDown",
      "auth.isAuthenticated",
      "auth.refreshSession",
      "auth.signOut",
      "citizens.whoAmI",
      "claim.claim",
      "claim.identify",
      "claim.join",
      "claim.joinLink",
      "claim.redeemInvite",
      "claim.signInWithPhone",
      "phone.available",
      "phone.finish",
      "phone.mine",
      "phone.setPhone",
      "phone.start",
      "clock.now",
      "clock.state",
      "invites.cancel",
      "invites.make",
      "invites.mine",
      "invites.myGift",
      "invites.reveal",
      "checks.mine",
      "log.page",
      "payments.account",
      "payments.startDuesCheckout",
      "payments.startTokenCheckout",
      "payments.startInviteCheckout",
      "presence.here",
      "presence.leave",
      "presence.move",
      "repairs.contest",
      "repairs.notices",
      "visitors.count",
      "visitors.leave",
      "visitors.report",
      "visitors.here",
      "visitors.move",
      "visitors.playTidebell",
      "visitors.clearPosition",
      "world.objects",
      "world.record",
      // Bills on the docket, and what the review program asks first: both read-only (LAWS/civil/bills.md).
      "acts.reviewGate",
      "bills.forPetition",
      // The built-in agent: availability for anyone, the session for its own citizen only (convex/builtinAgent.ts).
      "builtinAgent.state",
      "builtinAgent.start",
      "builtinAgent.send",
      "builtinAgent.close",
    ].sort(),
  );
});

test("visitor presence is only a temporary public avatar under the operative law", () => {
  const law = readFileSync("LAWS/natural/presence.md", "utf8");
  expect(visitorAvatarsInLaw(VISITOR_VISIBILITY_RULE)).toBe(true);
  expect(visitorAvatarsInLaw(`${VISITOR_VISIBILITY_RULE} A visitor is seen by no one.`)).toBe(false);
  if (law.includes(VISITOR_VISIBILITY_RULE)) {
    expect(law).not.toContain("A visitor is seen by no one.");
    expect(law).not.toContain("No one can see who they are or where they stand.");
  } else {
    expect(law).toContain("A visitor is seen by no one.");
  }
  const tables = schema.tables as Record<string, { validator: { fields: Record<string, unknown> } }>;
  expect(Object.keys(tables.visitorsHere!.validator.fields).sort()).toEqual(["at", "publicId"]);
  expect("visitorPresence" in tables).toBe(true);
  const fields = Object.keys(tables.visitorPresence!.validator.fields);
  expect(fields).not.toContain("citizen");
  expect(fields).not.toContain("session");
  expect(fields).not.toContain("key");
  expect(fields).not.toContain("visitorKey");
  expect(fields).not.toContain("history");
  const source = serverSources().find(({ file }) => file === "visitors.ts")!.code;
  expect(source).not.toMatch(/appendEvent|internal\.log\.append|db\.insert\(\s*["'`]events["'`]/);
});

test("without proclamation, neither old nor proposed law publishes a visitor pose", async () => {
  const t = world();
  const law = LAW_TEXTS["natural/presence.md"];
  if (!law) throw new Error("Missing presence law");
  expect(visitorAvatarsInLaw(law) || law.includes("A visitor is seen by no one.")).toBe(true);
  expect(await t.run((ctx) => visitorAvatarsInForce(ctx))).toBe(false);
  const publicId = "01234567-89ab-cdef-0123-456789abcdef";
  const row = await t.mutation(api.visitors.report, { publicId });
  expect(row).not.toBeNull();
  if (!row) throw new Error("visitor count refused a visitor");
  expect(await t.run((ctx) => ctx.db.get("visitorsHere", row))).toMatchObject({ at: expect.any(Number) });
  expect(Object.keys((await t.run((ctx) => ctx.db.get("visitorsHere", row)))!).sort()).toEqual(["_creationTime", "_id", "at"]);
  await expect(t.mutation(api.visitors.move, { row, position: { x: 0, y: 0, z: 0 }, heading: 0 })).rejects.toThrow(/NOT_ENACTED/);

  // Even an orphaned pose left by an interrupted/rolled-back deployment must not become public.
  await t.run(async (ctx) => {
    await ctx.db.patch("visitorsHere", row, { publicId });
    await ctx.db.insert("visitorPresence", { row, publicId, position: { x: 0, y: 0, z: 0 }, heading: 0, at: Date.now() });
  });
  expect(await t.query(api.visitors.here, { since: 0 })).toEqual([]);
  expect(await t.mutation(api.visitors.report, { row, publicId })).toBe(row);
  expect(await t.run((ctx) => ctx.db.query("visitorPresence").collect())).toEqual([]);
  expect((await t.run((ctx) => ctx.db.get("visitorsHere", row)))!.publicId).toBeUndefined();
  expect(await t.query(api.visitors.count, { since: 0 })).toBe(1);
  expect(await t.run((ctx) => ctx.db.query("events").collect())).toEqual([]);

  const file = "natural/presence.md";
  LAW_TEXTS[file] = VISITOR_VISIBILITY_RULE;
  try {
    expect(await t.run((ctx) => visitorAvatarsInForce(ctx))).toBe(false);
    await expect(t.mutation(api.visitors.move, { row, position: { x: 0, y: 0, z: 0 }, heading: 0 })).rejects.toThrow(/NOT_ENACTED/);
    expect(await t.query(api.visitors.here, { since: 0 })).toEqual([]);
    const another = await t.mutation(api.visitors.report, { publicId });
    if (!another) throw new Error("Visitor count refused a visitor before proclamation");
    expect((await t.run((ctx) => ctx.db.get("visitorsHere", another)))!.publicId).toBeUndefined();
  } finally {
    LAW_TEXTS[file] = law;
  }
});

test("a new law waits for proclamation, and never shows a visit begun before it", async () => {
  const file = "natural/presence.md";
  const original = LAW_TEXTS[file];
  if (!original) throw new Error("Missing presence law");
  LAW_TEXTS[file] = VISITOR_VISIBILITY_RULE;
  try {
    const t = world();
    const old = await t.mutation(api.visitors.report, { publicId: "01234567-89ab-cdef-0123-456789abcdef" });
    if (!old) throw new Error("Visitor count refused a visit");
    expect(await t.run((ctx) => visitorAvatarsInForce(ctx))).toBe(false);
    await expect(t.mutation(api.visitors.move, { row: old, position: { x: 0, y: 0, z: 0 }, heading: 0 })).rejects.toThrow(/NOT_ENACTED/);
    expect(await t.query(api.visitors.here, { since: 0 })).toEqual([]);

    const { id: event } = await t.mutation(internal.log.append, {
      reality: "main",
      author: { kind: "system", name: "steward" },
      kind: "object.placed",
      payload: { kind: "palm", position: { x: 0, y: 0, z: 0 } },
      visibility: "public",
    });
    await t.run((ctx) => ctx.db.insert("acts", {
      reality: "main", number: 1, sha: "a".repeat(40), petition: 10,
      petitionEvent: event, pr: 1, event, at: Date.now(),
    }));
    expect(await t.run((ctx) => visitorAvatarsInForce(ctx))).toBe(true);
    await expect(t.mutation(api.visitors.move, { row: old, position: { x: 0, y: 0, z: 0 }, heading: 0 })).rejects.toThrow(/BAD_VISITOR/);
    const publicId = "fedcba98-7654-3210-fedc-ba9876543210";
    const fresh = await t.mutation(api.visitors.report, { publicId });
    if (!fresh) throw new Error("Visitor count refused a new visit");
    await t.mutation(api.visitors.move, { row: fresh, position: { x: 0, y: 0, z: 0 }, heading: 0 });
    expect(await t.query(api.visitors.here, { since: 0 })).toEqual([
      { publicId, position: { x: 0, y: 0, z: 0 }, heading: 0, at: expect.any(Number) },
    ]);
    expect((await t.run((ctx) => ctx.db.get("visitorsHere", old)))!.publicId).toBeUndefined();
    expect(await t.run((ctx) => ctx.db.query("events").collect())).toHaveLength(1);
    await t.mutation(api.visitors.leave, { row: fresh });
    expect(await t.query(api.visitors.here, { since: 0 })).toEqual([]);
  } finally {
    LAW_TEXTS[file] = original;
  }
});

test("a visitor reads the world and the clock, and every write is refused", async () => {
  const t = world();
  await t.mutation(internal.log.append, {
    reality: "main",
    author: { kind: "system", name: "steward" },
    kind: "object.placed",
    payload: { kind: "palm", position: { x: 0, y: 0, z: 0 } },
    visibility: "public",
  });
  expect(await t.query(api.world.objects, { reality: "main" })).toHaveLength(1);
  expect((await t.query(api.clock.state, { reality: "main" })).dayLengthSeconds).toBeGreaterThan(0);
  expect((await t.action(api.clock.now, {})).serverNow).toBeGreaterThan(0);
  expect(await t.query(api.citizens.whoAmI, {})).toBeNull();

  const before = await t.run(async (ctx) => ({
    events: (await ctx.db.query("events").collect()).length,
    presence: (await ctx.db.query("presence").collect()).length,
  }));
  await expect(t.mutation(api.presence.move, { reality: "main", position: { x: 0, y: 1, z: 0 }, heading: 0 })).rejects.toThrow(
    /NOT_A_CITIZEN/,
  );
  await expect(t.mutation(api.presence.leave, {})).rejects.toThrow(/NOT_A_CITIZEN/);
  expect(await t.mutation(api.claim.claim, { code: "nope" })).toMatchObject({ status: "error" });
  expect(await t.mutation(api.auth.refreshSession, { refreshToken: "forged" })).toEqual({ kind: "noSession" });

  const after = await t.run(async (ctx) => ({
    events: (await ctx.db.query("events").collect()).length,
    presence: (await ctx.db.query("presence").collect()).length,
  }));
  expect(after).toEqual(before);
});
