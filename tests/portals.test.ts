// @vitest-environment node
import { PerspectiveCamera } from "three";
import { expect, test, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import { LAW } from "../convex/law";
import { checkPlanShape, type Vec3 } from "../src/hooks/plan";
import { checkLanding } from "../src/hooks/portals";
import { type PlacementInput } from "../src/hooks/placement";
import { createPresenceSender } from "../src/world/people/sender";
import { Surfaces } from "../src/world/surfaces";
import { Walker } from "../src/world/walker";
import { sessionIdentity, world } from "./setup";

const farwater: Vec3 = [-160.27, 19, 180.91];
const motion = { radius: 200, period: 1200, phase: 0, yaw: 0, inner: 197, outer: 203, blocked: false };
const deck = (position: Vec3) => ({
  hook: "object.place" as const, position, mesh: "deck", materials: { wood: "m" },
  name: "Ferry", portal: "harbour", walkable: [{ face: 0 }, { face: 1 }],
});
const recipe = [
  { hook: "mesh.fromRecipe", id: "deck", language: "js", source: `
    const m=part("wood"), a=m.vertex([-2,0,2]), b=m.vertex([2,0,2]), c=m.vertex([2,0,-2]), d=m.vertex([-2,0,-2]);
    m.tri(a,b,c); m.tri(a,c,d);` },
  { hook: "material.use", id: "m", starter: "rock" },
];

test("a portal needs explicit marks, a complete survey, dry clearance and a free landing", () => {
  for (const sailing of [{ motion }, { route: { radius: 320, period: 86400, phase: 0, bow: 0 } }]) {
    expect(checkPlanShape({ calls: [...recipe, { ...deck(farwater), ...sailing }] }, LAW.natural.building)
      .refusals.some(r => r.code === "BAD_PORTAL")).toBe(true);
  }
  for (const portal of [null, "", "a_b", "x".repeat(25), 1]) {
    expect(checkPlanShape({ calls: [...recipe, { ...deck(farwater), portal }] }, LAW.natural.building)
      .refusals[0]?.code).toBe("BAD_PORTAL");
  }
  const [x, y, z] = farwater;
  const input: PlacementInput = {
    calls: [deck(farwater)], site: { x, z, radius: 5 }, requireSite: true, meshes: new Map(), materials: new Map(),
    existing: new Map(), handlesTaken: new Set(), protectedThings: LAW.civil.protected,
    authorName: "bea", law: LAW.natural.building, worldRadius: 400,
    caveContext: { pads: [], standing: [], caves: [], present: [], incomplete: true, body: 1.75, beach: 1 },
  };
  const check = (h: number) => checkLanding(input, "harbour", [x, h, z], { min: [x-2,h,z-2], max: [x+2,h,z+2] });
  expect(check(y)).toMatch(/complete/);
  input.caveContext!.incomplete = false;
  expect(check(0)).toMatch(/sea level/);
  input.caveContext!.standing.push({ min: [x-15,-16,z-10], max: [x+15,18.27,z+10] });
  expect(check(1)).toMatch(/headroom/);
  expect(check(y)).toBeUndefined();
});

function scene() {
  const surfaces = new Surfaces();
  const pads = [100, 200].map(x => {
    const a: Vec3 = [x-2,1,2], b: Vec3 = [x+2,1,2], c: Vec3 = [x+2,1,-2], d: Vec3 = [x-2,1,-2];
    return { id: String(x), portal: "maker:portal_harbour", position: [x,1,0] as Vec3, slots: {},
      walkable: [{ face: 0, a, b, c }, { face: 1, a, b: c, c: d }] };
  });
  surfaces.set(pads);
  surfaces.link(pads, []);
  const w = new Walker(new PerspectiveCamera(), LAW.natural.movement, () => -10, undefined, surfaces);
  w.standAt(100, 1.2, 100, 0);
  w.feet.y = 1;
  w.update(0.01);
  return { w, pads, surfaces };
}

test("visitors cross locally, do not bounce, and must walk off and back on", () => {
  const { w, pads, surfaces } = scene();
  w.localTravel = true;
  w.setPad(1, 0);
  w.update(0.1);
  expect(w.support).toBe("200");
  w.setPad(0, 0);
  for (let i = 0; i < 12; i++) w.update(0.25);
  expect(w.support).toBe("200");
  w.setPad(1, 0);
  w.update(0.2);
  w.setPad(-1, 0);
  w.update(0.1);
  expect(w.support).toBe("100");
  surfaces.link([pads[0]!, { ...pads[1]!, portal: "other:portal_harbour" }], []);
  expect(surfaces.links.size).toBe(0);
  surfaces.link(pads.slice(0, 1), []);
  expect(surfaces.links.size).toBe(0);
});

test("a citizen waits for confirmation and continues from the landing without a fresh leave", async () => {
  const { w } = scene();
  const leave = vi.fn(async () => {});
  const send = vi.fn(async () => {});
  const cross = vi.fn(async () => ({ x: 200, y: 1, z: 0 }));
  const sender = createPresenceSender({ leave, send, cross });
  sender.setCitizen(true);
  sender.tick(0, w.feet, 0, w.support);
  await vi.waitFor(() => expect(send).toHaveBeenCalledOnce());
  w.setPad(1, 0);
  w.update(0.2);
  expect(w.crossing?.destination).toBe("200");
  sender.cross(200, w, 0);
  expect(w.support).toBe("100");
  await vi.waitFor(() => expect(w.support).toBe("200"));
  w.update(0.1);
  sender.tick(700, w.feet, 0, w.support);
  expect(leave).toHaveBeenCalledOnce();
  expect(cross).toHaveBeenCalledOnce();
  expect(send).toHaveBeenCalledTimes(2);
  sender.dispose();
});

test("checked builds link across sites; the server charges the approach, fixes the exit and closes a broken pair", { timeout: 90000 }, async () => {
  const t = world();
  const { code } = await t.mutation(internal.claim.mint, {});
  const claim = await t.mutation(api.claim.claim, { code });
  if (claim.status !== "complete") throw Error("claim failed");
  const me = t.withIdentity(sessionIdentity(claim.tokens.accessToken));
  const citizen = (await t.run(ctx => ctx.db.query("citizens").first()))!._id;
  const { id: key } = await t.mutation(internal.agents.mintFor, { citizenName: "andy", name: "Builder" });
  const site = ([x,,z]: Vec3) => t.mutation(internal.sites.claim, { citizen, key, x, z, radius: 5, title: "Deck", etaMinutes: 10 });
  const run = (calls: object[], mode: "check" | "commit") => t.action(internal.buildNode.run, { citizen, key, plan: { calls }, mode });
  async function build(p: Vec3) {
    await site(p);
    const calls = [...recipe, deck(p)];
    const check = await run(calls, "check");
    if (!check.ok) throw Error(JSON.stringify(check.refusals));
    expect(check.draft?.previews["0:Ferry"]?.portal_harbour).toBeTruthy();
    const commit = await run(calls, "commit");
    if (!commit.ok) throw Error(JSON.stringify(commit.refusals));
    return commit.event!.objects[0]!;
  }
  const a = await build([200,1,0]);
  const b = await build(farwater);
  const count = () => t.run(async ctx => (await ctx.db.query("events").collect()).length);
  const before = await count();
  const at = (z: number) => ({ x: 200, y: 1, z });
  const entry = { reality: "main" as const, support: a, heading: 1, position: at(0.79) };
  const trip = { ...entry, crossing: { outside: at(0.81), destination: b } };
  const move = (args: typeof entry & { crossing?: typeof trip.crossing }) => me.mutation(api.presence.move, args);
  await expect(move(trip)).rejects.toThrow(/BAD_POSITION/);
  await move({ ...entry, position: at(1) });
  await expect(move({ ...trip, crossing: { outside: at(0.7), destination: b } })).rejects.toThrow(/BAD_POSITION/);
  await expect(move({ ...trip, crossing: { outside: at(1.9), destination: b } })).rejects.toThrow(/TOO_FAST/);
  await expect(move({ ...trip, crossing: { ...trip.crossing, destination: a } })).rejects.toThrow(/BAD_POSITION/);
  await expect(move({ ...trip, position: { ...at(0.79), y: 2 } })).rejects.toThrow(/BAD_POSITION/);
  await t.run(async ctx => {
    const id = ctx.db.normalizeId("objects", b)!;
    await ctx.db.patch("objects", id, { motion });
  });
  await expect(move(trip)).rejects.toThrow(/BAD_POSITION/);
  await t.run(async ctx => {
    await ctx.db.patch("objects", ctx.db.normalizeId("objects", b)!, { motion: undefined });
    const row = (await ctx.db.query("presence").unique())!;
    const id = ctx.db.normalizeId("objects", a)!;
    const revision = (await ctx.db.get("objects", id))!.updatedBy;
    await ctx.db.patch("presence", row._id, { rider: { id, revision, feet: row.position } });
  });
  const presence = () => t.run(ctx => ctx.db.query("presence").unique());
  expect(await presence()).toHaveProperty("rider");
  await expect(move(trip)).resolves.toMatchObject({ position: { x: farwater[0], y: 19, z: farwater[2] }, heading: 1 });
  expect(await presence()).not.toHaveProperty("rider");
  await expect(move(trip)).rejects.toThrow(/TOO_FAST/);
  expect(await count()).toBe(before);
  await me.mutation(api.presence.leave, {});
  await move({ ...entry, position: at(1) });
  await site(farwater);
  await expect(move(trip)).rejects.toThrow(/BAD_POSITION/);
  expect((await run([...recipe, { ...deck(farwater), portal: "another" }], "check")).ok).toBe(false);
  const remove = [{ hook: "object.remove", object: b }];
  expect((await run(remove, "check")).ok).toBe(true);
  expect((await run(remove, "commit")).ok).toBe(true);
  await expect(move(trip)).rejects.toThrow(/BAD_POSITION/);
});
