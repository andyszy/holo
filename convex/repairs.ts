/** A petition is not a permit. Each permit binds one checked plan and one standing version. */
import { compareValues, v } from "convex/values";
import { paginationOptsValidator } from "convex/server";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { currentCitizen } from "./citizens";
import { requireLiveKey } from "./agents";
import type { DraftObjectView } from "./builds";
import { refuse } from "./errors";
import { citizenMutation } from "./functions";
import type { BuildPayload } from "./kinds";
import { LAW, LAW_TEXTS } from "./law";
import { appendEvent } from "./log";
import { stewardInOffice } from "./office";
import { currentTarget, docketStatus, eligibleTarget, noticeFor, repairAct, rigid } from "./repairKinds";
import { snapshot } from "./rulings";
import { hearRepair, type RepairVerdict } from "./steward/harness";
import { mayStart } from "./steward/prices";
import { checkText } from "./steward/schema";
import type { StewardResult } from "./steward/types";
import { postRulingLine, recordSpend, spentThisMonth } from "./stewardBooks";
import { CHARTER_TEXT } from "../src/law/library";

const NOTICE = 48 * 60 * 60_000;
const RESERVE = 5_000_000;
type Case = Doc<"repairs">;
type Preview = DraftObjectView & { glb: Id<"_storage">; addition?: (string | number)[][] };
const publicEvent = { reality: "main", visibility: "public" } as const;
const steward = { kind: "system", name: "steward" } as const;

async function evidence(ctx: QueryCtx, row: Case) {
  const read = async (id?: Id<"events">) => id ? (await ctx.db.get("events", id))?.payload : null;
  return {
    id: row._id, state: row.state, eligibleAt: row.eligibleAt, applied: row.applied ?? null,
    reviewHeld: !!row.reservation,
    filing: await read(row.notice), objection: await read(row.objection),
    decision: await read(row.decision), appeal: await read(row.appeal), last: row.last,
  };
}

async function page(ctx: QueryCtx, cursor: string | null, citizen?: Id<"citizens">, mine = false) {
  if (mine && !citizen) return { page: [], isDone: true, continueCursor: "" };
  const result = await (mine ? ctx.db.query("repairs").withIndex("by_maker", q => q.eq("maker", citizen!))
    : ctx.db.query("repairs")).order("desc").paginate({ cursor, numItems: 10 });
  return { ...result, page: await Promise.all(result.page.map(row => noticeFor(ctx, row, citizen))) };
}

export const notices = query({
  args: { mine: v.boolean(), paginationOpts: paginationOptsValidator },
  handler: async (ctx, { mine, paginationOpts }) => page(ctx, paginationOpts.cursor, (await currentCitizen(ctx))?._id, mine),
});

export const docket = internalQuery({
  args: { id: v.optional(v.string()), maker: v.optional(v.id("citizens")), cursor: v.optional(v.string()) },
  handler: async (ctx, { id, maker, cursor }) => {
    if (id !== undefined) {
      const key = ctx.db.normalizeId("repairs", id);
      const row = key && await ctx.db.get("repairs", key);
      return row ? { ...await evidence(ctx, row), ...await docketStatus(ctx, row) } : null;
    }
    return page(ctx, cursor ?? null, maker, !!maker);
  },
});

async function proposal(ctx: QueryCtx, draft: Doc<"drafts">, citizen: Id<"citizens">, key: Id<"agentKeys">) {
  const edit: Preview = draft.objects[0];
  if (!draft.repair || draft.key !== key || draft.citizen !== citizen || !draft.planHash ||
      draft.expiresAt <= Date.now() || draft.spent !== undefined || draft.removals.length ||
      draft.objects.length !== 1 || edit.kind !== "revise" || !edit.object ||
      edit.feature?.kind !== "walkable" || !rigid(edit.materials)) refuse("BAD_REPAIR", "Check this repair with your own live key first.");
  const object = ctx.db.normalizeId("objects", edit.object);
  const o = object && await ctx.db.get("objects", object);
  if (!o || !eligibleTarget(o, citizen) || !o.mesh || o.owner.kind !== "citizen" || edit.version !== o.updatedBy ||
      (!edit.addition && edit.glb !== o.mesh.glb)) refuse("STALE_REPAIR", "Check the current public version again.");
  const glb = await ctx.db.system.get("_storage", edit.glb);
  if (!glb) refuse("BAD_REPAIR", "The checked mesh is missing.");
  const materialChange = compareValues(o.materials, draft.objects[0].materials) !== 0;
  if (!materialChange && !edit.addition && (!edit.feature.faces.length || compareValues(o.feature ?? null, draft.objects[0].feature) === 0))
    refuse("BAD_REPAIR", "An empty survey or unchanged plan cannot be filed.");
  if (materialChange && Object.values(edit.materials).some(g => g.out.opacity !== undefined || g.out.alphaCutoff !== undefined))
    refuse("BAD_REPAIR", "A repair cannot obscure the original with transparency.");
  const changes = { feature: draft.objects[0].feature, materials: draft.objects[0].materials, sha256: glb.sha256, addition: edit.addition ?? null };
  return { o, maker: o.owner.id, changes, planHash: draft.planHash };
}

async function schedule(ctx: MutationCtx, id: Id<"repairs">, at: number) {
  await ctx.scheduler.runAt(Math.max(at, Date.now()), internal.repairs.review, { id });
}

export const submit = internalMutation({
  args: { citizen: v.id("citizens"), key: v.id("agentKeys"), action: v.string(), reference: v.string(), text: v.string() },
  handler: async (ctx, { citizen, key, action, reference, text }) => {
    await requireLiveKey(ctx, key, citizen);
    const act = await repairAct(ctx);
    if (!act) refuse("NOT_ENACTED", "Repairs are not in force.");
    const author = { kind: "citizen", id: citizen } as const;
    const problem = checkText(text, "Public statement", 2000);
    if (problem) refuse("BAD_TEXT", problem);
    if (action === "file") {
      const draftId = ctx.db.normalizeId("drafts", reference);
      const draft = draftId && await ctx.db.get("drafts", draftId);
      if (!draft) refuse("BAD_REPAIR", "A checked repair draft is required.");
      const { o, maker, planHash, changes } = await proposal(ctx, draft, citizen, key);
      const duplicate = await ctx.db.query("repairs").withIndex("by_plan", q =>
        q.eq("repairer", citizen).eq("planHash", planHash).eq("version", o.updatedBy)).first();
      if (duplicate) return duplicate._id;
      const created = await ctx.db.get("events", o.createdBy);
      if (!created || created.reality !== "main") refuse("BAD_REPAIR", "Missing history.");
      const prior = await ctx.db.query("repairs").withIndex("by_applied", q => q.eq("object", o._id)).order("desc").first();
      const delay = changes.addition || (created.seq < act.seq && !prior?.applied) ? NOTICE : 0;
      const { made, at } = await appendEvent(ctx, {
        ...publicEvent, author, kind: "repair.filed",
        payload: {
          object: o._id, name: o.name ?? "", version: o.updatedBy, act: act.event, maker, repairer: citizen,
          by: (await ctx.db.get("citizens", citizen))!.name, to: (await ctx.db.get("citizens", maker))!.name,
          planHash, text, delay, changes, position: o.position, rotation: o.rotation ?? [0, 0, 0], scale: o.scale ?? 1,
          bounds: draft.objects[0].bounds, before: { feature: o.feature ?? null, materials: o.materials },
        },
      });
      const id = made && ctx.db.normalizeId("repairs", made);
      if (!id) throw new Error("Missing repair notice");
      await schedule(ctx, id, at + delay);
      return id;
    }
    return challenge(ctx, citizen, reference, action, text);
  },
});

export const contest = citizenMutation({
  args: { reference: v.string(), action: v.union(v.literal("object"), v.literal("appeal")), text: v.string() },
  handler: async (ctx, { reference, action, text }) => challenge(ctx, ctx.citizen._id, reference, action, text),
});

async function challenge(ctx: MutationCtx, citizen: Id<"citizens">, reference: string, action: string, text: string) {
  const problem = checkText(text, "Public statement", 2000);
  if (problem) refuse("BAD_TEXT", problem);
  const author = { kind: "citizen", id: citizen } as const;
  const id = ctx.db.normalizeId("repairs", reference);
  const row = id && await ctx.db.get("repairs", id);
  if (!id || !row) refuse("STALE_REPAIR", "There is no such repair.");
  const { current, canObject, canAppeal } = await noticeFor(ctx, row, citizen);
  if (!current) refuse("STALE_REPAIR", "That repair is not current.");
  if (action === "object" && canObject) {
    await appendEvent(ctx, { ...publicEvent, author, kind: "repair.objected", payload: { id, text, citizen } });
  } else if (action === "appeal" && canAppeal) {
    await appendEvent(ctx, { ...publicEvent, author, kind: "repair.appealed", payload: { id, text, citizen, decision: row.decision } });
  } else refuse("BAD_REPAIR", "No such objection or appeal is open to you.");
  // An objection is a new hearing, not a retry. An outstanding older call still settles its own cost.
  if (row.reservation) await ctx.db.patch("repairs", id, { reservation: undefined });
  await schedule(ctx, id, row.eligibleAt);
  return id;
}

/** Called only after ordinary commit-time checks, including site, live key and unspent preview. */
export async function applyRepair(ctx: MutationCtx, citizen: Id<"citizens">, key: Id<"agentKeys"> | undefined,
  draft: Doc<"drafts"> | null, payload: BuildPayload) {
  if (!key || !draft || payload.objects.length !== 1 || payload.removals.length) refuse("BAD_REPAIR", "One checked repair is required.");
  const { o, maker, changes, planHash } = await proposal(ctx, draft, citizen, key);
  const row = await ctx.db.query("repairs").withIndex("by_plan", q =>
    q.eq("repairer", citizen).eq("planHash", planHash).eq("version", o.updatedBy)).unique();
  if (!row || row.state !== "approved" || !row.decision || row.applied || Date.now() < row.eligibleAt ||
      !await currentTarget(ctx, row)) refuse("NO_APPROVAL", "This version and plan lack a current steward approval.");
  const notice = await ctx.db.get("events", row.notice);
  const decision = await ctx.db.get("events", row.decision);
  const edit = payload.objects[0]!;
  if (!notice || !decision || decision.author.kind !== "system" || decision.author.name !== "steward" ||
      decision.kind !== "repair.decided" || decision.payload.id !== row._id || decision.payload.approve !== true ||
      compareValues(notice.payload.changes, changes) !== 0 || edit.object !== o._id ||
      (edit.mesh?.glb ?? o.mesh?.glb) !== draft.objects[0].glb) refuse("BAD_REPAIR", "The checked change differs from the ruling.");
  return appendEvent(ctx, {
    ...publicEvent, author: { kind: "citizen", id: citizen }, kind: "repair.applied",
    payload: {
      id: row._id, object: o._id, version: o.updatedBy, maker, by: notice.payload.by, decision: row.decision,
      via: payload.via, site: payload.site, ...(payload.agent ? { agent: payload.agent } : {}),
      before: { mesh: o.mesh, feature: o.feature ?? null, materials: o.materials },
      after: { mesh: edit.mesh ?? o.mesh, feature: changes.feature, materials: changes.materials },
    },
  });
}

export const claim = internalMutation({
  args: { id: v.id("repairs") },
  handler: async (ctx, { id }) => {
    const row = await ctx.db.get("repairs", id);
    const now = Date.now();
    if (!row || !["pending", "hearing", "appeal"].includes(row.state) || now < row.eligibleAt ||
        row.reservation || !await currentTarget(ctx, row)) return null;
    const budgetUsdPerMonth = LAW.civil.steward.stewardBudgetUsdPerMonth;
    if (!await stewardInOffice() || !mayStart({ spentThisMonthMicros: await spentThisMonth(ctx, now),
      worstCaseMicros: RESERVE, budgetUsdPerMonth }).ok) {
      await schedule(ctx, id, now + 3600_000);
      return null;
    }
    const reservation = await recordSpend(ctx, { job: "repair", model: process.env.HOLO_STEWARD_MODEL!.trim(),
      micros: RESERVE, worstCase: true, requestId: null }, now);
    await ctx.db.patch("repairs", id, { reservation });
    return { reservation, last: row.last, evidence: await evidence(ctx, row), state: await snapshot(ctx, now) };
  },
});

export const review = internalAction({
  args: { id: v.id("repairs") },
  handler: async (ctx, { id }) => {
    const job = await ctx.runMutation(internal.repairs.claim, { id });
    if (!job) return;
    const result = await hearRepair(job.evidence, {
      charter: CHARTER_TEXT, laws: LAW_TEXTS, state: job.state,
      limits: { maxPetitionCharacters: LAW.civil.petitions.maxPetitionCharacters, maxMessageCharacters: LAW.civil.steward.maxStewardMessageCharacters },
    }, { budget: { spentThisMonthMicros: 0, budgetUsdPerMonth: RESERVE / 1_000_000 } });
    await ctx.runMutation(internal.repairs.finish, { id, reservation: job.reservation, last: job.last, result });
  },
});

export const finish = internalMutation({
  args: { id: v.id("repairs"), reservation: v.id("stewardSpend"), last: v.id("events"), result: v.any() },
  handler: async (ctx, { id, reservation, last, result }) => {
    const r: StewardResult<RepairVerdict> = result;
    const spend = await ctx.db.get("stewardSpend", reservation);
    if (!spend || spend.job !== "repair" || !spend.worstCase || spend.failure) return;
    const micros = r.spent?.costMicros ?? (r.ok ? RESERVE : r.worstCaseMicros ?? 0);
    if (!Number.isSafeInteger(micros) || micros < 0 || micros > RESERVE) throw Error("Invalid repair charge");
    const month = await ctx.db.query("stewardMonths").withIndex("by_month", q => q.eq("month", spend.month)).unique();
    if (!month || month.micros < RESERVE) throw Error("Missing repair reservation");
    await ctx.db.patch("stewardMonths", month._id, { micros: month.micros - RESERVE + micros });
    await ctx.db.patch("stewardSpend", reservation, {
      micros, worstCase: !r.spent && micros > 0, onBooks: r.spent ? "pending" : "never",
      failure: r.ok ? undefined : r.code, requestId: r.spent?.requestId ?? null,
    });
    if (r.spent) await postRulingLine(ctx, reservation, "The steward's repair hearing:");
    const row = await ctx.db.get("repairs", id);
    if (!row || row.reservation !== reservation) return;
    if (row.last !== last || !await currentTarget(ctx, row) || !r.ok || r.spent.model !== spend.model ||
        !await stewardInOffice() || Date.now() < row.eligibleAt || typeof r.value?.approve !== "boolean" ||
        checkText(r.value.reasons, "Reasons", 4000)) return;
    await ctx.db.patch("repairs", id, { reservation: undefined });
    const decision = await appendEvent(ctx, {
      ...publicEvent, author: steward, kind: "repair.decided",
      payload: { id, last, applied: row.applied ?? null, approve: r.value.approve, reasons: r.value.reasons, model: spend.model, costMicros: micros },
    });

    if (row.applied && !r.value.approve) await appendEvent(ctx, {
      ...publicEvent, author: steward, kind: "repair.reversed",
      payload: { id, object: row.object, applied: row.applied, decision: decision.id },
    });
  },
});

/** Operator only. A lost call remains counted in full unless its own settlement arrives. */
export const retry = internalMutation({
  args: { id: v.id("repairs"), reservation: v.id("stewardSpend"), last: v.id("events") },
  handler: async (ctx, { id, reservation, last }) => {
    const row = await ctx.db.get("repairs", id);
    const spend = await ctx.db.get("stewardSpend", reservation);
    if (!row || row.last !== last || row.reservation !== reservation || spend?.job !== "repair" ||
        (!spend.failure && Date.now() < spend.at + 10 * 60_000) || !await currentTarget(ctx, row))
      refuse("BAD_REPAIR", "Check the current failed or lost reservation before authorizing another attempt.");
    await ctx.db.patch("repairs", id, { reservation: undefined });
    await schedule(ctx, id, row.eligibleAt);
  },
});
