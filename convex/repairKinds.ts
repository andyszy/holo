import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { refuse } from "./errors";
import type { KindRule } from "./kinds";
import { LAW_FILES, LAW_TEXTS } from "./law";
import type { MaterialGraph } from "../src/hooks/materials";
import { vRepairState } from "./model";
import { clearBell } from "./tidebells";

export const vRepairNotice = v.object({
  id: v.id("repairs"), object: v.id("objects"), state: vRepairState, eligibleAt: v.number(), last: v.id("events"),
  name: v.string(), by: v.string(), to: v.string(), text: v.string(), reasons: v.union(v.string(), v.null()),
  canObject: v.boolean(), canAppeal: v.boolean(), current: v.boolean(), reviewHeld: v.boolean(),
  supersededByMaker: v.optional(v.boolean()),
});

export async function noticeFor(ctx: QueryCtx, row: Doc<"repairs">, citizen?: Id<"citizens">) {
  const status = await docketStatus(ctx, row);
  const { current } = status;
  const party = citizen && (citizen === row.maker || citizen === row.repairer || citizen === row.objector);
  return {
    id: row._id, object: row.object, state: row.state, eligibleAt: row.eligibleAt, last: row.last,
    name: row.name, by: row.by, to: row.to, text: row.text, reasons: row.reasons ?? null,
    ...status, reviewHeld: !!row.reservation,
    canObject: current && !!citizen && !row.objection && ["pending", "approved"].includes(row.state),
    canAppeal: current && !!party && !row.appeal && ["applied", "approved", "denied"].includes(row.state),
  };
}

export async function repairAct(ctx: QueryCtx) {
  const files: Record<string, Record<string, unknown>> = LAW_FILES;
  const law = files["civil/repairs.md"];
  if (law?.notice_hours !== 48 || law.max_added_triangles !== 256 || law.max_statement_characters !== 2000 ||
      !LAW_TEXTS["civil/repairs.md"]?.includes("Good Samaritan") ||
      !LAW_TEXTS["natural/building.md"]?.includes("LAWS/civil/repairs.md")) return null;
  // Importing acts here would load the log and its kind registry before these rules exist.
  const petition = 14;
  const act = await ctx.db.query("acts")
    .withIndex("by_reality_petition", q => q.eq("reality", "main").eq("petition", petition)).unique();
  const event = act && await ctx.db.get("events", act.event);
  if (!act || !event || event.kind !== "act.enacted" || event.reality !== "main" ||
      event.author.kind !== "system" || event.author.name !== "sovereign" || event.payload.number !== petition) return null;
  return { event: act.event, seq: event.seq };
}

export function rigid(materials: Record<string, MaterialGraph>) {
  return Object.values(materials).every(g => g.out.displacement === undefined);
}

export function eligibleTarget(o: Doc<"objects"> | null, citizen: Id<"citizens">) {
  return o && o.reality === "main" && o.kind === "built" && o.visibility === "public" &&
    o.owner.kind === "citizen" && o.owner.id !== citizen && !o.hiddenBy && !o.removedBy &&
    !o.handle && !o.carved && !o.motion && !o.instances && o.mesh && o.materials &&
    rigid(o.materials) && (!o.feature || o.feature.kind === "walkable");
}

async function matchingTarget(ctx: QueryCtx, row: Doc<"repairs">, o: Doc<"objects"> | null) {
  return o && eligibleTarget(o, row.repairer) && o.owner.kind === "citizen" && o.owner.id === row.maker &&
    o.updatedBy === (row.applied ?? row.version) && (await repairAct(ctx))?.event === row.act ? o : null;
}

export async function currentTarget(ctx: QueryCtx, row: Doc<"repairs">) {
  return matchingTarget(ctx, row, await ctx.db.get("objects", row.object));
}

/** A hidden version can return. Only a landed maker edit supersedes the pending filing. */
export async function docketStatus(ctx: QueryCtx, row: Doc<"repairs">) {
  const o = await ctx.db.get("objects", row.object);
  if (row.state === "pending" && o && o.updatedBy !== row.version && !o.removedBy && !o.hiddenBy &&
      o.visibility === "public" && o.owner.kind === "citizen" && o.owner.id === row.maker) {
    const edit = await ctx.db.get("events", o.updatedBy);
    if (edit?.kind === "build.committed" && edit.author.kind === "citizen" && edit.author.id === row.maker) {
      return { current: false, supersededByMaker: true };
    }
  }
  return { current: !!await matchingTarget(ctx, row, o) };
}

/** Only the repair service appends these events. The log projects them atomically. */
function rule(steward: boolean, apply: KindRule["apply"]): KindRule {
  return {
    law: "LAWS/civil/repairs.md", visibility: "public",
    authors: { citizens: !steward, system: steward ? ["steward"] : [] },
    async check(ctx, draft) {
      if (draft.reality !== "main" || !await repairAct(ctx)) refuse("NOT_ENACTED", "Repairs are not in force.");
    },
    apply,
  };
}

export const repairKinds: Record<string, KindRule> = {
  "repair.filed": rule(false, async (ctx, e) => {
    const { object, version, act, maker, repairer, planHash, delay, name, by, to, text } = e.payload;
    return ctx.db.insert("repairs", {
      object, version, act, maker, repairer, planHash, notice: e._id, name, by, to, text,
      eligibleAt: e.at + delay, state: "pending", last: e._id,
    });
  }),
  "repair.objected": rule(false, async (ctx, e) => {
    await ctx.db.patch("repairs", e.payload.id, { state: "hearing", objection: e._id, objector: e.payload.citizen, last: e._id });
    return null;
  }),
  "repair.appealed": rule(false, async (ctx, e) => {
    await ctx.db.patch("repairs", e.payload.id, { state: "appeal", appeal: e._id, last: e._id });
    return null;
  }),
  "repair.decided": rule(true, async (ctx, e) => {
    const { id, approve, applied } = e.payload;
    await ctx.db.patch("repairs", id, {
      state: approve ? (applied ? "applied" : "approved") : "denied", decision: e._id, last: e._id, reasons: e.payload.reasons,
    });
    return null;
  }),
  "repair.applied": rule(false, async (ctx, e) => {
    const { id, object, after } = e.payload;
    await clearBell(ctx, object);
    await ctx.db.patch("objects", object, {
      mesh: after.mesh, materials: after.materials,
      feature: after.feature.faces.length ? after.feature : undefined, updatedBy: e._id,
    });
    await ctx.db.patch("repairs", id, { applied: e._id, state: "applied", last: e._id });
    return object;
  }),
  "repair.reversed": rule(true, async (ctx, e) => {
    const { id, object, applied } = e.payload;
    const prior = await ctx.db.get("events", applied);
    if (!prior || prior.kind !== "repair.applied" || prior.payload.id !== id) refuse("BAD_REPAIR", "Missing repair record.");
    const { mesh, materials, feature } = prior.payload.before;
    await clearBell(ctx, object);
    await ctx.db.patch("objects", object, { mesh, materials, feature: feature ?? undefined, updatedBy: e._id });
    await ctx.db.patch("repairs", id, { state: "reversed", last: e._id });
    return object;
  }),
};
