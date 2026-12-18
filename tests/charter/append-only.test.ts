/**
 * Charter: the log is append-only, and there is one write path.
 * History is never rewritten; a takedown is a new event that hides content and says why.
 */
import { afterEach, beforeEach, describe, expect, test } from "vitest";

import { api, internal } from "../../convex/_generated/api";
import { world } from "../setup";
import { serverSources, tableCalls } from "./source";

const steward = { kind: "system" as const, name: "steward" as const };

describe("static: the source", () => {
  test("only convex/log.ts inserts into events", () => {
    const inserts = tableCalls("insert").filter((c) => c.table === "events");
    expect(inserts.length).toBeGreaterThan(0);
    expect(new Set(inserts.map((c) => c.file))).toEqual(new Set(["log.ts"]));
  });

  test("nothing patches, replaces or deletes an event", () => {
    for (const method of ["patch", "replace", "delete"] as const) {
      expect(tableCalls(method).filter((c) => c.table === "events")).toEqual([]);
    }
  });

  test("every patch, replace and delete names its table, so the scan above is sound", () => {
    for (const method of ["patch", "replace", "delete"] as const) {
      const unnamed = tableCalls(method).filter((c) => c.table === null);
      expect(unnamed, `${method} without a table name`).toEqual([]);
    }
  });

  test("every insert names its table", () => {
    expect(tableCalls("insert").filter((c) => c.table === null)).toEqual([]);
  });

  test("the views of the log are written only by the write path", () => {
    const views = new Set(["clock", "citizens", "objects", "repairs", "takedowns", "treasury", "reserve", "dues", "tokenBalances", "tokenEntries", "stripePayments", "chatPosts", "invitePayments"]);
    const writers: Record<string, string[]> = {
      "log.ts": ["clock"],
      "repairKinds.ts": ["objects", "repairs"],
      "repairs.ts": ["repairs"],
      "kinds.ts": ["citizens", "objects", "takedowns", "dues", "stripePayments", "chatPosts", "invitePayments"],
      "ledger.ts": ["treasury", "reserve"],
      "tokens.ts": ["tokenBalances", "tokenEntries"],
    };
    for (const method of ["insert", "patch", "replace", "delete"] as const) {
      for (const call of tableCalls(method)) {
        if (call.table && views.has(call.table)) {
          expect(writers[call.file] ?? [], `${call.file} ${method}s ${call.table}`).toContain(call.table);
        }
      }
    }
  });

  test("no raw database access slips past the scan (no db.system writes, no dynamic table names)", () => {
    for (const { file, code } of serverSources()) {
      expect(code, file).not.toMatch(/\bdb\s*\[/);
    }
  });
});

describe("behaviour", () => {
  // Money events post to the books of the deployment's mode: a made-up sandbox key here.
  beforeEach(() => {
    process.env.STRIPE_SECRET_KEY = "sk_test_charter_not_a_real_key";
  });
  afterEach(() => {
    delete process.env.STRIPE_SECRET_KEY;
  });

  test("events are numbered 1, 2, 3 per reality, with times that never go back", async () => {
    const t = world();
    await t.mutation(internal.claim.mint, {});
    await t.mutation(internal.claim.mint, {});
    await t.mutation(internal.log.append, {
      reality: "main",
      author: { kind: "system", name: "sovereign" },
      kind: "payment.received",
      payload: { source: "subsidy", amountCents: 500, memo: "first month" },
      visibility: "public",
    });
    const events = await t.run((ctx) => ctx.db.query("events").collect());
    expect(events.map((e) => e.seq)).toEqual([1, 2, 3]);
    for (let i = 1; i < events.length; i++) expect(events[i]!.at).toBeGreaterThanOrEqual(events[i - 1]!.at);
    const clock = await t.query(api.clock.state, { reality: "main" });
    expect(clock.seq).toBe(3);
  });

  test("a refused change writes nothing at all", async () => {
    const t = world();
    await expect(
      t.mutation(internal.log.append, {
        reality: "main",
        author: steward,
        kind: "object.placed",
        payload: { kind: "palm", position: { x: 5000, y: 0, z: 0 } },
        visibility: "public",
      }),
    ).rejects.toThrow(/OUT_OF_BOUNDS/);
    await expect(
      t.mutation(internal.log.append, { reality: "main", author: steward, kind: "teleport", payload: {}, visibility: "public" }),
    ).rejects.toThrow(/UNKNOWN_KIND/);
    expect(await t.run((ctx) => ctx.db.query("events").collect())).toEqual([]);
    expect(await t.run((ctx) => ctx.db.query("clock").collect())).toEqual([]);
  });

  test("a takedown hides content with a public reason, and the original event is untouched", async () => {
    const t = world();
    const placed = await t.mutation(internal.log.append, {
      reality: "main",
      author: steward,
      kind: "object.placed",
      payload: { kind: "sign", data: { text: "something unkind" }, position: { x: 1, y: 2, z: 3 } },
      visibility: "public",
    });
    const before = await t.run((ctx) => ctx.db.get("events", placed.id));
    expect(await t.query(api.world.objects, { reality: "main" })).toHaveLength(1);

    await t.mutation(internal.log.append, {
      reality: "main",
      author: steward,
      kind: "takedown",
      payload: { target: placed.id, reason: "Harassment of another citizen." },
      visibility: "public",
    });

    expect(await t.run((ctx) => ctx.db.get("events", placed.id))).toEqual(before);
    expect(await t.query(api.world.objects, { reality: "main" })).toEqual([]);
    const { page } = await t.query(api.log.page, { reality: "main", paginationOpts: { numItems: 10, cursor: null } });
    expect(page.map((e) => e.kind)).toEqual(["takedown", "object.placed"]);
    expect(page[1]).toMatchObject({ payload: null, takenDown: { reason: "Harassment of another citizen." } });
    expect(page[0]?.payload).toMatchObject({ reason: "Harassment of another citizen." });

    await expect(
      t.mutation(internal.log.append, {
        reality: "main",
        author: steward,
        kind: "takedown",
        payload: { target: placed.id, reason: "again" },
        visibility: "public",
      }),
    ).rejects.toThrow(/ALREADY_DOWN/);
  });

  test("a takedown needs a reason and a steward or the sovereign", async () => {
    const t = world();
    const placed = await t.mutation(internal.log.append, {
      reality: "main",
      author: steward,
      kind: "object.placed",
      payload: { kind: "rock", position: { x: 0, y: 0, z: 0 } },
      visibility: "public",
    });
    const down = (author: { kind: "system"; name: "registrar" | "steward" }, reason: string) =>
      t.mutation(internal.log.append, { reality: "main", author, kind: "takedown", payload: { target: placed.id, reason }, visibility: "public" });
    await expect(down(steward, "")).rejects.toThrow(/BAD_PAYLOAD/);
    await expect(down({ kind: "system", name: "registrar" }, "no")).rejects.toThrow(/NOT_PERMITTED/);
  });
});
