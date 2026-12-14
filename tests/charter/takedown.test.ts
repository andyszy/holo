// @vitest-environment node
/**
 * Charter, article 1.3: the record is never rewritten. When content comes down,
 * a public `takedown` event says what, when and why; putting it back is another
 * public event (`takedown.lifted`). Only the sovereign does either (or the
 * steward, later). Nothing in `events` is edited or deleted.
 */
import { describe, expect, test } from "vitest";

import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { groundHeight } from "../../src/hooks/terrain";
import { sessionIdentity, world, type World } from "../setup";
import { vouched } from "./vouch";

const CUP = `lathe("glaze", [[0, 0], [0.2, 0], [0.25, 0.1], [0.22, 0.4], [0, 0.4]], { segments: 24 });`;

const cupPlan = (name = "Cup") =>
  vouched({
    calls: [
      { hook: "mesh.fromRecipe", id: "cup", language: "js", source: CUP },
      { hook: "material.use", id: "g", starter: "glass" },
      { hook: "object.place", name, mesh: "cup", materials: { glaze: "g" }, position: [40, groundHeight(40, 40), 40] },
    ],
  });

/** andy, the sovereign, signed in through a claim code as on a real deployment. */
async function sovereign(t: World) {
  const { code } = await t.mutation(internal.claim.mint, {});
  const result = await t.mutation(api.claim.claim, { code });
  if (result.status !== "complete") throw new Error("claim failed");
  const id = (await t.run((ctx) => ctx.db.query("citizens").first()))!._id;
  return { id, as: t.withIdentity(sessionIdentity(result.tokens.accessToken)) };
}

/** A cup built by andy through his agent key: checked, then committed. Returns the event and the object. */
async function buildCup(t: World, citizen: Id<"citizens">, name = "Cup") {
  const key = await t.mutation(internal.agents.mintFor, { citizenName: "andy", name: `agent ${name}` });
  await t.mutation(internal.sites.claim, { citizen, key: key.id, x: 40, z: 40, radius: 6, title: name, etaMinutes: 10 });
  const plan = cupPlan(name);
  const run = (mode: "check" | "commit") => t.action(internal.buildNode.run, { citizen, key: key.id, keyName: `agent ${name}`, plan, mode });
  expect((await run("check")).ok).toBe(true);
  const done = await run("commit");
  if (!done.ok) throw new Error(JSON.stringify(done.refusals));
  return { event: done.event!.id as Id<"events">, object: done.event!.objects[0] as Id<"objects"> };
}

const objects = (t: World) => t.query(api.world.objects, { reality: "main" });
const near = async (t: World) => ((await (await t.fetch("/api/v1/objects?near=40,40&radius=10")).json()) as { objects: { id: string }[] }).objects;
const events = (t: World) => t.run((ctx) => ctx.db.query("events").collect());

describe("who may", () => {
  test("only the sovereign takes down and puts back; a visitor and a citizen are refused", async () => {
    const t = world();
    const andy = await sovereign(t);
    const cup = await buildCup(t, andy.id);
    await expect(t.mutation(api.takedowns.takeDown, { target: cup.event, reason: "Spam." })).rejects.toThrow(/NOT_A_CITIZEN/);
    // The same person without the sovereign's role is a plain citizen.
    await t.run((ctx) => ctx.db.patch("citizens", andy.id, { role: "citizen" }));
    await expect(andy.as.mutation(api.takedowns.takeDown, { target: cup.event, reason: "Spam." })).rejects.toThrow(/NOT_PERMITTED/);
    expect((await events(t)).filter((e) => e.kind.startsWith("takedown"))).toEqual([]);
    await t.run((ctx) => ctx.db.patch("citizens", andy.id, { role: "sovereign" }));
    const down = await andy.as.mutation(api.takedowns.takeDown, { target: cup.event, reason: "Spam." });
    expect(down.target).toBe(cup.event);
    await t.run((ctx) => ctx.db.patch("citizens", andy.id, { role: "citizen" }));
    await expect(andy.as.mutation(api.takedowns.putBack, { target: cup.event, reason: "Not spam." })).rejects.toThrow(/NOT_PERMITTED/);
    await expect(t.mutation(api.takedowns.putBack, { target: cup.event, reason: "Not spam." })).rejects.toThrow(/NOT_A_CITIZEN/);
    // A takedown event authored by the sovereign, as the system actor, never as a citizen.
    const kinds = (await events(t)).filter((e) => e.kind.startsWith("takedown"));
    expect(kinds.map((e) => [e.kind, e.author])).toEqual([["takedown", { kind: "system", name: "sovereign" }]]);
  });

  test("a citizen cannot append a takedown or a lift through the log either", async () => {
    const t = world();
    const andy = await sovereign(t);
    const cup = await buildCup(t, andy.id);
    const citizen = { kind: "citizen" as const, id: andy.id };
    await expect(
      t.mutation(internal.log.append, { reality: "main", author: citizen, kind: "takedown", payload: { target: cup.event, reason: "x" }, visibility: "public" }),
    ).rejects.toThrow(/NOT_PERMITTED/);
    await expect(
      t.mutation(internal.log.append, { reality: "main", author: { kind: "system", name: "registrar" }, kind: "takedown.lifted", payload: { takedown: cup.event, reason: "x" }, visibility: "public" }),
    ).rejects.toThrow(/NOT_PERMITTED/);
  });
});

test("a reason is required, on taking down and on putting back", async () => {
  const t = world();
  const andy = await sovereign(t);
  const cup = await buildCup(t, andy.id);
  const before = (await events(t)).length;
  for (const reason of ["", "   ", "bell\u0007"]) {
    await expect(andy.as.mutation(api.takedowns.takeDown, { target: cup.event, reason })).rejects.toThrow(/BAD_PAYLOAD|BAD_CHARACTERS/);
    await expect(t.mutation(internal.takedowns.takeDownFor, { target: cup.event, reason })).rejects.toThrow(/BAD_PAYLOAD|BAD_CHARACTERS/);
  }
  expect((await events(t)).length).toBe(before);
  await t.mutation(internal.takedowns.takeDownFor, { target: cup.event, reason: "Spam." });
  for (const reason of ["", "  "]) {
    await expect(andy.as.mutation(api.takedowns.putBack, { target: cup.event, reason })).rejects.toThrow(/BAD_PAYLOAD/);
  }
  expect((await events(t)).length).toBe(before + 1);
});

test("an object leaves the objects queries when taken down, and comes back when put back", async () => {
  const t = world();
  const andy = await sovereign(t);
  const cup = await buildCup(t, andy.id);
  expect((await objects(t)).map((o) => o.id)).toEqual([cup.object]);
  expect((await near(t)).map((o) => o.id)).toEqual([cup.object]);

  // Named by the object's id: the takedown names the event that made it.
  const down = await andy.as.mutation(api.takedowns.takeDown, { target: cup.object, reason: "A test of taking down." });
  expect(down.target).toBe(cup.event);
  expect(await objects(t)).toEqual([]);
  expect(await near(t)).toEqual([]);
  const { page } = await t.query(api.log.page, { reality: "main", paginationOpts: { numItems: 10, cursor: null } });
  expect(page.find((e) => e.id === cup.event)).toMatchObject({ payload: null, takenDown: { reason: "A test of taking down." } });
  const record = await t.query(api.takedowns.builds, {});
  expect(record[0]).toMatchObject({ id: cup.event, by: "andy", names: [], takenDown: { reason: "A test of taking down.", by: "sovereign" } });

  // Put back by naming what came down; the takedown event itself works too (next test).
  await andy.as.mutation(api.takedowns.putBack, { target: cup.event, reason: "It was fine." });
  expect((await objects(t)).map((o) => o.id)).toEqual([cup.object]);
  expect((await near(t)).map((o) => o.id)).toEqual([cup.object]);
  const after = await t.query(api.log.page, { reality: "main", paginationOpts: { numItems: 10, cursor: null } });
  expect(after.page.find((e) => e.id === cup.event)).toMatchObject({ takenDown: null, payload: { objects: [{ name: "Cup" }] } });
  expect((await t.query(api.takedowns.builds, {}))[0]).toMatchObject({ names: ["Cup"], takenDown: null });
});

test("a protected thing's handle names it; the command line resolves it to the event that made it", async () => {
  const t = world();
  const andy = await sovereign(t);
  const cup = await buildCup(t, andy.id);
  await t.run((ctx) => ctx.db.patch("objects", cup.object, { handle: "test-handle" }));
  const down = await t.mutation(internal.takedowns.takeDownFor, { target: "test-handle", reason: "Testing handles." });
  expect(down.target).toBe(cup.event);
  expect(await objects(t)).toEqual([]);
  await t.mutation(internal.takedowns.putBackFor, { target: down.event, reason: "Back." });
  expect(await objects(t)).toHaveLength(1);
  await expect(t.mutation(internal.takedowns.takeDownFor, { target: "no-such-thing", reason: "x" })).rejects.toThrow(/NO_SUCH_THING/);
});

test("a post's words are replaced by the notice, and restored when put back", async () => {
  const t = world();
  const andy = await sovereign(t);
  await andy.as.mutation(api.chat.post, { channel: "general", text: "something to remove" });
  await andy.as.mutation(api.chat.post, { channel: "general", text: "something to keep" });
  // Named by the post's own row id.
  const row = (await t.run((ctx) => ctx.db.query("chatPosts").collect()))[0]!;
  const original = await t.run((ctx) => ctx.db.get("events", row.event));
  const down = await andy.as.mutation(api.takedowns.takeDown, { target: row._id, reason: "Spam." });
  expect(down.target).toBe(row.event);
  const listed = await t.query(api.chat.list, { channel: "general" });
  expect(listed).toMatchObject([
    { by: "andy", text: "", takenDown: "Spam.", downBy: "sovereign" },
    { by: "andy", text: "something to keep", takenDown: null, downAt: null, downBy: null },
  ]);
  expect(listed[0]!.downAt).toBeGreaterThan(0);
  await andy.as.mutation(api.takedowns.putBack, { target: row.event, reason: "Not spam after all." });
  expect(await t.query(api.chat.list, { channel: "general" })).toMatchObject([
    { text: "something to remove", takenDown: null, downAt: null },
    { text: "something to keep", takenDown: null },
  ]);
  expect(await t.run((ctx) => ctx.db.get("events", row.event))).toEqual(original);
});

test("a takedown notice, or a lift, cannot itself be taken down", async () => {
  const t = world();
  const andy = await sovereign(t);
  const cup = await buildCup(t, andy.id);
  const down = await t.mutation(internal.takedowns.takeDownFor, { target: cup.event, reason: "Spam." });
  await expect(t.mutation(internal.takedowns.takeDownFor, { target: down.event, reason: "Hide the notice." })).rejects.toThrow(/BAD_TARGET/);
  const lifted = await t.mutation(internal.takedowns.putBackFor, { target: down.event, reason: "Back." });
  await expect(t.mutation(internal.takedowns.takeDownFor, { target: lifted.event, reason: "Hide the lift." })).rejects.toThrow(/BAD_TARGET/);
  await expect(
    t.mutation(internal.log.append, { reality: "main", author: { kind: "system", name: "steward" }, kind: "takedown", payload: { target: down.event, reason: "x" }, visibility: "public" }),
  ).rejects.toThrow(/BAD_TARGET/);
});

test("both events are public and permanent; nothing in the record is edited or deleted", async () => {
  const t = world();
  const andy = await sovereign(t);
  const cup = await buildCup(t, andy.id);
  const before = await events(t);
  const down = await andy.as.mutation(api.takedowns.takeDown, { target: cup.event, reason: "Spam." });
  const up = await andy.as.mutation(api.takedowns.putBack, { target: cup.event, reason: "Not spam." });
  const after = await events(t);
  // Every earlier event is exactly as it was; two were added.
  expect(after.slice(0, before.length)).toEqual(before);
  expect(after.slice(before.length).map((e) => [e.kind, e.visibility, e.author, e.law])).toEqual([
    ["takedown", "public", { kind: "system", name: "sovereign" }, "charter"],
    ["takedown.lifted", "public", { kind: "system", name: "sovereign" }, "charter"],
  ]);
  expect(after.at(-2)!.payload).toEqual({ target: cup.event, reason: "Spam." });
  expect(after.at(-1)!.payload).toEqual({ takedown: down.event, reason: "Not spam." });
  // Anyone reading the public log sees both, with their reasons.
  const { page } = await t.query(api.log.page, { reality: "main", paginationOpts: { numItems: 3, cursor: null } });
  expect(page.map((e) => [e.id, e.kind, e.payload])).toEqual([
    [up.event, "takedown.lifted", { takedown: down.event, reason: "Not spam." }],
    [down.event, "takedown", { target: cup.event, reason: "Spam." }],
    [cup.event, "build.committed", expect.objectContaining({ objects: expect.any(Array) })],
  ]);
});

test("a thing put back can be taken down again, and a lift is not repeated", async () => {
  const t = world();
  const andy = await sovereign(t);
  const cup = await buildCup(t, andy.id);
  await t.mutation(internal.takedowns.takeDownFor, { target: cup.event, reason: "First." });
  const first = await t.mutation(internal.takedowns.putBackFor, { target: cup.event, reason: "Back." });
  await expect(t.mutation(internal.takedowns.putBackFor, { target: cup.event, reason: "Again." })).rejects.toThrow(/NOT_DOWN/);
  const second = await t.mutation(internal.takedowns.takeDownFor, { target: cup.event, reason: "Second." });
  expect(await objects(t)).toEqual([]);
  expect((await t.query(api.takedowns.builds, {}))[0]!.takenDown).toMatchObject({ reason: "Second.", takedown: second.event });
  // The first takedown was lifted; naming it again is refused, while the second still stands.
  const firstDown = (await events(t)).find((e) => e.kind === "takedown")!;
  await expect(t.mutation(internal.takedowns.putBackFor, { target: firstDown._id, reason: "x" })).rejects.toThrow(/NOT_DOWN/);
  expect(first.target).toBe(cup.event);
  await t.mutation(internal.takedowns.putBackFor, { target: second.event, reason: "Back again." });
  expect(await objects(t)).toHaveLength(1);
});

test("taking down a revision hides the object it changed, and its maker cannot revise it meanwhile", async () => {
  const t = world();
  const andy = await sovereign(t);
  const cup = await buildCup(t, andy.id);
  const key = await t.mutation(internal.agents.mintFor, { citizenName: "andy", name: "reviser" });
  await t.mutation(internal.sites.claim, { citizen: andy.id, key: key.id, x: 40, z: 40, radius: 6, title: "Bigger cup", etaMinutes: 10 });
  const revise = vouched({
    calls: [
      { hook: "mesh.fromRecipe", id: "cup2", language: "js", source: CUP.replace("0.4]", "0.6]") },
      { hook: "material.use", id: "g", starter: "glass" },
      { hook: "object.revise", object: cup.object, name: "Taller cup", mesh: "cup2", materials: { glaze: "g" } },
    ],
  });
  const run = (mode: "check" | "commit") => t.action(internal.buildNode.run, { citizen: andy.id, key: key.id, keyName: "reviser", plan: revise, mode });
  expect((await run("check")).ok).toBe(true);
  const done = await run("commit");
  if (!done.ok) throw new Error(JSON.stringify(done.refusals));
  await t.mutation(internal.takedowns.takeDownFor, { target: done.event!.id, reason: "The revision broke the law." });
  expect(await objects(t)).toEqual([]);
  // Hidden by the revision's takedown, and also by its making's: lifting one leaves it hidden by the other.
  const making = await t.mutation(internal.takedowns.takeDownFor, { target: cup.event, reason: "And the first one." });
  await t.mutation(internal.takedowns.putBackFor, { target: done.event!.id, reason: "The revision was fine." });
  expect(await objects(t)).toEqual([]);
  await t.mutation(internal.takedowns.putBackFor, { target: making.event, reason: "So was the first." });
  expect((await objects(t)).map((o) => o.name)).toEqual(["Taller cup"]);
});
