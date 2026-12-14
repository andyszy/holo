/**
 * Every kind of event the world accepts, with the check it must pass before it
 * lands and how it updates the views (citizens, objects, takedowns, ledgers).
 * Only convex/log.ts calls these, inside `appendEvent`, so a view can never
 * disagree with the log. A kind not listed here cannot be written.
 */
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { refuse } from "./errors";
import { LAW } from "./law";
import { postReserve, postTreasury, splitPayment } from "./ledger";
import { type Author, type ObjectMesh, type Point, type Reality, type SystemActor, type Visibility, widens } from "./model";
import { creditTokens, drawDown } from "./tokens";
import { tryTokenSplit } from "../src/law/money";

export interface Draft {
  reality: Reality;
  author: Author;
  kind: string;
  payload: unknown;
  visibility: Visibility;
  /** The law or ruling. Defaults to the kind's own law. */
  law?: string;
}

export type Written = Doc<"events">;

/** One object in a `build.committed` event, as it now stands. */
export interface BuiltObject {
  kind: "place" | "revise";
  object?: string;
  name: string;
  handle: string | null;
  /** The checked mesh, or null when a revision keeps the old one. */
  mesh: ObjectMesh | null;
  /** Slot -> validated material graph, or null when a revision keeps the old ones. */
  materials: Record<string, unknown> | null;
  position: [number, number, number];
  rotation: number[];
  scale: number;
  instances: unknown[] | null;
  plaque: unknown;
}

export interface BuildPayload {
  /** How the plan arrived: an agent key (by its name), or the server itself. */
  via: { kind: "agent"; key: string } | { kind: "server" };
  site: { x: number; z: number; radius: number; title: string } | null;
  objects: BuiltObject[];
  removals: string[];
  renderedTriangles: number;
}

interface KindRule {
  /** The law this kind is made under, by default. */
  law: string;
  /** Who may author it. */
  authors: { citizens: boolean; system: readonly SystemActor[] };
  /** If set, the only visibility this kind may carry. */
  visibility?: Visibility;
  /** Throws (via `refuse`) if the change breaks law. Runs before anything is written. */
  check(ctx: MutationCtx, draft: Draft): Promise<void>;
  /** Updates the views from the written event. Returns the id of what it made, if anything. */
  apply(ctx: MutationCtx, event: Written): Promise<string | null>;
}

function obj(payload: unknown): Record<string, unknown> {
  if (payload === null || typeof payload !== "object" || Array.isArray(payload)) {
    refuse("BAD_PAYLOAD", "The payload must be an object.");
  }
  return payload as Record<string, unknown>;
}

function text(p: Record<string, unknown>, key: string, max = 2000): string {
  const value = p[key];
  if (typeof value !== "string" || value.trim().length === 0 || value.length > max) {
    refuse("BAD_PAYLOAD", `"${key}" must be text of 1 to ${max} characters.`);
  }
  return value;
}

/** A point inside the world's bounds (LAWS/natural/movement.md). */
export function checkInBounds(point: unknown): Point {
  const p = obj(point);
  const { x, y, z } = p;
  if (typeof x !== "number" || typeof y !== "number" || typeof z !== "number" || ![x, y, z].every(Number.isFinite)) {
    refuse("BAD_POSITION", "A position needs finite x, y and z.");
  }
  const m = LAW.natural.movement;
  if (Math.hypot(x, z) > m.worldRadiusMeters) {
    refuse("OUT_OF_BOUNDS", `That is more than ${m.worldRadiusMeters} m from the middle of the island.`);
  }
  if (y < -m.deepestDiveMeters || y > m.highestReachMeters) {
    refuse("OUT_OF_BOUNDS", `Height must be between ${-m.deepestDiveMeters} m and ${m.highestReachMeters} m.`);
  }
  return { x, y, z };
}

function sameAuthor(a: Author, b: Author): boolean {
  return a.kind === "citizen" && b.kind === "citizen" ? a.id === b.id : a.kind === "system" && b.kind === "system" && a.name === b.name;
}

async function citizenCount(ctx: MutationCtx): Promise<number> {
  // Citizens are few until open sign-up; step 12 replaces this with a counter.
  return (await ctx.db.query("citizens").take(2)).length;
}

export const KINDS: Record<string, KindRule> = {
  /** A new citizen. The registrar enrolls them under the law of citizenship. */
  "citizen.founded": {
    law: "LAWS/civil/citizenship.md",
    authors: { citizens: false, system: ["registrar"] },
    visibility: "public",
    async check(ctx, draft) {
      const p = obj(draft.payload);
      const name = text(p, "name", 64);
      const law = LAW.civil.citizenship;
      if (!new RegExp(law.namePattern).test(name)) refuse("BAD_NAME", "That name does not follow the law of citizenship.");
      const taken = await ctx.db
        .query("citizens")
        .withIndex("by_name", (q) => q.eq("name", name))
        .first();
      if (taken !== null) refuse("NAME_TAKEN", "That name belongs to someone else, permanently.");
      if (!law.openSignUp) {
        if (name !== law.foundingCitizenName || (await citizenCount(ctx)) > 0) {
          refuse("CLOSED", "The world is not open to new citizens yet.");
        }
      }
    },
    async apply(ctx, event) {
      const p = event.payload as { name: string };
      const sovereign = p.name === LAW.civil.citizenship.foundingCitizenName;
      return await ctx.db.insert("citizens", {
        name: p.name,
        role: sovereign ? "sovereign" : "citizen",
        foundedBy: event._id,
        foundedAt: event.at,
      });
    },
  },

  /** The sovereign minted a claim code from the CLI. The code itself is never logged. */
  "claim.minted": {
    law: "LAWS/civil/citizenship.md",
    authors: { citizens: false, system: ["sovereign"] },
    visibility: "private",
    async check() {},
    async apply() {
      return null;
    },
  },

  /** Content comes down. The note itself is public and says why (charter, article 1.3). */
  takedown: {
    law: "charter",
    authors: { citizens: false, system: ["steward", "sovereign"] },
    visibility: "public",
    async check(ctx, draft) {
      const p = obj(draft.payload);
      text(p, "reason", 2000);
      const target = typeof p.target === "string" ? ctx.db.normalizeId("events", p.target) : null;
      const event = target ? await ctx.db.get("events", target) : null;
      if (!event || event.reality !== draft.reality) refuse("NO_SUCH_EVENT", "There is no such event to take down.");
      if (event.kind === "takedown") refuse("BAD_TARGET", "A takedown notice cannot itself be taken down.");
      const already = await ctx.db
        .query("takedowns")
        .withIndex("by_target", (q) => q.eq("target", event._id))
        .first();
      if (already) refuse("ALREADY_DOWN", "That content is already down.");
    },
    async apply(ctx, event) {
      const p = event.payload as { target: string; reason: string };
      const target = ctx.db.normalizeId("events", p.target) as Id<"events">;
      await ctx.db.insert("takedowns", { reality: event.reality, target, takedown: event._id, reason: p.reason });
      const made = await ctx.db
        .query("objects")
        .withIndex("by_created_by", (q) => q.eq("createdBy", target))
        .take(100);
      for (const o of made) if (!o.hiddenBy) await ctx.db.patch("objects", o._id, { hiddenBy: event._id });
      return null;
    },
  },

  /**
   * A thing placed in the world, as data. Build step 4 puts the hooks and the
   * construction harness in front of this; for now only server code writes it.
   */
  "object.placed": {
    law: "LAWS/natural/movement.md",
    authors: { citizens: true, system: ["steward"] },
    async check(_ctx, draft) {
      const p = obj(draft.payload);
      text(p, "kind", 64);
      checkInBounds(p.position);
    },
    async apply(ctx, event) {
      const p = event.payload as { kind: string; data?: unknown; position: Point };
      return await ctx.db.insert("objects", {
        reality: event.reality,
        kind: p.kind,
        data: p.data ?? null,
        position: p.position,
        owner: event.author,
        visibility: event.visibility,
        createdBy: event._id,
        updatedBy: event._id,
      });
    },
  },

  /** A revision of a thing. The old version stays in history. */
  "object.revised": {
    law: "LAWS/natural/movement.md",
    authors: { citizens: true, system: ["steward"] },
    async check(ctx, draft) {
      const p = obj(draft.payload);
      const id = typeof p.object === "string" ? ctx.db.normalizeId("objects", p.object) : null;
      const object = id ? await ctx.db.get("objects", id) : null;
      if (!object || object.reality !== draft.reality || object.hiddenBy) refuse("NO_SUCH_OBJECT", "There is no such object.");
      // The first rule of property (SPEC, Building): a citizen changes only what they made.
      if (draft.author.kind === "citizen" && !sameAuthor(object.owner, draft.author)) {
        refuse("NOT_YOURS", "You may change only what you made.");
      }
      // Visibility never widens: a revision cannot show a thing to more people than before.
      if (widens(object.visibility, draft.visibility)) {
        refuse("WIDENS_VISIBILITY", `This was ${object.visibility}; a revision cannot make it ${draft.visibility}.`);
      }
      if (p.position !== undefined) checkInBounds(p.position);
    },
    async apply(ctx, event) {
      const p = event.payload as { object: string; data?: unknown; position?: Point };
      const id = ctx.db.normalizeId("objects", p.object) as Id<"objects">;
      await ctx.db.patch("objects", id, {
        ...(p.data !== undefined ? { data: p.data } : {}),
        ...(p.position !== undefined ? { position: p.position } : {}),
        visibility: event.visibility,
        updatedBy: event._id,
      });
      return id;
    },
  },

  /**
   * A build through the hooks (LAWS/natural/building.md): one plan, one event,
   * all or nothing. The author is the citizen; an agent's key is named in
   * `via`. convex/builds.ts checks the plan against the law first; this check
   * repeats the rules of property so no other path can skip them.
   */
  "build.committed": {
    law: "LAWS/natural/building.md",
    authors: { citizens: true, system: [] },
    visibility: "public",
    async check(ctx, draft) {
      const p = obj(draft.payload) as unknown as BuildPayload;
      if (!Array.isArray(p.objects) || !Array.isArray(p.removals)) refuse("BAD_PAYLOAD", "A build lists objects and removals.");
      if (p.objects.length + p.removals.length === 0) refuse("BAD_PAYLOAD", "A build changes something.");
      const touched = [...p.removals, ...p.objects.filter((o) => o.kind === "revise").map((o) => o.object as string)];
      for (const raw of touched) {
        const id = typeof raw === "string" ? ctx.db.normalizeId("objects", raw) : null;
        const object = id ? await ctx.db.get("objects", id) : null;
        if (!object || object.reality !== draft.reality || object.hiddenBy || object.removedBy) refuse("NO_SUCH_OBJECT", "There is no such object.");
        if (object.handle && LAW.civil.protected.some((t) => t.id === object.handle)) refuse("PROTECTED", "That is protected by law.");
        if (!sameAuthor(object.owner, draft.author)) refuse("NOT_YOURS", "You may change only what you made.");
      }
      for (const o of p.objects) {
        if (o.kind === "place") checkInBounds({ x: o.position[0], y: o.position[1], z: o.position[2] });
        if (o.kind === "place" && o.handle) {
          const thing = LAW.civil.protected.find((t) => t.id === o.handle);
          const author = draft.author.kind === "citizen" ? await ctx.db.get("citizens", draft.author.id) : null;
          if (!thing || author?.name !== thing.keeper) refuse("PROTECTED", "Only a protected thing's keeper may place it.");
          const taken = await ctx.db
            .query("objects")
            .withIndex("by_handle", (q) => q.eq("handle", o.handle as string))
            .first();
          if (taken) refuse("PROTECTED", "A protected thing is placed once.");
        }
      }
    },
    async apply(ctx, event) {
      const p = event.payload as BuildPayload;
      let first: string | null = null;
      for (const o of p.objects) {
        const fields = {
          name: o.name,
          ...(o.mesh ? { mesh: o.mesh } : {}),
          ...(o.materials ? { materials: o.materials } : {}),
          rotation: o.rotation,
          scale: o.scale,
          instances: o.instances ?? undefined,
          plaque: o.plaque ?? undefined,
        };
        const position = { x: o.position[0], y: o.position[1], z: o.position[2] };
        if (o.kind === "place") {
          const id = await ctx.db.insert("objects", {
            reality: event.reality,
            kind: "built",
            data: null,
            position,
            owner: event.author,
            visibility: event.visibility,
            createdBy: event._id,
            updatedBy: event._id,
            ...(o.handle ? { handle: o.handle } : {}),
            ...fields,
          });
          first ??= id;
        } else {
          const id = ctx.db.normalizeId("objects", o.object as string) as Id<"objects">;
          await ctx.db.patch("objects", id, { ...fields, position, updatedBy: event._id });
          first ??= id;
        }
      }
      for (const raw of p.removals) {
        const id = ctx.db.normalizeId("objects", raw) as Id<"objects">;
        await ctx.db.patch("objects", id, { removedBy: event._id, updatedBy: event._id });
      }
      return first;
    },
  },

  /**
   * Money in: dues, or the sovereign covering a shortfall (the Hadean subsidy).
   * The reserve's share posts first; the rest goes to the treasury. Build step 5
   * adds Stripe as an author.
   */
  "payment.received": {
    law: "LAWS/civil/money.md",
    authors: { citizens: false, system: ["sovereign"] },
    visibility: "public",
    async check(_ctx, draft) {
      if (draft.reality !== "main") refuse("NO_MONEY_HERE", "Only the main reality takes payments.");
      const p = obj(draft.payload);
      if (p.source !== "dues" && p.source !== "subsidy") refuse("BAD_PAYLOAD", 'A payment\'s source is "dues" or "subsidy".');
      splitPayment(p.amountCents as number);
      text(p, "memo", 500);
    },
    async apply(ctx, event) {
      const p = event.payload as { source: "dues" | "subsidy"; amountCents: number; memo: string };
      const { reserveCents, treasuryCents } = splitPayment(p.amountCents);
      const base = { event: event._id, at: event.at, memo: p.memo };
      if (reserveCents > 0) await postReserve(ctx, { ...base, kind: "reserve_share", amountCents: reserveCents });
      if (treasuryCents > 0) await postTreasury(ctx, { ...base, kind: p.source, amountCents: treasuryCents });
      return null;
    },
  },

  /** The steward spends the treasury, only on compute, storage and tokens. */
  "treasury.spent": {
    law: "charter",
    authors: { citizens: false, system: ["steward"] },
    visibility: "public",
    async check(_ctx, draft) {
      if (draft.reality !== "main") refuse("NO_MONEY_HERE", "Only the main reality holds money.");
      const p = obj(draft.payload);
      if (p.kind !== "compute" && p.kind !== "storage" && p.kind !== "tokens") {
        refuse("BAD_LEDGER_KIND", "The treasury spends only on compute, storage and tokens.");
      }
      text(p, "memo", 500);
    },
    async apply(ctx, event) {
      const p = event.payload as { kind: "compute" | "storage" | "tokens"; amountCents: number; memo: string };
      await postTreasury(ctx, { kind: p.kind, amountCents: p.amountCents, event: event._id, at: event.at, memo: p.memo });
      return null;
    },
  },

  /** The steward draws on the reserve, only to keep the world running when the treasury is empty. */
  "reserve.spent": {
    law: "charter",
    authors: { citizens: false, system: ["steward"] },
    visibility: "public",
    async check(_ctx, draft) {
      if (draft.reality !== "main") refuse("NO_MONEY_HERE", "Only the main reality holds money.");
      const p = obj(draft.payload);
      if (p.kind !== "emergency_compute" && p.kind !== "emergency_storage" && p.kind !== "emergency_tokens") {
        refuse("BAD_LEDGER_KIND", "The reserve pays only to keep the server and the steward running.");
      }
      text(p, "memo", 500);
    },
    async apply(ctx, event) {
      const p = event.payload as {
        kind: "emergency_compute" | "emergency_storage" | "emergency_tokens";
        amountCents: number;
        memo: string;
      };
      await postReserve(ctx, { kind: p.kind, amountCents: p.amountCents, event: event._id, at: event.at, memo: p.memo });
      return null;
    },
  },

  /**
   * A month of dues paid through Stripe. Written only by the Stripe webhook
   * (convex/payments.ts), with the citizen the server named on the checkout
   * session as author. The reserve's share posts first, the rest to the
   * treasury as dues. A $0 month (a friends-and-family code) posts nothing.
   */
  "dues.paid": {
    law: "LAWS/civil/money.md",
    authors: { citizens: true, system: [] },
    visibility: "private",
    async check(_ctx, draft) {
      if (draft.reality !== "main") refuse("NO_MONEY_HERE", "Only the main reality takes payments.");
      const p = obj(draft.payload);
      cents(p.amountCents, true);
      if (!isTime(p.periodStart) || !isTime(p.periodEnd) || (p.periodEnd as number) < (p.periodStart as number)) {
        refuse("BAD_PAYLOAD", "Dues need the start and end of the month they pay for.");
      }
      paymentMode(p);
      stripeIds(p, ["eventId", "invoiceId", "customerId"]);
    },
    async apply(ctx, event) {
      const p = event.payload as { amountCents: number; periodEnd: number; mode: "live" | "sandbox"; stripe: { eventId: string } };
      if (event.author.kind !== "citizen") refuse("NOT_PERMITTED", "Dues belong to a citizen.");
      if (p.amountCents > 0) {
        const { reserveCents, treasuryCents } = splitPayment(p.amountCents);
        const base = { event: event._id, at: event.at, stripe: { eventId: p.stripe.eventId, mode: p.mode } };
        if (reserveCents > 0) await postReserve(ctx, { ...base, kind: "reserve_share", amountCents: reserveCents, memo: "Reserve's share of dues" });
        if (treasuryCents > 0) await postTreasury(ctx, { ...base, kind: "dues", amountCents: treasuryCents, memo: "Dues" });
      }
      const row = await duesRow(ctx, event.author.id);
      if (row) {
        await ctx.db.patch("dues", row._id, { paidThrough: Math.max(row.paidThrough, p.periodEnd), lapsedAt: undefined, updatedBy: event._id });
      } else {
        await ctx.db.insert("dues", { citizen: event.author.id, paidThrough: p.periodEnd, updatedBy: event._id });
      }
      return null;
    },
  },

  /** A dues subscription was cancelled or went unpaid. Nothing is taken away for it yet. */
  "dues.lapsed": {
    law: "LAWS/civil/money.md",
    authors: { citizens: true, system: [] },
    visibility: "private",
    async check(_ctx, draft) {
      const p = obj(draft.payload);
      text(p, "reason", 200);
      paymentMode(p);
      stripeIds(p, ["eventId", "subscriptionId"]);
    },
    async apply(ctx, event) {
      if (event.author.kind !== "citizen") refuse("NOT_PERMITTED", "Dues belong to a citizen.");
      const row = await duesRow(ctx, event.author.id);
      if (row) await ctx.db.patch("dues", row._id, { lapsedAt: event.at, updatedBy: event._id });
      else await ctx.db.insert("dues", { citizen: event.author.id, paidThrough: 0, lapsedAt: event.at, updatedBy: event._id });
      return null;
    },
  },

  /**
   * A citizen bought building tokens through Stripe. Written only by the
   * Stripe webhook. The payment splits three ways (LAWS/civil/money.md): the
   * reserve's share posts first, the surcharge goes to the treasury, and the
   * cost part becomes the citizen's own building balance, in no ledger.
   */
  "tokens.purchased": {
    law: "LAWS/civil/money.md",
    authors: { citizens: true, system: [] },
    visibility: "private",
    async check(_ctx, draft) {
      if (draft.reality !== "main") refuse("NO_MONEY_HERE", "Only the main reality takes payments.");
      const p = obj(draft.payload);
      const money = LAW.civil.money;
      if (typeof p.packUsd !== "number" || !money.tokenPacksUsd.includes(p.packUsd)) refuse("BAD_PACK", "There is no such token pack.");
      const split = tryTokenSplit(cents(p.priceCents, false), money.tokenSurcharge, money.reserveShare);
      if (split === null) refuse("BELOW_COST", "That payment would sell tokens below cost.");
      if (p.reserveCents !== split.reserveCents || p.surchargeCents !== split.surchargeCents || p.creditMicros !== split.creditMicros) {
        refuse("BAD_SPLIT", "The payment must split exactly as the law says.");
      }
      paymentMode(p);
      stripeIds(p, ["eventId", "sessionId"]);
    },
    async apply(ctx, event) {
      if (event.author.kind !== "citizen") refuse("NOT_PERMITTED", "Tokens belong to a citizen.");
      const p = event.payload as {
        reserveCents: number;
        surchargeCents: number;
        creditMicros: number;
        mode: "live" | "sandbox";
        packUsd: number;
        stripe: { eventId: string };
      };
      const base = { event: event._id, at: event.at, stripe: { eventId: p.stripe.eventId, mode: p.mode } };
      // The reserve's share first, then the surcharge. The cost part enters neither ledger.
      if (p.reserveCents > 0) {
        await postReserve(ctx, { ...base, kind: "reserve_share", amountCents: p.reserveCents, memo: `Reserve's share of a $${p.packUsd} token pack` });
      }
      if (p.surchargeCents > 0) {
        await postTreasury(ctx, { ...base, kind: "surcharge", amountCents: p.surchargeCents, memo: `Surcharge on a $${p.packUsd} token pack` });
      }
      await creditTokens(ctx, { citizen: event.author.id, micros: p.creditMicros, event: event._id, kind: "purchase" });
      return null;
    },
  },

  /**
   * The sovereign gives a citizen building credit, with a memo (friends and
   * family). No money came in, so no ledger entry.
   */
  "tokens.granted": {
    law: "LAWS/civil/money.md",
    authors: { citizens: false, system: ["sovereign"] },
    visibility: "private",
    async check(ctx, draft) {
      const p = obj(draft.payload);
      text(p, "memo", 500);
      const id = typeof p.citizen === "string" ? ctx.db.normalizeId("citizens", p.citizen) : null;
      if (!id || !(await ctx.db.get("citizens", id))) refuse("NO_SUCH_CITIZEN", "There is no such citizen.");
      if (typeof p.micros !== "number" || !Number.isSafeInteger(p.micros) || p.micros <= 0 || p.micros > 1_000_000_000) {
        refuse("BAD_AMOUNT", "A gift is a whole number of micro-dollars, up to $1,000.");
      }
    },
    async apply(ctx, event) {
      const p = event.payload as { citizen: string; micros: number };
      const citizen = ctx.db.normalizeId("citizens", p.citizen) as Id<"citizens">;
      await creditTokens(ctx, { citizen, micros: p.micros, event: event._id, kind: "grant" });
      return null;
    },
  },

  /**
   * A citizen's building balance drawn down by what the models charged. Until
   * builds record their own cost (see DRAW_KINDS in convex/tokens.ts), this is
   * the event that does it; its apply refuses if the balance is short.
   */
  "tokens.drawn": {
    law: "LAWS/civil/money.md",
    authors: { citizens: true, system: [] },
    visibility: "private",
    async check(_ctx, draft) {
      const p = obj(draft.payload);
      text(p, "memo", 500);
      if (typeof p.modelCostMicros !== "number" || !Number.isSafeInteger(p.modelCostMicros) || p.modelCostMicros < 0) {
        refuse("BAD_AMOUNT", "A cost is a whole number of micro-dollars, zero or more.");
      }
    },
    async apply(ctx, event) {
      if (event.author.kind !== "citizen") refuse("NOT_PERMITTED", "Only a citizen's balance is drawn.");
      const p = event.payload as { modelCostMicros: number };
      await drawDown(ctx, { citizen: event.author.id, modelCostMicros: p.modelCostMicros, event: event._id });
      return null;
    },
  },
};

async function duesRow(ctx: MutationCtx, citizen: Id<"citizens">) {
  return await ctx.db
    .query("dues")
    .withIndex("by_citizen", (q) => q.eq("citizen", citizen))
    .unique();
}

function cents(value: unknown, zeroAllowed: boolean): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < (zeroAllowed ? 0 : 1)) {
    refuse("BAD_AMOUNT", "An amount is a whole number of cents.");
  }
  return value;
}

function isTime(value: unknown): boolean {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

/** Whether the money was live or sandbox. Payments carry it, and so do their ledger entries. */
function paymentMode(p: Record<string, unknown>): "live" | "sandbox" {
  if (p.mode !== "live" && p.mode !== "sandbox") refuse("BAD_PAYLOAD", 'A payment\'s mode is "live" or "sandbox".');
  return p.mode;
}

/** The Stripe ids behind a payment: the named ones required, any others text or null. */
function stripeIds(p: Record<string, unknown>, required: string[]): void {
  const s = p.stripe;
  if (s === null || typeof s !== "object" || Array.isArray(s)) refuse("BAD_PAYLOAD", "A payment needs its Stripe ids.");
  for (const [key, value] of Object.entries(s as Record<string, unknown>)) {
    if (value !== null && (typeof value !== "string" || value.length > 255)) refuse("BAD_PAYLOAD", `Stripe id "${key}" must be text.`);
  }
  for (const key of required) {
    if (typeof (s as Record<string, unknown>)[key] !== "string") refuse("BAD_PAYLOAD", `A payment needs its Stripe ${key}.`);
  }
}
