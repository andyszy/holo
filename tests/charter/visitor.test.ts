/**
 * Visitors can read and write nothing; ghosts leave no trace. Every public
 * mutation outside sign-in and the visitor count goes through `citizenMutation`,
 * which refuses visitors. The visitor count keeps one row per page in view,
 * holding only a time (LAWS/natural/presence.md).
 */
import { expect, test } from "vitest";

import { api, internal } from "../../convex/_generated/api";
import { world } from "../setup";
import { serverSources } from "./source";

/** Public mutations that sign in or out, and so must accept visitors. */
const SIGN_IN_FILES = new Set(["auth.ts", "claim.ts"]);

/**
 * The visitor count's one row per page in view, holding only a time
 * (LAWS/natural/presence.md). Visitors must reach it; it changes nothing in the world.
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
      "chat.post",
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
      "sites.live",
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
      "visitors.count",
      "visitors.leave",
      "visitors.report",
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
