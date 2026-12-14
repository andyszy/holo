/** Charter: visibility never widens. An event keeps the level it was written with. */
import { expect, test } from "vitest";

import { api, internal } from "../../convex/_generated/api";
import { VISIBILITY, widens } from "../../convex/model";
import { world } from "../setup";
import { serverSources } from "./source";

const steward = { kind: "system" as const, name: "steward" as const };

test("the levels run from widest to narrowest", () => {
  expect(VISIBILITY).toEqual(["public", "citizens", "private"]);
  expect(widens("private", "public")).toBe(true);
  expect(widens("public", "private")).toBe(false);
});

test("static: only an object revision, through the write path, ever patches a visibility", () => {
  for (const { file, code } of serverSources()) {
    const hits = [...code.matchAll(/\bdb\s*\.\s*(patch|replace)\(\s*"(\w+)"[^;]*\bvisibility\b/g)].map((m) => `${file}:${m[2]}`);
    for (const hit of hits) expect(["kinds.ts:objects"]).toContain(hit);
  }
});

async function place(t: ReturnType<typeof world>, visibility: "public" | "citizens" | "private") {
  return await t.mutation(internal.log.append, {
    reality: "main",
    author: steward,
    kind: "object.placed",
    payload: { kind: "lamp", position: { x: 0, y: 0, z: 0 } },
    visibility,
  });
}

test("a revision cannot show a thing to more people than before", async () => {
  const t = world();
  const placed = await place(t, "citizens");
  const revise = (visibility: "public" | "citizens" | "private") =>
    t.mutation(internal.log.append, {
      reality: "main",
      author: steward,
      kind: "object.revised",
      payload: { object: placed.made, data: { lit: true } },
      visibility,
    });
  await expect(revise("public")).rejects.toThrow(/WIDENS_VISIBILITY/);
  await revise("private"); // narrowing is allowed
  await expect(revise("citizens")).rejects.toThrow(/WIDENS_VISIBILITY/);
  const obj = await t.run((ctx) => ctx.db.query("objects").first());
  expect(obj?.visibility).toBe("private");
});

test("the public log and the public world show only public things", async () => {
  const t = world();
  await place(t, "public");
  await place(t, "citizens");
  await place(t, "private");
  await t.mutation(internal.claim.mint, {}); // a private event
  const { page } = await t.query(api.log.page, { reality: "main", paginationOpts: { numItems: 50, cursor: null } });
  expect(page).toHaveLength(1);
  expect(await t.query(api.world.objects, { reality: "main" })).toHaveLength(1);
});

test("kinds with a fixed level refuse any other", async () => {
  const t = world();
  await expect(
    t.mutation(internal.log.append, {
      reality: "main",
      author: { kind: "system", name: "sovereign" },
      kind: "claim.minted",
      payload: {},
      visibility: "public",
    }),
  ).rejects.toThrow(/BAD_VISIBILITY/);
});
