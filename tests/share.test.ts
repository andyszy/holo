// @vitest-environment node
/**
 * Share links (LAWS/natural/building.md, "Share links"; LAWS/civil/sand.md):
 * a landed build hands its person a link, a picture and a line to post. The
 * link shows the thing, its citizen, its agent and its model while it stands,
 * and nothing about it once it is removed, taken down or washed away.
 */
import { describe, expect, test, vi } from "vitest";

import { api, internal } from "../convex/_generated/api";
import { keepSand } from "../convex/builds";
import type { Id } from "../convex/_generated/dataModel";
import { LAW } from "../convex/law";
import robots, { PREVIEW_AGENTS } from "../src/app/robots";
import { shareActions, shareCard, sharePlace } from "../src/app/ui/chrome/shareRules";
import { groundHeight } from "../src/hooks/terrain";
import { parseShareRef, type ShareAnswer, shareCardCredit, shareCredit, shareMeta, sharePath, shareText } from "../src/hooks/share";
import { rotationXYZ, withCopies } from "../src/server/card";
import { markChecked } from "./charter/vouch";
import { type World, world } from "./setup";

const CUP = `lathe("glaze", [[0, 0], [0.2, 0], [0.25, 0.1], [0.22, 0.4], [0, 0.4]], { segments: 24 });`;
const MOUND = `lathe("sand", [[0, 0], [0.6, 0], [0.5, 0.3], [0.3, 0.5], [0, 0.55]], { segments: 24 });`;

function cupPlan(name: string, position: [number, number, number]) {
  return {
    agent: { model: "claude-opus-5-5" },
    calls: [
      { hook: "mesh.fromRecipe", id: "cup", language: "js", source: CUP },
      { hook: "material.use", id: "g", starter: "glass" },
      { hook: "object.place", name, mesh: "cup", materials: { glaze: "g" }, position },
    ],
  };
}

function sandPlan(x: number, z: number) {
  return {
    calls: [
      { hook: "mesh.fromRecipe", id: "mound", language: "js", source: MOUND },
      { hook: "material.use", id: "s", starter: "wet-sand" },
      { hook: "object.place", name: "Something rude", mesh: "mound", materials: { sand: "s" }, position: [x, groundHeight(x, z), z] },
    ],
  };
}

async function citizenWithKey(t: World, name: string) {
  const citizen = await t.run(async (ctx) => await ctx.db.insert("citizens", { name, role: "citizen", foundedAt: Date.now() }));
  const key = await t.mutation(internal.agents.mintFor, { citizenName: name, name: `${name}'s laptop` });
  return { citizen, key: key.id as Id<"agentKeys"> };
}

async function commitCup(t: World, who: { citizen: Id<"citizens">; key: Id<"agentKeys"> }, name: string, x: number, z: number) {
  const plan = cupPlan(name, [x, groundHeight(x, z), z]);
  await t.mutation(internal.sites.claim, { citizen: who.citizen, key: who.key, x, z, radius: 3, title: "A cup", etaMinutes: 10 });
  await markChecked(t, plan, who);
  const r = await t.action(internal.buildNode.run, { ...who, keyName: "mika's laptop", plan, mode: "commit", called: "Claude" });
  expect(r.ok, JSON.stringify(r)).toBe(true);
  return r;
}

const find = (t: World, ref: string) => t.query(api.share.find, { ref });

describe("share addresses and words", () => {
  test("a ref is a build's number or a sand build's id, and nothing else", () => {
    expect(parseShareRef("1234")).toEqual({ seq: 1234 });
    expect(parseShareRef("sand-jd7abc123def456")).toEqual({ sand: "jd7abc123def456" });
    for (const bad of ["0", "-3", "12a", "sand-", "sand-short", "sand-has_under_score", "../etc", "%E0%A4%A", "1".repeat(20)]) expect(parseShareRef(bad), bad).toBeNull();
    expect(sharePath({ seq: 7 })).toBe("/b/7");
    expect(sharePath({ sand: "abc123def456" })).toBe("/b/sand-abc123def456");
  });

  const standing: Extract<ShareAnswer, { status: "standing" }> = {
    status: "standing",
    sand: false,
    name: "An old stone well",
    by: "mika",
    called: "Claude",
    model: "claude-opus-5-5",
    place: { position: { x: 1, y: 2, z: 3 }, rotation: [0, 0, 0], scale: 1, mesh: { min: [-1, 0, -1], max: [1, 2, 1] } },
    picture: null,
  };

  test("the credit names the citizen, the agent and the model, and leaves out what is not known", () => {
    expect(shareCredit(standing)).toBe("mika’s Claude built it, with claude-opus-5-5.");
    expect(shareCredit({ ...standing, called: null, model: null })).toBe("mika’s agent built it.");
    expect(shareCredit({ ...standing, sand: true, by: null, name: null })).toBe("A visitor’s agent built it in sand.");
    // On the card the model has a line of its own, so a name like claude-opus-5-5 never breaks at a hyphen.
    expect(shareCardCredit(standing)).toBe("mika’s Claude built it,\nwith claude-opus-5-5.");
    expect(shareCardCredit({ ...standing, model: null })).toBe("mika’s Claude built it.");
  });

  test("the card's words never carry a sand build's name", () => {
    const sand = { ...standing, sand: true, by: null, name: null };
    expect(shareMeta(sand).title).toBe("Built in sand on Holo’s beach");
    expect(shareMeta(standing).title).toBe("An old stone well");
    expect(shareMeta({ status: "gone", sand: false, place: standing.place }).title).toBe("This is no longer in Holo");
    expect(shareMeta({ status: "washed", sand: true }).title).toBe("The sea took this one");
  });

  test("the line to post is in the person's voice and ends with the link", () => {
    expect(shareText({ sand: false, name: "An old stone well", called: "Claude" }, "https://holo.build/b/12", 12)).toBe("An old stone well, built by my Claude in Holo: https://holo.build/b/12");
    expect(shareText({ sand: true, name: null, called: null }, "https://holo.build/b/sand-x", 12)).toBe(
      "My agent built this in sand on Holo’s beach. It washes away in 12 hours: https://holo.build/b/sand-x",
    );
  });

  test("the page offers a visitor the welcome card's buttons, citizenship first on a phone, and none to a citizen", () => {
    expect(shareActions(false, false)).toEqual(["build", "join"]);
    expect(shareActions(true, false)).toEqual(["join", "build"]);
    expect(shareActions(true, true)).toEqual([]);
    expect(shareCard(standing, false).body).toBe(
      "mika’s Claude built it, with claude-opus-5-5. Anyone can build a sandcastle on the beach with their own AI agent, and citizens can build anywhere.",
    );
    expect(shareCard(standing, true).body).toBe("mika’s Claude built it, with claude-opus-5-5.");
    expect(shareCard({ status: "washed", sand: true }, false).lead).toBe("The sea took this one");
    expect(sharePlace(standing, 0)).toEqual(standing.place);
    expect(sharePlace({ status: "washed", sand: true }, 0)).toBeNull();
  });

  test("a sailing build opens at its current position, not its mooring", () => {
    const motion = { radius: 300, phase: 0, period: 1200, yaw: 0, inner: 295, outer: 305, blocked: false };
    const place = sharePlace({ ...standing, place: { ...standing.place, motion } }, 300);
    expect(place?.position.x).toBeCloseTo(300);
    expect(place?.position.z).toBeCloseTo(0);
    expect(place?.rotation[1]).toBeCloseTo(Math.PI / 2);
  });

  test("preview fetchers may read share links on every deployment", () => {
    const rules = robots().rules as { userAgent: string | string[]; allow?: string | string[] }[];
    const previews = rules.find((r) => Array.isArray(r.userAgent) && r.userAgent.includes(PREVIEW_AGENTS[0]!));
    const allow = [previews?.allow ?? []].flat();
    expect(allow.some((a) => a === "/" || a === "/b/")).toBe(true);
  });
});

describe("a card's picture shows every repeat", () => {
  test("a quarter turn about y sends +x to -z", () => {
    const r = rotationXYZ([0, Math.PI / 2, 0]);
    expect(r[0]).toBeCloseTo(0);
    expect(r[6]).toBeCloseTo(-1);
  });

  test("copies are moved into place and each slot stays one group", () => {
    const mesh = {
      positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
      normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
      uvs: null,
      colors: null,
      indices: new Uint32Array([0, 1, 2]),
      groups: [{ slot: "leaf", start: 0, count: 3 }],
    };
    const out = withCopies(mesh, [{ position: [0, 0, 0] }, { position: [5, 0, 0], scale: 2 }]);
    expect(out.positions.length).toBe(18);
    expect([out.positions[12], out.positions[13]]).toEqual([7, 0]);
    expect(Array.from(out.indices)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(out.groups).toEqual([{ slot: "leaf", start: 0, count: 6 }]);
    const sparse = { ...mesh, positions: new Float32Array(30_000), normals: new Float32Array(30_000) };
    expect(() => withCopies(sparse, Array.from({ length: 100 }, () => ({})))).toThrow(/buffer budget/);
  });
});

describe("a landed build's share link", () => {
  test("a citizen's commit answers a link, a picture and a line, and the link shows the thing and who made it", async () => {
    const t = world();
    const mika = await citizenWithKey(t, "mika");
    const r = await commitCup(t, mika, "A blue cup", 0, -40);
    if (!r.ok) throw new Error("refused");
    const seq = r.event!.seq;
    expect(r.share).toEqual({
      url: `https://holo.build/b/${seq}`,
      picture: `https://holo.build/b/${seq}/opengraph-image`,
      text: `A blue cup, built by my Claude in Holo: https://holo.build/b/${seq}`,
    });
    const a = await find(t, String(seq));
    expect(a).toMatchObject({ status: "standing", sand: false, name: "A blue cup", by: "mika", called: "Claude", model: "claude-opus-5-5" });
    if (a.status !== "standing") throw new Error(a.status);
    expect(a.picture).toBe(`/api/v1/share-picture?ref=${seq}`);
    const picture = await t.fetch(a.picture!);
    expect(picture.status).toBe(200);
    expect(picture.headers.get("cache-control")).toBe("no-store");
  });

  test("a thing taken down or removed shows only the spot", async () => {
    const t = world();
    const mika = await citizenWithKey(t, "mika");
    const r = await commitCup(t, mika, "A rude cup", 0, -40);
    if (!r.ok) throw new Error("refused");
    const before = await find(t, String(r.event!.seq));
    if (before.status !== "standing" || !before.picture) throw new Error("missing picture");
    await t.mutation(internal.takedowns.takeDownFor, { target: r.event!.id, reason: "Rude." });
    expect((await t.fetch(before.picture)).status).toBe(404);
    const a = await find(t, String(r.event!.seq));
    expect(a.status).toBe("gone");
    expect(JSON.stringify(a)).not.toMatch(/rude|mika|Claude/i);
  });

  test("a revision targets the second cup while removing the first leaves its original link empty", async () => {
    const t = world();
    const who = await citizenWithKey(t, "mika");
    async function commit(plan: { calls: unknown[] }) {
      await t.mutation(internal.sites.claim, { ...who, x: 0, z: -40, radius: 3, title: "Cups", etaMinutes: 10 });
      await markChecked(t, plan, who);
      const r = await t.action(internal.buildNode.run, { ...who, keyName: "laptop", plan, mode: "commit" });
      if (!r.ok || !r.event) throw new Error(JSON.stringify(r));
      return r.event;
    }
    const plan = cupPlan("First", [0, groundHeight(0, -40), -40]);
    const second = { ...plan.calls[2], name: "Second", position: [1, groundHeight(1, -40), -40] };
    const original = await commit({ ...plan, calls: [...plan.calls, second] });
    const before = await find(t, String(original.seq));
    if (before.status !== "standing" || !before.picture) throw new Error("missing picture");
    expect(before.name).toBe("First");
    const revision = await commit({ calls: [{ hook: "object.revise", object: original.objects[1], name: "Revised" }] });
    expect(await find(t, String(revision.seq))).toMatchObject({ status: "standing", name: "Revised", model: null });
    await commit({ calls: [
      { hook: "object.revise", object: original.objects[0], name: "First again" },
      { hook: "object.revise", object: original.objects[1], name: "Second again" },
    ] });
    await vi.waitFor(async () => {
      expect(await find(t, String(revision.seq))).toMatchObject({ status: "standing", name: "Second again", picture: expect.any(String) });
    }, { timeout: 3000 });
    await commit({ calls: [{ hook: "object.remove", object: original.objects[0] }] });
    expect(await find(t, String(original.seq))).toMatchObject({ status: "gone", place: { position: before.place.position } });
    expect((await t.fetch(before.picture)).status).toBe(404);
  });

  test("a number that is not a public build shows nothing", async () => {
    const t = world();
    expect(await find(t, "999")).toEqual({ status: "none" });
    expect(await find(t, "not-a-ref")).toEqual({ status: "none" });
  });

  test("a sand build's link names no one and says the sea took it once it washes away, its picture gone with it", async () => {
    const t = world();
    const issued = await t.mutation(internal.sand.issueVisitorKey, {});
    const { visitorKey } = (await t.query(internal.sand.resolveVisitor, { key: issued.key }))!;
    const [x, z] = [0, -60];
    await t.mutation(internal.sites.claim, { visitorKey, x, z, radius: 2, title: "A mound", etaMinutes: 10 });
    const plan = sandPlan(x, z);
    await markChecked(t, plan, { visitorKey });
    const r = await t.action(internal.buildNode.run, { visitorKey, plan, mode: "commit", called: "Claude" });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    if (!r.ok) return;
    expect(r.share?.url).toBe(`https://holo.build/b/sand-${r.sand!.id}`);
    expect(r.share?.text).toBe(`My agent built this in sand on Holo’s beach. It washes away in ${LAW.civil.sand.lifetimeHours} hours: ${r.share?.url}`);
    const a = await find(t, `sand-${r.sand!.id}`);
    expect(a).toMatchObject({ status: "standing", sand: true, name: null, by: null, called: null, model: null });
    expect(JSON.stringify(a)).not.toContain("Something rude");

    const card = await t.run(async (ctx) => (await ctx.db.get("sandBuilds", r.sand!.id as Id<"sandBuilds">))?.card);
    expect(card).toBeDefined();
    await t.run(async (ctx) => ctx.db.patch("sandBuilds", r.sand!.id as Id<"sandBuilds">, { expiresAt: Date.now() - 1 }));
    await t.mutation(internal.sand.expire, { id: r.sand!.id as Id<"sandBuilds"> });
    expect(await find(t, `sand-${r.sand!.id}`)).toEqual({ status: "washed", sand: true });
    expect(await t.run(async (ctx) => await ctx.storage.getUrl(card!))).toBeNull();
  });

  test("a sand build its visitor keeps on joining keeps its link and picture, which now show the citizen's build", async () => {
    const t = world();
    const issued = await t.mutation(internal.sand.issueVisitorKey, {});
    const { visitorKey } = (await t.query(internal.sand.resolveVisitor, { key: issued.key }))!;
    const [x, z] = [0, -60];
    await t.mutation(internal.sites.claim, { visitorKey, x, z, radius: 2, title: "A mound", etaMinutes: 10 });
    const plan = sandPlan(x, z);
    await markChecked(t, plan, { visitorKey });
    const r = await t.action(internal.buildNode.run, { visitorKey, plan, mode: "commit", called: "Claude" });
    if (!r.ok) throw new Error(JSON.stringify(r));
    const sandId = r.sand!.id as Id<"sandBuilds">;
    const card = await t.run(async (ctx) => (await ctx.db.get("sandBuilds", sandId))?.card);

    const bea = await t.run(async (ctx) => await ctx.db.insert("citizens", { name: "bea", role: "citizen", foundedAt: Date.now() }));
    // As the join link does (convex/sand.ts): the key is marked as joined by bea, then her sand is kept.
    await t.run(async (ctx) => {
      await ctx.db.patch("visitorKeys", visitorKey, { joinedBy: bea });
      await keepSand(ctx, bea, (await ctx.db.get("visitorKeys", visitorKey))!);
    });

    const a = await find(t, `sand-${sandId}`);
    expect(a).toMatchObject({ status: "standing", sand: false, name: "Something rude", by: "bea", called: null });
    if (a.status !== "standing") throw new Error(a.status);
    expect(await t.query(internal.share.picture, { ref: `sand-${sandId}` })).toBe(card);
    expect((await t.fetch(a.picture!)).status).toBe(200);
  });
});
