// @vitest-environment node
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import { CHARTER_TEXT } from "../src/law/library";
import { sessionIdentity, world } from "./setup";

test("the cold Convex acts bundle initializes citizen validators and registers every repair rule", () => {
  // Direct TS imports don't exercise the shared ESM chunk order used by Convex.
  const require = createRequire(import.meta.url);
  const esbuild = createRequire(require.resolve("convex/server")).resolve("esbuild/bin/esbuild");
  const out = mkdtempSync(join(tmpdir(), "holo-acts-"));
  try {
    execFileSync(esbuild, [
      "convex/acts.ts", "convex/citizens.ts", "convex/repairKinds.ts", "convex/kinds.ts", "convex/messages.ts", "convex/chat.ts",
      "--bundle", "--format=esm", "--splitting", "--conditions=convex,module",
      "--out-extension:.js=.mjs", `--outdir=${out}`, "--log-level=error",
    ]);
    execFileSync(process.execPath, ["--input-type=module", "-e", `
      import "./acts.mjs";
      import "./messages.mjs";
      import "./chat.mjs";
      import { KINDS } from "./kinds.mjs";
      import { repairKinds } from "./repairKinds.mjs";
      import assert from "node:assert/strict";
      assert.equal(typeof KINDS["chat.posted"].apply, "function");
      for (const [name, rule] of Object.entries(repairKinds)) assert.equal(KINDS[name], rule);
    `], { cwd: out });
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

const model = "claude-fable-5-2";
const wait = 48 * 3600_000;
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

export async function setup() {
  const t = world();
  const { code } = await t.mutation(internal.claim.mint, {});
  const claimed = await t.mutation(api.claim.claim, { code });
  if (claimed.status !== "complete") throw Error("Claim failed");
  const repairer = t.withIdentity(sessionIdentity(claimed.tokens.accessToken));
  const citizen = (await repairer.query(api.citizens.whoAmI, {}))!.id;
  const invite = await repairer.mutation(api.invites.make, {});
  const joined = await t.mutation(api.claim.redeemInvite, { code: invite.code, name: "bea" });
  if (joined.status !== "complete") throw Error("Invite failed");
  const makerSession = t.withIdentity(sessionIdentity(joined.tokens.accessToken));
  const maker = (await makerSession.query(api.citizens.whoAmI, {}))!.id;
  const { id: key } = await t.mutation(internal.agents.mintFor, { citizenName: "andy", name: "Repairer" });
  const { id: makerKey, key: bearer } = await t.mutation(internal.agents.mintFor, { citizenName: "bea", name: "Maker" });
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  for (const [k, value] of Object.entries({
    HOLO_STEWARD_MODEL: model, HOLO_STEWARD_HELPER_MODEL: model, ANTHROPIC_API_KEY: "test-only",
    HOLO_CHARTER_SHA256: createHash("sha256").update(CHARTER_TEXT).digest("hex"),
  })) vi.stubEnv(k, value);
  let verdict: unknown = { approve: true, reasons: "The original deck and intended use are preserved." };
  const fetch = vi.fn(async () => new Response(JSON.stringify({
    model, stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(verdict) }],
    usage: { input_tokens: 100, output_tokens: 100, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
  })));
  vi.stubGlobal("fetch", fetch);
  const enact = async () => {
    await t.run(async ctx => {
      const at = Date.now();
      const clock = (await ctx.db.query("clock").first())!;
      const seq = clock.seq + 1;
      await ctx.db.patch("clock", clock._id, { seq });
      const event = await ctx.db.insert("events", { kind: "act.enacted", at, reality: "main", seq,
        payload: { number: 14 }, author: { kind: "system", name: "sovereign" }, visibility: "public", law: "LAWS/civil/bills.md" });
      await ctx.db.insert("acts", { reality: "main", number: 1, at, sha: "a".repeat(40), petition: 14, event, petitionEvent: event, pr: 1 });
    });
  };
  const site = (x: number, z: number) => t.mutation(internal.sites.claim, { citizen, key, x, z, radius: 17.5, title: "Deck", etaMinutes: 10 });
  const run = (plan: object, mode: "check" | "commit") => t.action(internal.buildNode.run, { citizen, key, plan, mode });
  const check = async (plan: object) => {
    const result = await run(plan, "check");
    if (!result.ok) throw Error(JSON.stringify(result.refusals));
    return result.draft!.id;
  };
  const file = (reference: string) => t.mutation(internal.repairs.submit, { citizen, key, action: "file", reference, text: "Restore foot support." });
  const contest = (reference: string, action: string) => t.mutation(internal.repairs.submit, {
    citizen: maker, key: makerKey, action, reference, text: "The deck is intentionally closed.",
  });
  return { t, citizen, key, maker, makerSession, makerKey, bearer, fetch, enact, site, run, check, file, contest, decide: (value: unknown) => { verdict = value; } };
}

async function deck(newBuild = false) {
  const s = await setup();
  const { t, maker, makerKey: key } = s;
  if (newBuild) await s.enact();
  const plan = { calls: [
    { hook: "mesh.fromRecipe", id: "deck", language: "js", source: 'const m=part("wood"); m.tri(m.vertex([-2,1,0]),m.vertex([2,1,0]),m.vertex([0,1,-4]));' },
    { hook: "material.use", id: "m", starter: "rock" },
    { hook: "object.place", name: "Deck", position: [200, 0, 0], mesh: "deck", materials: { wood: "m" } },
  ] };
  await t.mutation(internal.sites.claim, { citizen: maker, key, x: 200, z: 0, radius: 10, title: "Deck", etaMinutes: 10 });
  for (const mode of ["check", "commit"] as const) {
    const result = await t.action(internal.buildNode.run, { citizen: maker, key, plan, mode });
    if (!result.ok) throw Error(JSON.stringify(result.refusals));
  }
  const original = (await t.run(ctx => ctx.db.query("objects").first()))!;
  const call = { hook: "object.revise", object: original._id, walkable: [{ face: 0 }] };
  return { ...s, original, call, recipe: plan.calls[0]!, plan: { repair: true, calls: [call] } };
}

test("new work may be marked immediately but even a small addition waits, and replacement is refused", async () => {
  const { t, file, plan, call, recipe, check, run } = await deck(true);
  const id = await file(await check(plan));
  await t.action(internal.repairs.review, { id });
  expect(await t.run(ctx => ctx.db.get("repairs", id))).toMatchObject({ state: "approved" });
  const additive = (source: string) => ({ repair: true, calls: [
    { ...recipe, source }, { hook: "material.use", id: "m", starter: "rock" }, { ...call, mesh: "deck", materials: { wood: "m" } },
  ] });
  const extra = "m.tri(m.vertex([-1,1,-2]),m.vertex([1,1,-2]),m.vertex([0,1,-3]));";
  const addition = await file(await check(additive(recipe.source + extra)));
  const row = (await t.run(ctx => ctx.db.get("repairs", addition)))!;
  expect(row.eligibleAt).toBe((await t.run(ctx => ctx.db.get("events", row.notice)))!.at + wait);
  expect(await run(additive(recipe.source!.replace("[-2,1,0]", "[-1,1,0]") + extra), "check"))
    .toMatchObject({ ok: false, refusals: [{ code: "BAD_REPAIR" }] });
}, 60000);

test("a repair can append a checked patch without the maker's recipe, only on the surveyed version", async () => {
  const { t, original, call, check, run, file, site } = await deck(true);
  const plan = { repair: true, appendToVersion: original.updatedBy, calls: [
    { hook: "mesh.fromRecipe", id: "patch", language: "js", source:
      'const p=part("wood"); p.tri(p.vertex([-2,1,0]),p.vertex([0,1,-4]),p.vertex([-2,1,-4]));' },
    { hook: "material.use", id: "m", starter: "rock" },
    { ...call, mesh: "patch", materials: { wood: "m" }, walkable: [{ face: 0 }, { face: 1 }] },
  ] };
  expect(await run({ ...plan, appendToVersion: "old" }, "check")).toMatchObject({ ok: false, refusals: [{ code: "STALE_REPAIR" }] });
  expect(await run({ ...plan, repair: false }, "check")).toMatchObject({ ok: false, refusals: [{ code: "BAD_REPAIR" }] });
  const id = await file(await check(plan));
  const row = (await t.run(ctx => ctx.db.get("repairs", id)))!;
  expect(row.eligibleAt).toBe((await t.run(ctx => ctx.db.get("events", row.notice)))!.at + wait);
  await site(200, 0);
  expect(await run(plan, "commit")).toMatchObject({ ok: false });
  vi.setSystemTime(row.eligibleAt + 1);
  await t.action(internal.repairs.review, { id });
  await site(200, 0);
  await check(plan);
  expect(await run(plan, "commit")).toMatchObject({ ok: true });
  expect(await t.run(ctx => ctx.db.get("objects", original._id))).toMatchObject({
    owner: original.owner, mesh: { triangles: 2, slots: ["wood"] }, feature: { faces: [{ face: 0 }, { face: 1 }] },
  });
}, 60000);

test("notice, contested hearing, fresh commit and appeal preserve the maker and reverse by new event", async () => {
  const { t, original, run, check, plan: base, call, file, enact, makerSession, site, fetch, decide, citizen, bearer } = await deck();
  const plan = { ...base, agent: { model: "Deck Builder", harness: "Test CLI" } };
  expect(await run(plan, "check")).toMatchObject({ ok: false });
  await enact();
  expect(await run({ calls: [call] }, "check")).toMatchObject({ ok: false });
  const survey = await check({ ...plan, calls: [{ ...call, walkable: [] }] });
  expect((await t.query(internal.builds.draftFor, { id: survey, citizen }))?.objects[0]?.meshUrl).toBeTruthy();
  await expect(file(survey)).rejects.toThrow(/BAD_REPAIR/);
  expect(await run({ ...plan, calls: [{ ...call, position: [0, 0, 0] }] }, "check")).toMatchObject({ ok: false });
  const draft = await check(plan);
  const id = await file(draft);
  expect(await file(draft)).toBe(id);
  const read = () => t.run(ctx => ctx.db.get("repairs", id));
  const live = () => t.run(ctx => ctx.db.get("objects", original._id));
  const notice = (await read())!.notice;
  const start = (await t.run(ctx => ctx.db.get("events", notice)))!.at;
  expect(await read()).toMatchObject({ eligibleAt: start + wait, state: "pending" });
  const summary = { id, name: "Deck", by: "andy", to: "bea", eligibleAt: start + wait };
  expect(await (await t.fetch("/api/v1/repairs")).json()).toMatchObject({ page: [{ ...summary, canObject: false }] });
  expect(await (await t.fetch("/api/v1/repairs?mine", { headers: { authorization: `Bearer ${bearer}` } })).json())
    .toMatchObject({ page: [{ ...summary, canObject: true, canAppeal: false }] });
  expect(await (await t.fetch(`/api/v1/repairs?id=${id}`)).json()).toMatchObject({ filing: { version: original.updatedBy, delay: wait } });
  await expect(t.mutation(api.repairs.contest, { reference: id, action: "object", text: "No" })).rejects.toThrow(/NOT_A_CITIZEN/);
  const inbox = async () => (await makerSession.query(api.citizens.whoAmI, {}))?.repairNotices;
  expect(await inbox()).toMatchObject([{ ...summary, canObject: true, canAppeal: false }]);
  await makerSession.mutation(api.repairs.contest, { reference: id, action: "object", text: "The deck is intentionally closed." });
  expect(await inbox()).toMatchObject([{ state: "hearing", canObject: false }]);
  vi.setSystemTime(start + wait - 1);
  await t.action(internal.repairs.review, { id });
  expect(fetch).not.toHaveBeenCalled();
  vi.setSystemTime(start + wait);
  await check(plan);
  await site(200, 0);
  expect(await run(plan, "commit")).toMatchObject({ ok: false, refusals: [{ code: "NO_APPROVAL" }] });
  await t.action(internal.repairs.review, { id });
  expect(await read()).toMatchObject({ state: "approved" });
  expect(JSON.stringify(fetch.mock.calls)).toContain("intentionally closed");
  expect(await run(plan, "commit")).toMatchObject({ ok: true });
  const applied = (await live())!;
  expect(applied).toMatchObject({ owner: original.owner, createdBy: original.createdBy, feature: { kind: "walkable" } });
  expect(await t.run(ctx => ctx.db.get("events", applied.updatedBy))).toMatchObject({
    kind: "repair.applied", author: { kind: "citizen", id: citizen },
    payload: { by: "andy", agent: { model: "deck-builder", harness: "test-cli" } },
  });
  expect(await inbox()).toMatchObject([{ state: "applied", canAppeal: true, last: applied.updatedBy }]);
  await makerSession.mutation(api.repairs.contest, { reference: id, action: "appeal", text: "Review the intended use again." });
  decide({ approve: false, reasons: "The objection shows this changes the intended use." });
  await t.action(internal.repairs.review, { id });
  expect(await read()).toMatchObject({ state: "reversed" });
  expect(await live()).toEqual({ ...original, updatedBy: (await read())!.last });
  expect(await t.run(ctx => ctx.db.get("events", applied.updatedBy))).not.toBeNull();
  expect(await t.run(ctx => ctx.db.query("stewardMonths").unique())).toMatchObject({ micros: 9600 });
}, 60000);

test("lost calls stay fully reserved until explicit recovery, and replay cannot buy another attempt", async () => {
  const { t, file, check, plan, enact, fetch } = await deck();
  await enact();
  const id = await file(await check(plan));
  vi.setSystemTime(Date.now() + wait + 10);
  const job = (await t.mutation(internal.repairs.claim, { id }))!;
  const retry = () => t.mutation(internal.repairs.retry, { id, last: job.last, reservation: job.reservation });
  await expect(retry()).rejects.toThrow(/BAD_REPAIR/);
  vi.setSystemTime(Date.now() + wait);
  await t.action(internal.repairs.review, { id });
  expect(fetch).not.toHaveBeenCalled();
  await retry();
  await expect(retry()).rejects.toThrow(/BAD_REPAIR/);
  await t.action(internal.repairs.review, { id });
  await t.action(internal.repairs.review, { id });
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(await t.run(ctx => ctx.db.query("stewardMonths").unique())).toMatchObject({ micros: 5_004_800 });
}, 60000);

test("approval on appeal still allows a first objection before landing", async () => {
  const { t, plan, file, enact, contest, decide, check, run, site } = await deck();
  await enact();
  const id = await file(await check(plan));
  vi.setSystemTime(Date.now() + wait + 10);
  decide({ approve: false, reasons: "The evidence is incomplete." });
  await t.action(internal.repairs.review, { id });
  await contest(id, "appeal");
  decide({ approve: true, reasons: "The appeal shows the intended use." });
  await t.action(internal.repairs.review, { id });
  expect(await t.run(ctx => ctx.db.get("repairs", id))).toMatchObject({ state: "approved" });
  await contest(id, "object");
  await check(plan);
  await site(200, 0);
  expect(await run(plan, "commit")).toMatchObject({ ok: false, refusals: [{ code: "NO_APPROVAL" }] });
  await expect(contest(id, "appeal")).rejects.toThrow(/BAD_REPAIR/);
}, 60000);

test("a landed maker revision closes a pending notice without rewriting the filing", async () => {
  const { t, original, maker, makerKey, makerSession, check, plan, file, enact } = await deck();
  await enact();
  const id = await file(await check(plan));
  const record = async () => (await t.fetch(`/api/v1/repairs?id=${id}`)).json();
  await t.run(ctx => ctx.db.patch("objects", original._id, { hiddenBy: original.updatedBy }));
  expect(await record()).not.toHaveProperty("supersededByMaker");
  await t.run(ctx => ctx.db.patch("objects", original._id, { hiddenBy: undefined }));
  expect(await record()).toMatchObject({ current: true });
  await t.mutation(internal.sites.claim, { citizen: maker, key: makerKey, x: 200, z: 0, radius: 10, title: "Deck", etaMinutes: 10 });
  for (const mode of ["check", "commit"] as const) {
    const result = await t.action(internal.buildNode.run, { citizen: maker, key: makerKey, mode,
      plan: { calls: [{ hook: "object.revise", object: original._id, name: "New deck" }] } });
    expect(result.ok).toBe(true);
    if (mode === "check") expect(await record()).toMatchObject({ current: true });
  }
  const closed = { current: false, supersededByMaker: true };
  expect(await record()).toMatchObject({ ...closed, filing: { version: original.updatedBy }, decision: null });
  expect(await (await t.fetch("/api/v1/repairs")).json()).toMatchObject({ page: [closed] });
  expect((await makerSession.query(api.citizens.whoAmI, {}))?.repairNotices)
    .toMatchObject([{ ...closed, canObject: false, canAppeal: false }]);
}, 60000);

test("a changed plan cannot spend an approval, nor can an approved plan overwrite a later edit", async () => {
  const { t, original, plan, call, file, enact, check, run, site } = await deck();
  await enact();
  const id = await file(await check(plan));
  vi.setSystemTime(Date.now() + wait + 10);
  await t.action(internal.repairs.review, { id });
  await site(200, 0);
  const different = { repair: true, calls: [
    { hook: "material.use", id: "m", starter: "rock" }, { ...call, materials: { wood: "m" } },
  ] };
  await check(different);
  expect(await run(different, "commit")).toMatchObject({ ok: false, refusals: [{ code: "NO_APPROVAL" }] });
  await check(plan);
  const row = (await t.run(ctx => ctx.db.get("repairs", id)))!;
  await t.run(ctx => ctx.db.patch("objects", original._id, { updatedBy: row.last }));
  expect(await run(plan, "commit")).toMatchObject({ ok: false, refusals: [{ code: "NOT_CHECKED" }] });
  await check(plan);
  expect(await run(plan, "commit")).toMatchObject({ ok: false, refusals: [{ code: "NO_APPROVAL" }] });
  expect(await t.run(ctx => ctx.db.get("objects", original._id))).toEqual({ ...original, updatedBy: row.last });
}, 60000);

test("an objection invalidates an in-flight decision and a maker revision invalidates the case", async () => {
  const { t, original, check, plan, file, enact, contest, decide, fetch } = await deck();
  await enact();
  const id = await file(await check(plan));
  vi.setSystemTime((await t.run(ctx => ctx.db.get("repairs", id)))!.eligibleAt);
  const claim = (await t.mutation(internal.repairs.claim, { id }))!;
  await contest(id, "object");
  await t.mutation(internal.repairs.finish, {
    id, last: claim.last, reservation: claim.reservation,
    result: { ok: true, value: { approve: true, reasons: "Old decision" }, spent: { model, costMicros: 100, requestId: null } },
  });
  const read = () => t.run(ctx => ctx.db.get("repairs", id));
  expect(await read()).toMatchObject({ state: "hearing" });
  decide({ approve: true, reasons: "" });
  await t.action(internal.repairs.review, { id });
  expect(await read()).toMatchObject({ state: "hearing" });
  vi.setSystemTime(Date.now() + 3 * wait);
  await t.action(internal.repairs.review, { id });
  expect(fetch).toHaveBeenCalledTimes(1);
  const held = (await read())!;
  await t.mutation(internal.repairs.retry, { id, reservation: held.reservation!, last: held.last });
  await t.run(ctx => ctx.db.patch("objects", original._id, { updatedBy: claim.last }));
  vi.setSystemTime(Date.now() + wait);
  await t.action(internal.repairs.review, { id });
  expect(fetch).toHaveBeenCalledTimes(1);
}, 60000);
