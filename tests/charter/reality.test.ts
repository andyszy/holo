/** A reality id on every event. Only `main` exists now. */
import { expect, test } from "vitest";

import { internal } from "../../convex/_generated/api";
import { REALITIES } from "../../convex/model";
import schema from "../../convex/schema";
import { world } from "../setup";

test("only main exists", () => {
  expect([...REALITIES]).toEqual(["main"]);
});

test("the schema requires a reality on every event, object, presence row and ledger entry", () => {
  for (const table of ["events", "objects", "clock", "presence", "takedowns", "treasury", "reserve"] as const) {
    const fields = schema.tables[table].validator.fields as Record<string, { isOptional: string }>;
    expect(fields.reality?.isOptional, table).toBe("required");
  }
});

test("an event for another reality is refused", async () => {
  const t = world();
  await expect(
    t.mutation(internal.log.append, {
      // @ts-expect-error: the validator admits only "main"
      reality: "preview-1",
      author: { kind: "system", name: "steward" },
      kind: "object.placed",
      payload: { kind: "palm", position: { x: 0, y: 0, z: 0 } },
      visibility: "public",
    }),
  ).rejects.toThrow();
  expect(await t.run((ctx) => ctx.db.query("events").collect())).toEqual([]);
});
