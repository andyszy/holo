import { expect, test, vi } from "vitest";

import { api, internal } from "../convex/_generated/api";
import { observedBuildSignal } from "../convex/agentDiagnostics";
import { LAW } from "../convex/law";
import { castlePlan } from "../src/app/build/quickstart";
import { checkPlanShape } from "../src/hooks/plan";
import { publicRefusal } from "../src/hooks/refusals";
import { world } from "./setup";

test("the public limit notice distinguishes an oversized cave from a malformed one", () => {
  const notice = (calls: unknown[]) => publicRefusal("check", { calls }, false, checkPlanShape({ calls }, LAW.natural.building).refusals);
  const cells = Array.from({ length: 161 }, (_, i) => [i % 70, -1 - Math.floor(i / 70)]);
  const cave = { hook: "cave.carve", mouth: [-24, 8], floor: 3.5, height: 2.3, cells };
  expect(notice([cave])).toMatchObject({ lead: "Plan check refused in the west", reason: expect.stringContaining("160") });
  expect(notice([{ ...cave, cells: [...cells, null] }])).toBeNull();
  expect(notice([{ hook: "cave.carve", cells }])).toBeNull();
  const walkable = Array.from({ length: 768 }, (_, face) => ({ face }));
  expect(notice(Array.from({ length: 4 }, (_, i) => ({ hook: "object.revise", object: String(i), walkable }))))
    .toMatchObject({ reason: expect.stringContaining("800,000 bytes") });
});

test("the public reason distinguishes protected changes from placement and sand from site overlap", () => {
  const notice = (hook: string, code: string) => publicRefusal("commit", {}, false, [{ call: 0, hook, code, details: { site: "Private" } }]);
  expect(notice("object.remove", "PROTECTED")?.reason).toContain("change or remove");
  expect(notice("object.place", "PROTECTED")?.reason).toContain("keeper");
  expect(notice("object.place", "IN_SITE")).toMatchObject({ file: "civil/sand.md", reason: "Sand: Sand may not stand inside anyone else's live construction site." });
});

test("an oversized recipe explains the refusal unless the plan also references an unknown mesh", () => {
  const plan = castlePlan();
  plan.calls[0]!.source = "x".repeat(LAW.natural.building.maxRecipeSourceBytes + 1);
  const notice = () => publicRefusal("check", plan, true, checkPlanShape(plan, LAW.natural.building).refusals);
  expect(notice()?.reason).toContain("32,768 bytes");
  plan.calls[4]!.mesh = "missing";
  expect(notice()).toBeNull();
});

test("only measured displacement violations are public, and daily counts stay private", () => {
  const invalid = { call: 0, hook: "material.define", code: "UNCLAMPED_DISPLACEMENT" };
  expect(publicRefusal("check", {}, false, [invalid])).toBeNull();
  const measured = { ...invalid, hook: "object.place", law: "LAWS/natural/building.md#max_displacement_fraction", details: { cap: 0.412 } };
  expect(publicRefusal("check", {}, false, [measured])?.reason).toContain("15%");
  const daily = { call: null, hook: null, code: "DAILY_LIMIT", details: { placed: 197, placing: 6 } };
  expect(publicRefusal("commit", {}, false, [daily])?.reason).toBe("Building: A citizen places at most 200 new things a day, across all their keys.");
});

test("diagnostics distinguish observed cave limits, correctable errors and held plans", () => {
  const result = (code: string, hook: string | null, law?: string) =>
    ({ ok: false as const, mode: "check" as const, refusals: [{ call: 0, hook, code, message: "private details", law }], meshes: [] });
  expect(observedBuildSignal(result("TOO_MANY_CAVE_CELLS", "cave.carve"))).toBe("cave_over_160");
  expect(observedBuildSignal(result("BAD_CAVE", "cave.carve"))).toBe("cave_shape");
  expect(observedBuildSignal(result("BAD_CAVE", "cave.carve", "LAWS/natural/building.md"))).toBe("cave_placement");
  expect(observedBuildSignal({ ...result("BAD_CAVE", "cave.carve"), refusals: [{
    call: 0, hook: "cave.carve", code: "BAD_CAVE", message: "The cave exceeds the size limit.",
  }] })).toBe("cave_size_limit");
  expect(observedBuildSignal(result("TOO_MANY_TRIANGLES", "object.place"))).toBe("other_limit");
  expect(observedBuildSignal(result("BAD_REFERENCE", "object.place"))).toBe("other_refusal");
  expect(observedBuildSignal({ ok: false, mode: "check", refusals: [], meshes: [], held: {
    status: 402, code: "NEEDS_BALANCE", message: "private details", details: {},
  } })).toBe("balance_held");
});

test("only fixed aggregate categories persist; old days expire and reads stay bounded", async () => {
  const t = world();
  await t.mutation(internal.agentDiagnostics.record, { stage: "check", signal: "cave_over_160" });
  await t.mutation(internal.agentDiagnostics.record, { stage: "check", signal: "cave_over_160" });
  await t.mutation(internal.agentDiagnostics.record, { stage: "commit", signal: "other_refusal" });
  await expect(t.mutation(internal.agentDiagnostics.record, { stage: "check", signal: "private input" })).rejects.toThrow(/Unknown/);
  await expect(t.query(internal.agentDiagnostics.recent, { days: 91 })).rejects.toThrow(/1 to 90/);
  const rows = await t.query(internal.agentDiagnostics.recent, { days: 1 });
  expect(rows.map(({ day, stage, signal, count }) => ({ day, stage, signal, count }))).toEqual([
    { day: Math.floor(Date.now() / 86_400_000), stage: "check", signal: "cave_over_160", count: 2 },
    { day: Math.floor(Date.now() / 86_400_000), stage: "commit", signal: "other_refusal", count: 1 },
  ]);
  const now = Date.now();
  vi.setSystemTime(now + 91 * 86_400_000);
  try {
    await t.mutation(internal.agentDiagnostics.sweep, {});
    expect(await t.query(internal.agentDiagnostics.recent, { days: 90 })).toEqual([]);
  } finally {
    vi.useRealTimers();
  }
});

test("the HTTP check exposes the 160-cell law and retains only a count", async () => {
  process.env.STRIPE_SECRET_KEY = "sk_test_build_diagnostics_not_real";
  try {
    const t = world();
    const { code } = await t.mutation(internal.claim.mint, {});
    await t.mutation(api.claim.claim, { code });
    await t.run((ctx) => ctx.db.insert("citizens", { name: "test-builder", role: "citizen", foundedAt: Date.now() }));
    const { key } = await t.mutation(internal.agents.mintFor, { citizenName: "test-builder", name: "agent" });
    await t.mutation(internal.tokens.grant, { name: "test-builder", usd: 5, memo: "test credit" });
    const cells = Array.from({ length: 161 }, (_, i) => [i % 70, -1 - Math.floor(i / 70)]);
    const response = await t.fetch("/api/v1/builds/check", {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify({ calls: [{ hook: "cave.carve", mouth: [-14, 8], floor: 3.5, height: 2.3, cells }] }),
    });
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ error: {
      code: "REFUSED", details: { refusals: [{ code: "TOO_MANY_CAVE_CELLS", details: { cells: 161, limit: 160 } }] },
    } });
    const rows = await t.query(internal.agentDiagnostics.recent, { days: 1 });
    expect(rows.map(({ stage, signal, count }) => ({ stage, signal, count }))).toEqual([
      { stage: "check", signal: "cave_over_160", count: 1 },
    ]);
    expect(JSON.stringify(rows)).not.toContain("test-builder");
    expect(JSON.stringify(rows)).not.toContain(key);
  } finally {
    delete process.env.STRIPE_SECRET_KEY;
  }
});

test("steward outcomes count drafts, plain answers and failures without conversation content", async () => {
  const t = world();
  const citizen = await t.run((ctx) => ctx.db.insert("citizens", { name: "private-person", role: "citizen", foundedAt: Date.now() }));
  const conversation = await t.run((ctx) => ctx.db.insert("conversations", { citizen, startedAt: Date.now() }));
  const spent = { model: "test-model", costMicros: 0, requestId: null };
  const answer = (draftPetition: string | null) => ({
    ok: true, spent, value: {
      reply: "private answer", draftPetition, charterClauses: [], lawFiles: [],
    },
  });
  for (const result of [answer("secret draft"), answer(null), { ok: false, code: "API_ERROR", spent: null, worstCaseMicros: null }]) {
    await t.mutation(internal.conversations.finish, { citizen, conversation, message: "private message", result });
  }
  const rows = await t.query(internal.agentDiagnostics.recent, { days: 1 });
  expect(rows.map(({ stage, signal, count }) => ({ stage, signal, count }))).toEqual([
    { stage: "steward", signal: "steward_draft_returned", count: 1 },
    { stage: "steward", signal: "steward_answer_only", count: 1 },
    { stage: "steward", signal: "steward_answer_failed", count: 1 },
  ]);
  expect(JSON.stringify(rows)).not.toMatch(/secret|private|citizen|conversation/);
});

test("agent petition endpoint counts filings and rejections, not inferred offers or consent", async () => {
  const t = world();
  const { code } = await t.mutation(internal.claim.mint, {});
  await t.mutation(api.claim.claim, { code });
  const { key } = await t.mutation(internal.agents.mintFor, { citizenName: "andy", name: "agent" });
  const send = (text: string) => t.fetch("/api/v1/petitions", {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify({ text }),
  });
  expect((await send("Please raise the cave passage limit.")).status).toBe(201);
  expect((await send("")).status).toBe(422);
  const rows = await t.query(internal.agentDiagnostics.recent, { days: 1 });
  expect(rows.map(({ stage, signal, count }) => ({ stage, signal, count }))).toEqual([
    { stage: "petition", signal: "agent_petition_filed", count: 1 },
    { stage: "petition", signal: "agent_petition_rejected", count: 1 },
  ]);
  expect(JSON.stringify(rows)).not.toContain(key);
  expect(JSON.stringify(rows)).not.toContain("Please raise");
});
