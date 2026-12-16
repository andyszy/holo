/**
 * Charter: identity is permanent, and only the founder takes the sovereign's name.
 * Runs the claim flow end to end: mint, claim, reuse, a second citizen, who am I.
 */
import { expect, test } from "vitest";

import { api, internal } from "../../convex/_generated/api";
import { sessionIdentity, world } from "../setup";

async function mint(t: ReturnType<typeof world>) {
  return (await t.mutation(internal.claim.mint, {})).code;
}

test("the claim flow founds andy once, and the code works once", async () => {
  const t = world();
  expect(await t.query(api.citizens.whoAmI, {})).toBeNull(); // signed out: nobody

  const code = await mint(t);
  expect(code).toMatch(/^[A-Z2-9]{4}(-[A-Z2-9]{4}){4}$/);

  const first = await t.mutation(api.claim.claim, { code: code.toLowerCase().replace(/-/g, " ") });
  expect(first.status).toBe("complete");
  if (first.status !== "complete") return;

  const andy = t.withIdentity(sessionIdentity(first.tokens.accessToken));
  const me = await andy.query(api.citizens.whoAmI, {});
  expect(me).toMatchObject({ name: "andy", role: "sovereign" });
  expect(me?.id).toBe(first.tokens.userId);
  expect(await t.query(api.citizens.whoAmI, {})).toBeNull(); // still nobody without the session

  const again = await t.mutation(api.claim.claim, { code });
  expect(again).toEqual({ status: "error", userError: { error: "CODE_USED" } });

  const wrong = await t.mutation(api.claim.claim, { code: "AAAA-BBBB-CCCC-DDDD-EEEE" });
  expect(wrong).toEqual({ status: "error", userError: { error: "INVALID_CODE" } });

  const founded = await t.run(async (ctx) => ctx.db.query("events").filter((q) => q.eq(q.field("kind"), "citizen.founded")).collect());
  expect(founded).toHaveLength(1);
  expect(founded[0]?.author).toEqual({ kind: "system", name: "registrar" });
});

test("a later code signs andy in again and creates no second citizen", async () => {
  const t = world();
  const one = await t.mutation(api.claim.claim, { code: await mint(t) });
  const two = await t.mutation(api.claim.claim, { code: await mint(t) });
  expect(one.status).toBe("complete");
  expect(two.status).toBe("complete");
  if (one.status !== "complete" || two.status !== "complete") return;
  expect(two.tokens.userId).toBe(one.tokens.userId);
  expect(await t.run((ctx) => ctx.db.query("citizens").collect())).toHaveLength(1);
});

test("minting a new code revokes the old one", async () => {
  const t = world();
  const old = await mint(t);
  await mint(t);
  expect(await t.mutation(api.claim.claim, { code: old })).toEqual({ status: "error", userError: { error: "INVALID_CODE" } });
});

test("the registrar may found another citizen without an invite, but names stay taken", async () => {
  const t = world();
  await t.mutation(api.claim.claim, { code: await mint(t) });
  const found = (name: string) =>
    t.mutation(internal.log.append, {
      reality: "main",
      author: { kind: "system", name: "registrar" },
      kind: "citizen.founded",
      payload: { name },
      visibility: "public",
    });
  await found("bob");
  await expect(found("bob")).rejects.toThrow(/NAME_TAKEN/);
  await expect(found("andy")).rejects.toThrow(/NAME_TAKEN/);
  expect(await t.query(api.citizens.list, {})).toMatchObject([
    { name: "andy", role: "sovereign" },
    { name: "bob", role: "citizen", invitedBy: null },
  ]);
});

test("joining before andy claims his name gives no one else his role", async () => {
  const t = world();
  await t.mutation(internal.log.append, {
    reality: "main",
    author: { kind: "system", name: "registrar" },
    kind: "citizen.founded",
    payload: { name: "mallory" },
    visibility: "public",
  });
  await t.mutation(api.claim.claim, { code: await mint(t) });
  expect(await t.query(api.citizens.list, {})).toMatchObject([
    { name: "mallory", role: "citizen" },
    { name: "andy", role: "sovereign" },
  ]);
});

test("a claim without the deployment secret is refused", async () => {
  const t = world();
  const code = await mint(t);
  delete process.env.HOLO_CLAIM_SECRET;
  expect(await t.mutation(api.claim.claim, { code })).toEqual({ status: "error", userError: { error: "INVALID_CODE" } });
});
