/** Charter: identity is permanent. Ids and names never change hands, and every event has an author. */
import { expect, test } from "vitest";

import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { SYSTEM_ACTORS } from "../../convex/model";
import { world } from "../setup";
import { tableCalls } from "./source";

test("static: nothing patches, replaces or deletes a citizen", () => {
  for (const method of ["patch", "replace", "delete"] as const) {
    expect(tableCalls(method).filter((c) => c.table === "citizens")).toEqual([]);
  }
});

test("static: citizens are inserted only by the citizen.founded event", () => {
  expect(tableCalls("insert").filter((c) => c.table === "citizens").map((c) => c.file)).toEqual(["kinds.ts"]);
});

test("names are unique and permanent", async () => {
  const t = world();
  const code = (await t.mutation(internal.claim.mint, {})).code;
  await t.mutation(api.claim.claim, { code });
  await expect(
    t.mutation(internal.log.append, {
      reality: "main",
      author: { kind: "system", name: "registrar" },
      kind: "citizen.founded",
      payload: { name: "andy" },
      visibility: "public",
    }),
  ).rejects.toThrow(/NAME_TAKEN/);
  const citizens = await t.run((ctx) => ctx.db.query("citizens").collect());
  expect(citizens.map((c) => c.name)).toEqual(["andy"]);
  expect(citizens[0]?.foundedBy).toBeDefined();
});

test("an event cannot name an author who does not exist", async () => {
  const t = world();
  const ghostId = await t.run(async (ctx) => {
    // A well-formed citizen id that belongs to no one: make one, then read its id shape.
    const events = await ctx.db.query("events").collect();
    return events.length === 0 ? null : events[0]!._id;
  });
  expect(ghostId).toBeNull();
  const t2 = world();
  const code = (await t2.mutation(internal.claim.mint, {})).code;
  const r = await t2.mutation(api.claim.claim, { code });
  if (r.status !== "complete") throw new Error("claim failed");
  // An id from another deployment's citizens table: same shape, no row here.
  await expect(
    t.mutation(internal.log.append, {
      reality: "main",
      author: { kind: "citizen", id: r.tokens.userId as Id<"citizens"> },
      kind: "object.placed",
      payload: { kind: "palm", position: { x: 0, y: 0, z: 0 } },
      visibility: "public",
    }),
  ).rejects.toThrow(/NO_SUCH_CITIZEN/);
});

test("every event points to a real author", async () => {
  const t = world();
  const code = (await t.mutation(internal.claim.mint, {})).code;
  await t.mutation(api.claim.claim, { code });
  const andy = await t.run(async (ctx) => (await ctx.db.query("citizens").first())!._id);
  await t.mutation(internal.log.append, {
    reality: "main",
    author: { kind: "citizen", id: andy },
    kind: "object.placed",
    payload: { kind: "palm", position: { x: 1, y: 0, z: 1 } },
    visibility: "public",
  });
  const events = await t.run((ctx) => ctx.db.query("events").collect());
  expect(events.length).toBe(3);
  for (const e of events) {
    if (e.author.kind === "citizen") {
      expect(await t.run((ctx) => ctx.db.get("citizens", e.author.kind === "citizen" ? e.author.id : andy))).not.toBeNull();
    } else {
      expect(SYSTEM_ACTORS).toContain(e.author.name);
    }
  }
});
