// @vitest-environment node
/**
 * Charter: sand (LAWS/civil/sand.md). Anyone may build sand on the beach: a
 * visitor key can commit a legal sand build and nothing else; nothing a visitor
 * does reaches the permanent record; sand washes away; a citizen builds sand
 * under the same limits.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { LAW } from "../../convex/law";
import { keptSandPayload } from "../../convex/kinds";
import { joinCodeFrom } from "../../src/app/claim/links";
import { groundHeight } from "../../src/hooks/terrain";
import { sessionIdentity, type World, world } from "../setup";
import { markChecked } from "./vouch";

const BEACH: [number, number] = [0, -60];
const PLAIN = LAW.civil.sand.needsCitizenship;

const MOUND = `lathe("sand", [[0, 0], [0.6, 0], [0.5, 0.3], [0.3, 0.5], [0, 0.55]], { segments: 24 });`;

function sandPlan(at: [number, number] = BEACH, extra: { calls?: object[]; starter?: string; source?: string } = {}) {
  const [x, z] = at;
  return {
    calls: [
      { hook: "mesh.fromRecipe", id: "mound", language: "js", source: extra.source ?? MOUND },
      { hook: "material.use", id: "s", starter: extra.starter ?? "wet-sand" },
      { hook: "object.place", name: "Sandcastle", mesh: "mound", materials: { sand: "s" }, position: [x, groundHeight(x, z), z] },
      ...(extra.calls ?? []),
    ],
  };
}

async function visitorKey(t: World): Promise<{ key: string; id: Id<"visitorKeys"> }> {
  const { key } = await t.mutation(internal.sand.issueVisitorKey, {});
  const r = await t.query(internal.sand.resolveVisitor, { key });
  return { key, id: r!.visitorKey };
}

const events = (t: World) => t.run(async (ctx) => (await ctx.db.query("events").collect()).length);

describe("visitors", () => {
  test("a visitor key commits a legal sand build; it is not an event, carries no author, and shows as sand", async () => {
    const t = world();
    const { id } = await visitorKey(t);
    await markChecked(t, sandPlan(), { visitorKey: id });
    const r = await t.action(internal.buildNode.run, { visitorKey: id, plan: sandPlan(), mode: "commit" });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.sand?.expiresAt).toBeGreaterThan(Date.now() + 11 * 3_600_000);
    expect(await events(t)).toBe(0);
    const objects = await t.query(api.world.objects, { reality: "main" });
    expect(objects).toHaveLength(1);
    expect(objects[0]).toMatchObject({ sand: true, owner: null, by: "", createdBy: null, name: "Sandcastle" });
    expect(objects[0]!.expiresAt).toBeGreaterThan(Date.now());
    const row = await t.run(async (ctx) => (await ctx.db.query("sandBuilds").collect())[0]);
    expect(Object.keys(row!)).not.toContain("visitorKey");
  });

  test("a visitor key can do nothing else, and every refusal says plainly what citizenship is for", async () => {
    const t = world();
    const { id } = await visitorKey(t);
    const plans = [
      sandPlan(BEACH, { starter: "rock" }),
      sandPlan(BEACH, { calls: [{ hook: "material.define", id: "x", graph: { nodes: {}, out: {} } }] }),
      sandPlan([20, 0]), // up on the hill, not the beach
      sandPlan(BEACH, { calls: [{ hook: "object.remove", object: "anything" }] }),
      sandPlan(BEACH, { source: `lathe("sand", [[0, 0], [2.5, 0], [0, 1]], { segments: 24 });` }), // 5 m across
      { calls: [{ hook: "object.remove", object: "anything" }] },
    ];
    for (const plan of plans) {
      for (const mode of ["check", "commit"] as const) {
        const r = await t.action(internal.buildNode.run, { visitorKey: id, plan, mode });
        expect(r.ok, JSON.stringify(plan).slice(0, 80)).toBe(false);
        if (!r.ok) expect(r.beyondSand).toContain(PLAIN);
      }
    }
    // A plaque is not sand either.
    const plaque = sandPlan();
    (plaque.calls[2] as Record<string, unknown>).plaque = { text: "hi", position: [0, 0.3, 0], width: 0.4, height: 0.1 };
    expect((await t.action(internal.buildNode.run, { visitorKey: id, plan: plaque, mode: "commit" })).ok).toBe(false);
    expect(await events(t)).toBe(0);
    expect(await t.run((ctx) => ctx.db.query("sandBuilds").collect())).toEqual([]);
  }, 30_000);

  test("over HTTP: a visitor key is issued without identity, and refusals name the sand law", async () => {
    const t = world();
    const res = await t.fetch("/api/v1/visitor", { method: "POST" });
    expect(res.status).toBe(201);
    const { key } = (await res.json()) as { key: string };
    expect(key.startsWith("holo_vk_")).toBe(true);
    const stored = await t.run((ctx) => ctx.db.query("visitorKeys").collect());
    expect(JSON.stringify(stored)).not.toContain(key);
    const bad = await t.fetch("/api/v1/builds", { method: "POST", headers: { authorization: `Bearer ${key}` }, body: JSON.stringify(sandPlan(BEACH, { starter: "glass" })) });
    expect(bad.status).toBe(422);
    const body = (await bad.json()) as { error: { message: string; law: string } };
    expect(body.error.law).toMatch(/LAWS\/civil\/sand\.md/);
    expect(JSON.stringify(body)).toContain(PLAIN);
    const site = await t.fetch("/api/v1/sites", { method: "POST", headers: { authorization: `Bearer ${key}` }, body: JSON.stringify({ x: 0, z: -60, radius: 20, title: "castle", etaMinutes: 5 }) });
    expect(site.status).toBe(422);
    expect(((await site.json()) as { error: { beyondSand?: string } }).error.beyondSand).toContain(PLAIN);
    expect(await events(t)).toBe(0);
  });

  test("visitor keys are rate-limited by a per-minute count, and expire", async () => {
    vi.useFakeTimers();
    try {
      const t = world();
      for (let i = 0; i < LAW.civil.sand.visitorKeysPerMinute; i++) await t.mutation(internal.sand.issueVisitorKey, {});
      await expect(t.mutation(internal.sand.issueVisitorKey, {})).rejects.toThrow(/SLOW_DOWN/);
      const counts = await t.run((ctx) => ctx.db.query("visitorKeyMinutes").collect());
      expect(Object.keys(counts[0]!).sort()).toEqual(["_creationTime", "_id", "count", "minute"]);
      vi.advanceTimersByTime(LAW.civil.sand.visitorKeyMinutes * 60_000 + 1000);
      await t.finishAllScheduledFunctions(vi.runAllTimers);
      expect(await t.run((ctx) => ctx.db.query("visitorKeys").collect())).toEqual([]);
      await t.mutation(internal.sand.issueVisitorKey, {}); // a new minute
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("joining from the beach", () => {
  const path = "/api/v1/visitor/join";
  const origin = "https://beach.example.org";
  const request = (t: World, key: string, method: "POST" | "GET") =>
    t.fetch(path, { method, headers: { authorization: `Bearer ${key}` } });

  beforeEach(() => {
    vi.stubEnv("HOLO_SITE_URL", `${origin}/island`);
    vi.stubEnv("HOLO_FAKE_TEXTS", "1");
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_charter_not_a_real_key");
    vi.useFakeTimers({ toFake: ["Date"] });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  async function linkFor(t: World, key: string) {
    const response = await request(t, key, "POST");
    expect(response.status).toBe(201);
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    expect(response.headers.get("cache-control")).toBe("no-store");
    const { join, expiresAt } = (await response.json()) as { join: string; expiresAt: number };
    const code = joinCodeFrom(new URL(join).hash);
    if (!code) throw new Error("Missing join code");
    expect(join).toBe(`${origin}/claim#join=${code}`);
    expect(await t.mutation(api.claim.joinLink, { joinCode: code })).toBe(true);
    return { code, expiresAt };
  }

  async function join(t: World, name: string, number: string, joinCode: string) {
    expect(await t.action(api.phone.start, { number, purpose: "join" })).toEqual({ status: "sent" });
    const result = await t.action(api.phone.finish, { number, code: "000000" });
    if (result.status !== "proven") throw new Error(result.error);
    const joined = await t.mutation(api.claim.join, { name, proof: result.proof, joinCode });
    if (joined.status !== "complete") throw new Error(joined.userError.error);
    return { id: joined.tokens.userId as Id<"citizens">, as: t.withIdentity(sessionIdentity(joined.tokens.accessToken)), linked: joined.linked };
  }

  test("all the key's sand stays with the citizen and the agent picks up one revocable key", async () => {
    const t = world();
    const { key, id } = await visitorKey(t);
    const plan = { ...sandPlan(), agent: { model: "Beach model" } };
    const headers = { authorization: `Bearer ${key}`, "content-type": "application/json", "X-Agent-Name": "Kai" };
    for (const route of ["/api/v1/builds/check", "/api/v1/builds"]) {
      const res = await t.fetch(route, { method: "POST", headers, body: JSON.stringify(plan) });
      expect(res.status, await res.text()).toBe(route.endsWith("check") ? 200 : 201);
    }
    await markChecked(t, sandPlan(), { visitorKey: id });
    expect((await t.action(internal.buildNode.run, { visitorKey: id, plan: sandPlan(), mode: "commit" })).ok).toBe(true);
    const sand = await t.run((ctx) => ctx.db.query("sandBuilds").collect());
    expect(sand).toHaveLength(2);
    const { code, expiresAt } = await linkFor(t, key);
    const row = await t.run((ctx) => ctx.db.get("visitorKeys", id));
    expect(expiresAt).toBe(row?.expiresAt);
    expect(row?.joinHash).toBeTruthy();
    expect(JSON.stringify(row)).not.toContain(code);
    expect(await (await request(t, key, "GET")).json()).toEqual({ status: "waiting" });
    const fast = await request(t, key, "GET");
    expect(fast.status).toBe(429);
    expect(fast.headers.get("retry-after")).toBe("5");
    vi.setSystemTime(Date.now() + 5000);
    expect(await (await request(t, key, "GET")).json()).toEqual({ status: "waiting" });

    const bea = await join(t, "bea", "+15555550101", code);
    expect(bea.linked).toBe(true);
    expect(await bea.as.query(api.agents.list, {})).toEqual([]);
    const spent = await t.run((ctx) => ctx.db.get("visitorKeys", id));
    expect(spent?.joinedBy).toBe(bea.id);
    expect(spent?.joinHash).toBeUndefined();
    expect(await t.mutation(api.claim.joinLink, { joinCode: code })).toBe(false);
    expect(await t.run((ctx) => ctx.db.query("sandBuilds").collect())).toEqual([]);
    const permanent = await t.query(api.world.objects, { reality: "main" });
    expect(permanent).toHaveLength(2);
    for (const [i, old] of sand.entries()) {
      const object = permanent[i]!;
      expect(object).toMatchObject({
        by: "bea", owner: { kind: "citizen", id: bea.id }, name: old.name, sand: false, expiresAt: null,
        position: old.position, rotation: old.rotation, scale: old.scale, materials: old.materials,
      });
      expect(await t.query(api.world.record, { id: object.id })).toMatchObject({ kind: "built", by: "bea", model: old.model ?? null });
    }
    const log = await t.run((ctx) => ctx.db.query("events").collect());
    expect(log.filter((e) => e.kind === "build.committed")).toMatchObject(
      sand.map((s) => ({ author: { kind: "citizen", id: bea.id }, visibility: "public", payload: { keptSand: s._id, objects: [{ mesh: s.mesh }] } })),
    );
    for (const secret of [key, code, id, row!.joinHash!]) expect(JSON.stringify(log)).not.toContain(secret);

    const pickup = await request(t, key, "GET");
    expect(pickup.status).toBe(200);
    expect(pickup.headers.get("cache-control")).toBe("no-store");
    const answer = (await pickup.json()) as { key: string };
    expect(answer).toEqual({ status: "joined", name: "bea", key: expect.stringMatching(/^holo_ak_/), balance: 5 });
    expect(await t.run((ctx) => ctx.db.get("visitorKeys", id))).toBeNull();
    expect((await request(t, key, "GET")).status).toBe(401);
    const keys = await bea.as.query(api.agents.list, {});
    expect(keys).toMatchObject([{ name: "Kai" }]);
    expect(JSON.stringify(await t.run((ctx) => ctx.db.query("agentKeys").collect()))).not.toContain(answer.key);
    expect(await t.query(internal.agents.resolve, { key: answer.key })).toMatchObject({ citizen: bea.id, keyId: keys[0]!.id });
    expect((await t.fetch("/api/v1/person", { headers: { authorization: `Bearer ${answer.key}` } })).status).toBe(200);
    await bea.as.mutation(api.agents.revoke, { id: keys[0]!.id });
    expect(await t.query(internal.agents.resolve, { key: answer.key })).toBeNull();

    vi.setSystemTime(sand[1]!.expiresAt + 1);
    for (const old of sand) {
      await t.mutation(internal.sand.expire, { id: old._id });
      expect(await t.run((ctx) => ctx.db.system.get("_storage", old.mesh.glb))).not.toBeNull();
      expect(await t.run((ctx) => ctx.db.system.get("_storage", old.mesh.source))).not.toBeNull();
    }
    expect((await t.query(api.world.objects, { reality: "main" })).map((o) => o.id)).toEqual(permanent.map((o) => o.id));
  }, 30_000);

  test("a replacement or spent link leaves an ordinary join and the right agent gets the key", async () => {
    const t = world();
    const { key, id } = await visitorKey(t);
    await markChecked(t, sandPlan(), { visitorKey: id });
    await t.action(internal.buildNode.run, { visitorKey: id, plan: sandPlan(), mode: "commit" });
    const first = await linkFor(t, key);
    const second = await linkFor(t, key);
    expect(second.code).not.toBe(first.code);
    expect(await t.mutation(api.claim.joinLink, { joinCode: first.code })).toBe(false);
    const late = await join(t, "late", "+15555550102", first.code);
    expect(late.linked).toBe(false);
    expect(await late.as.query(api.payments.account, {})).toMatchObject({ balanceMicros: 5_000_000 });
    expect(await t.query(api.world.objects, { reality: "main" })).toMatchObject([{ sand: true, owner: null }]);
    const sand = await t.run((ctx) => ctx.db.query("sandBuilds").unique());
    await expect(
      t.mutation(internal.log.append, {
        author: { kind: "citizen", id: late.id },
        kind: "build.committed",
        reality: "main",
        visibility: "public",
        payload: keptSandPayload(sand!),
      }),
    ).rejects.toThrow(/NOT_YOURS/);
    const owner = await join(t, "kai", "+15555550103", second.code);
    expect(owner.linked).toBe(true);
    expect((await join(t, "again", "+15555550104", second.code)).linked).toBe(false);
    expect(await t.query(api.world.objects, { reality: "main" })).toMatchObject([{ by: "kai", sand: false }]);
    expect((await request(t, key, "POST")).status).toBe(401);
    const pickup = (await (await request(t, key, "GET")).json()) as { key: string };
    expect(pickup).toMatchObject({ status: "joined", name: "kai" });
    expect((await request(t, pickup.key, "POST")).status).toBe(403);
    expect(await owner.as.query(api.agents.list, {})).toMatchObject([{ name: "Agent from the beach" }]);
  }, 20_000);

  test("a site claim that arrives after joining, pickup or expiry leaves no reservation", async () => {
    const t = world();
    const { id, key } = await visitorKey(t);
    const claim = (visitorKey: Id<"visitorKeys">) => t.mutation(internal.sites.claim, { visitorKey, auto: true, title: "Castle", etaMinutes: 5 });
    const { code } = await linkFor(t, key);
    expect((await join(t, "bea", "+15555550106", code)).linked).toBe(true);
    await expect(claim(id)).rejects.toThrow(/BAD_KEY/);
    expect((await request(t, key, "GET")).status).toBe(200);
    await expect(claim(id)).rejects.toThrow(/BAD_KEY/);
    const other = await visitorKey(t);
    await t.run((ctx) => ctx.db.patch("visitorKeys", other.id, { expiresAt: Date.now() - 1 }));
    await expect(claim(other.id)).rejects.toThrow(/BAD_KEY/);
    expect(await t.run((ctx) => ctx.db.query("sites").collect())).toEqual([]);
  });

  test("a visitor key and its link run out together even before the scheduled sweep", async () => {
    const t = world();
    const { key } = await visitorKey(t);
    const { code, expiresAt } = await linkFor(t, key);
    vi.setSystemTime(expiresAt);
    for (const method of ["GET", "POST"] as const) {
      const res = await request(t, key, method);
      expect(res.status).toBe(401);
      expect(await res.json()).toMatchObject({ error: { code: "BAD_KEY" } });
    }
    expect(await t.mutation(api.claim.joinLink, { joinCode: code })).toBe(false);
    expect((await join(t, "cal", "+15555550105", code)).linked).toBe(false);
  });

  test("only a visitor key can ask for a link, and only when people can join", async () => {
    const t = world();
    const { key } = await visitorKey(t);
    expect((await t.fetch(path, { method: "OPTIONS" })).status).toBe(204);
    expect((await t.fetch(path, { method: "POST" })).status).toBe(401);
    expect((await request(t, "holo_vk_unknown", "POST")).status).toBe(401);
    const law = LAW.civil.citizenship;
    const open = law.openSignUp;
    try {
      law.openSignUp = false;
      expect(await (await request(t, key, "POST")).json()).toMatchObject({ error: { code: "CLOSED" } });
    } finally {
      law.openSignUp = open;
    }
    vi.stubEnv("STRIPE_SECRET_KEY", undefined);
    expect(await (await request(t, key, "POST")).json()).toMatchObject({ error: { code: "CLOSED" } });
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_charter_not_a_real_key");
    vi.stubEnv("HOLO_FAKE_TEXTS", undefined);
    vi.stubEnv("TWILIO_VERIFY_SERVICE_SID", undefined);
    expect(await (await request(t, key, "POST")).json()).toMatchObject({ error: { code: "NO_TEXTS" } });
  });
});

describe("sand washes away", () => {
  test("after the law's time, and the oldest goes first past the law's number", async () => {
    vi.useFakeTimers();
    try {
      const t = world();
      const { id } = await visitorKey(t);
      await markChecked(t, sandPlan(), { visitorKey: id });
      const r = await t.action(internal.buildNode.run, { visitorKey: id, plan: sandPlan(), mode: "commit" });
      expect(r.ok).toBe(true);
      expect(await t.run((ctx) => ctx.db.query("sandBuilds").collect())).toHaveLength(1);
      vi.advanceTimersByTime(LAW.civil.sand.lifetimeHours * 3_600_000 + 1000);
      await t.finishAllScheduledFunctions(vi.runAllTimers);
      expect(await t.run((ctx) => ctx.db.query("sandBuilds").collect())).toEqual([]);
      expect(await t.run((ctx) => ctx.db.system.query("_storage").collect())).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  }, 20_000);

  test("past the law's number, the oldest washes away", async () => {
    const t = world();
    const mesh = await t.run(async (ctx) => {
      const glb = await ctx.storage.store(new Blob(["x"]));
      const source = await ctx.storage.store(new Blob(["x"]));
      return { glb, source, language: "js" as const, triangles: 10, bytes: 1, min: [0, 0, 0], max: [1, 1, 1], slots: ["sand"] };
    });
    const land = (name: string) =>
      t.mutation(internal.sand.land, { name, position: [0, 1, -60], rotation: [0, 0, 0], scale: 1, mesh, materials: {} });
    for (let i = 0; i < LAW.civil.sand.maxSandBuilds; i++) await t.run((ctx) => ctx.db.insert("sandBuilds", { reality: "main", name: `old ${i}`, position: { x: 0, y: 1, z: -60 }, rotation: [0, 0, 0], scale: 1, mesh, materials: {}, createdAt: i, expiresAt: Date.now() + 1e9 }));
    await land("newest");
    const names = (await t.run((ctx) => ctx.db.query("sandBuilds").collect())).map((r) => r.name);
    expect(names).toHaveLength(LAW.civil.sand.maxSandBuilds);
    expect(names).not.toContain("old 0");
    expect(names).toContain("newest");
  });
});

test("a citizen builds sand under the same limits, also without an event", async () => {
  const t = world();
  const andy = await t.run((ctx) => ctx.db.insert("citizens", { name: "andy", role: "citizen", foundedAt: Date.now() }));
  const dry = { ...sandPlan(BEACH, { starter: "dry-sand" }), sand: true };
  await markChecked(t, dry, { citizen: andy });
  const ok = await t.action(internal.buildNode.run, { citizen: andy, plan: dry, mode: "commit" });
  expect(ok.ok).toBe(true);
  const tooBig = await t.action(internal.buildNode.run, {
    citizen: andy,
    plan: { ...sandPlan(BEACH, { source: `lathe("sand", [[0, 0], [2.5, 0], [0, 1]], { segments: 24 });` }), sand: true },
    mode: "commit",
  });
  expect(tooBig.ok).toBe(false);
  if (!tooBig.ok) {
    expect(tooBig.refusals[0]).toMatchObject({ code: "TOO_BIG", law: "LAWS/civil/sand.md#max_across_meters" });
    expect(tooBig.refusals[0]!.message).not.toContain(PLAIN);
  }
  expect(await events(t)).toBe(0);
});
