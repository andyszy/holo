import { afterEach, expect, test, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import { LAW_FILES, LAW_TEXTS } from "../convex/law";
import { withCitizen } from "./bills-fixture";

afterEach(() => vi.useRealTimers());

export async function bellWorld() {
  const { t, andy } = await withCitizen();
  const position = { x: 0, y: 0, z: 0 };
  const target = await t.run(async ctx => {
    const id = (await ctx.db.query("citizens").first())!._id;
    const revision = await ctx.db.insert("events", {
      reality: "main", seq: 2, at: Date.now(), author: { kind: "citizen", id },
      kind: "object.placed", payload: {}, visibility: "public", law: "fixture",
    });
    const object = await ctx.db.insert("objects", {
      reality: "main", owner: { kind: "citizen", id }, name: "Tidebell: Bronze", kind: "built",
      data: null, visibility: "public", createdBy: revision, updatedBy: revision, position,
    });
    await ctx.db.insert("presence", { citizen: id, reality: "main", at: Date.now(), position, heading: 0 });
    return { object, revision };
  });
  async function proclaim() {
    for (const petition of [10, 22]) await t.run(async ctx => {
      const event = await ctx.db.insert("events", {
        reality: "main", seq: petition, at: Date.now(), author: { kind: "system", name: "sovereign" },
        kind: "act.enacted", payload: { number: petition }, visibility: "public", law: "fixture",
      });
      await ctx.db.insert("acts", {
        reality: "main", number: petition, sha: "a".repeat(40), petition,
        petitionEvent: event, pr: petition, event, at: Date.now(),
      });
    });
  }
  async function arrive(y = 8) {
    const row = await t.mutation(api.visitors.report, { publicId: crypto.randomUUID() });
    if (!row) throw new Error("Missing visitor");
    await t.mutation(api.visitors.move, { row, position: { ...position, y }, heading: 0 });
    return row;
  }
  return { t, andy, target, proclaim, arrive };
}

const play = api.visitors.playTidebell;
const notes: (0 | 1 | 2 | 3)[] = [0, 2, 1, 3];
const answer = notes.toReversed();

test("the bell needs both laws and a proclamation", async () => {
  const { t, andy, target, proclaim, arrive } = await bellWorld();
  await expect(andy.mutation(play, { ...target, notes })).rejects.toThrow(/NOT_ENACTED/);
  await proclaim();
  if (!LAW_TEXTS["natural/presence.md"]?.includes("Tidebell: ")) {
    await expect(andy.mutation(play, { ...target, notes })).rejects.toThrow(/NOT_ENACTED/);
    return;
  }
  const row = await arrive();
  expect(await t.mutation(play, { ...target, row, notes })).toBeNull();
});

test("one anonymous phrase passes between people, not into the log; revision and takedown erase it", async () => {
  vi.useFakeTimers();
  const { t, andy, target, proclaim, arrive } = await bellWorld();
  await proclaim();
  // Exercise the dormant prerequisite against the proposed law before the bill lands.
  const files: Record<string, Record<string, unknown>> = LAW_FILES;
  const original = files["natural/presence.md"]!;
  const presence = LAW_TEXTS["natural/presence.md"]!;
  const movement = LAW_TEXTS["natural/movement.md"]!;
  if (!presence.includes("Tidebell: ")) {
    files["natural/presence.md"] = { ...original, tidebell_range_meters: 8, tidebell_interval_seconds: 8 };
    LAW_TEXTS["natural/presence.md"] += "Tidebell: ";
    LAW_TEXTS["natural/movement.md"] += "may play a Tidebell";
  }
  try {
    const row = await arrive();
    const visitor = { ...target, notes, row };
    const events = () => t.run(ctx => ctx.db.query("events").collect());
    const rows = () => t.run(ctx => ctx.db.query("tidebells").collect());
    const before = await events();
    await expect(t.mutation(play, { ...target, notes })).rejects.toThrow(/NOT_PRESENT/);
    for (const fields of [{ handle: "reserved" }, { name: "Tidebell:   " }, { visibility: "private" as const }]) {
      await t.run(ctx => ctx.db.patch("objects", target.object, fields));
      await expect(t.mutation(play, visitor)).rejects.toThrow(/NO_BELL/);
      await t.run(ctx => ctx.db.patch("objects", target.object, { handle: undefined, name: "Tidebell: Bronze", visibility: "public" }));
    }
    await expect(t.mutation(play, { ...visitor, row: await arrive(8.01) })).rejects.toThrow(/TOO_FAR/);
    await expect(t.mutation(play, { ...visitor, notes: notes.slice(1) })).rejects.toThrow(/BAD_PHRASE/);
    vi.advanceTimersByTime(100);
    expect(await t.mutation(play, visitor)).toBeNull();
    expect(await andy.mutation(play, { ...target, notes: answer })).toMatchObject({ wait: 8000 });
    vi.advanceTimersByTime(8000);
    expect(await andy.mutation(play, { ...target, notes: answer })).toEqual(notes);
    expect(await rows()).toEqual([{ _id: expect.any(String), _creationTime: expect.any(Number), object: target.object, notes: answer }]);
    expect(await events()).toEqual(before);
    const author = { kind: "system", name: "steward" } as const;
    const edit = await t.mutation(internal.log.append, {
      reality: "main", author, kind: "object.revised", payload: { object: target.object, data: {} }, visibility: "public",
    });
    expect(await rows()).toEqual([]);
    await expect(t.mutation(play, visitor)).rejects.toThrow(/NO_BELL/);
    expect(await t.mutation(play, { ...visitor, revision: edit.id })).toBeNull();
    await t.mutation(internal.log.append, {
      reality: "main", author, kind: "takedown", payload: { target: target.revision, reason: "test" }, visibility: "public",
    });
    expect(await rows()).toEqual([]);
    await expect(t.mutation(play, { ...visitor, revision: edit.id })).rejects.toThrow(/NO_BELL/);
  } finally {
    files["natural/presence.md"] = original;
    LAW_TEXTS["natural/presence.md"] = presence;
    LAW_TEXTS["natural/movement.md"] = movement;
  }
});
