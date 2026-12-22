/**
 * Every kind of event the world accepts, with the check it must pass before it
 * lands and how it updates the views (citizens, objects, takedowns, ledgers).
 * Only convex/log.ts calls these, inside `appendEvent`, so a view can never
 * disagree with the log. A kind not listed here cannot be written.
 */
import { compareValues, type Value } from "convex/values";
import { obstacle } from "./beach";
import { intersects, motionEnabled } from "../src/hooks/motion";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { BILL_BRANCH, type Gate, type Ground, LAW_FILE, REFUSING_GATES, REVIEW_CAPS, reviewOutcome, reviewProblem, SHA, STEP } from "./billKinds";
import { billableCostMicros } from "./builtin/meter";
import { refuse } from "./errors";
import { repairKinds } from "./repairKinds";
import { clearBell } from "./tidebells";
import { LAW, LAW_FILES, LAW_TEXTS } from "./law";
import { petitionsFiledInLastDay } from "./limits";
import { booksMode, postReserve, postTreasury, splitPayment } from "./ledger";
import type { MoneyMode } from "./ledgerKinds";
import { type Author, type ObjectMesh, type Point, type Reality, type SystemActor, type Visibility, widens } from "./model";
import { currentMode } from "./stripe";
import { CAPS as STEWARD_CAPS } from "./steward/schema";
import { available, creditTokens, drawDown, restatedBalance, settleReversal } from "./tokens";
import { checkCostMicros, checkPriceMicros, MICROS_PER_CENT, priceMicros, tryTokenSplit } from "../src/law/money";

/** The gift each place on an invitation made now carries, in micro-dollars (LAWS/civil/citizenship.md). */
export function inviteGiftMicros(): number {
  return LAW.civil.citizenship.inviteGiftUsd * 1_000_000;
}

/** Joining without an invite waits for the books, even when the welcome gifts have run out. */
export function openJoinMode(): MoneyMode | null {
  return LAW.civil.citizenship.openSignUp ? currentMode() : null;
}

/** Count gifts in these books only. Reading the last one and appending the next share a transaction. */
export async function nextWelcomeGift(ctx: QueryCtx) {
  const mode = openJoinMode();
  const law = LAW.civil.citizenship;
  if (mode === null) refuse("CLOSED", "Joining without an invite is paused.");
  const last = await ctx.db
    .query("events")
    .withIndex("by_kind", (q) => q.eq("reality", "main").eq("kind", "welcome.gift"))
    .order("desc")
    .filter((q) => q.eq(q.field("payload.mode"), mode))
    .first();
  const given = last ? (last.payload as { number: number }).number : 0;
  if (given >= law.welcomeGifts) return null;
  return { number: given + 1, mode, micros: law.welcomeGiftUsd * 1_000_000 };
}

/**
 * Why a gift the sovereign names for each person on his code is refused, or
 * null when it is good: whole dollars from 1 to the law's most.
 */
export function sovereignGiftProblem(usd: unknown): string | null {
  const most = LAW.civil.citizenship.inviteGiftMaxUsd;
  return typeof usd === "number" && Number.isSafeInteger(usd) && usd >= 1 && usd <= most ? null : `A gift for each person is a whole number of dollars from $1 to $${most}.`;
}

/**
 * The longest a check may run, for its price: a request holds its key for at
 * most the building law's lock, so no check is charged for longer.
 */
export function longestCheckMs(): number {
  return LAW.natural.building.requestLockSeconds * 1000;
}

/**
 * What a check that ran `ms` draws, cost plus the surcharge, under the money law in force.
 *
 * The rate, `check_usd_per_second` (LAWS/civil/money.md), is $0.0001 a second.
 * Why: a check runs in a Node action (convex/buildNode.ts). Convex bills action
 * compute by memory held over time: $0.33 per GB-hour on Starter, $0.30 on
 * Professional, $0.32 for Node actions on Business
 * (node_modules/convex/docs/production/state/limits.mdx). convex.json sets no
 * `node.defaultMemoryMb`, so an action holds 512 MiB: 0.5 GB x $0.33 / 3600 s
 * = $0.0000458 a second. Calls ($2 a million) and the few preview files a
 * check stores are small beside that. Real checks on a local backend
 * (2026-12-14) took 6 to 27 ms for one small lathe, 480 to 495 ms for the
 * garden bench example (25,176 triangles) and 1,284 to 1,305 ms for the palm
 * example (37,232 triangles). Cloud machines may run these two or three times
 * slower than the laptop measured, and the time between the action starting
 * and the plan running is billed too. $0.0001 covers twice the compute price,
 * so a check costs what it uses with room for that, and a large one still
 * draws well under a cent ($0.00017 for the palm, with the surcharge).
 */
export function checkPrice(ms: number): { costMicros: number; priceMicros: number } {
  const money = LAW.civil.money;
  const ran = Math.min(ms, longestCheckMs());
  // Rounded up once, on the price: the cost is kept for the record and never exceeds it.
  return { costMicros: checkCostMicros(ran, money.checkUsdPerSecond), priceMicros: checkPriceMicros(ran, money.checkUsdPerSecond, money.tokenSurcharge) };
}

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

async function stopBlocked(ctx: MutationCtx, event: Written, changed: Id<"objects">[]) {
  if (!motionEnabled || !changed.length) return;
  const moving = await ctx.db.query("objects").withIndex("by_motion", q =>
    q.eq("reality", event.reality).eq("motion.blocked", false).eq("removedBy", undefined)).collect();
  if (!moving.length) return;
  const boxes = await Promise.all(changed.map(async id => ({ id, box: obstacle((await ctx.db.get("objects", id))!) })));
  for (const o of moving) {
    const motion = o.motion;
    if (motion && boxes.some(({ id, box }) => id !== o._id && intersects(motion, box))) {
      await ctx.db.patch("objects", o._id, { motion: { ...motion, blocked: true } });
    }
  }
}

/** One object in a `build.committed` event, as it now stands. */
export interface BuiltObject {
  motion?: import("../src/hooks/motion").Motion;
  feature?: import("../src/hooks/gameplay").MeshFeature;
  cave?: import("../src/hooks/caves").Cave;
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
  /** A visitor's sand build kept on joining. The visitor key never enters the log. */
  keptSand?: Id<"sandBuilds">;
  /** How the plan arrived: an agent key (by its name), or the server itself. */
  via: { kind: "agent"; key: string } | { kind: "server" };
  site: { x: number; z: number; radius: number; title: string } | null;
  objects: BuiltObject[];
  removals: string[];
  renderedTriangles: number;
  /** The agent's word (LAWS/civil/agents.md): the model it named, normalised, and its harness. Absent on older events. */
  agent?: { model: string; harness?: string };
}

/** Keep the checked files and placement exactly as they stood. The agent has no citizen key yet. */
export function keptSandPayload(sand: Doc<"sandBuilds">) {
  const { x, y, z } = sand.position;
  return {
    keptSand: sand._id,
    via: { kind: "server" },
    site: null,
    objects: [
      {
        kind: "place",
        name: sand.name,
        handle: null,
        mesh: sand.mesh,
        materials: sand.materials,
        position: [x, y, z],
        rotation: sand.rotation,
        scale: sand.scale,
        instances: null,
        plaque: null,
      },
    ],
    removals: [],
    renderedTriangles: sand.mesh.triangles,
    ...(sand.model ? { agent: { model: sand.model } } : {}),
  } satisfies BuildPayload;
}

export interface KindRule {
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

export function requireBuiltinAgent(): void {
  if (process.env.HOLO_BUILTIN_AGENT !== "1") refuse("NOT_ENABLED", "The built-in agent is not enabled.");
}

/** Why a name cannot be taken, or null if it can (by pattern and the reserved names; not whether it is taken). */
export function nameProblem(name: string): { code: "BAD_NAME" | "NAME_RESERVED"; message: string } | null {
  const law = LAW.civil.citizenship;
  if (!new RegExp(law.namePattern).test(name)) {
    return { code: "BAD_NAME", message: "A name is 2 to 24 characters: lowercase letters, digits and hyphens, starting with a letter." };
  }
  if (law.reservedNames.includes(name)) return { code: "NAME_RESERVED", message: "That name is kept back by law and belongs to no citizen." };
  return null;
}

/** How many people a code was made good for. A row from before shared codes has no `uses` and was good for one. */
export function inviteUses(row: Doc<"invites">): number {
  return row.uses ?? 1;
}

/**
 * Everyone who joined on a code, oldest first. A row from before shared codes
 * keeps its one joiner in `usedBy`/`usedAt` and has no `joined`.
 */
export function inviteJoins(row: Doc<"invites">): { citizen: Id<"citizens">; at: number }[] {
  if (row.joined !== undefined) return row.joined;
  return row.usedBy !== undefined ? [{ citizen: row.usedBy, at: row.usedAt ?? row.madeAt }] : [];
}

/** Uses a code has left, whatever its state. */
export function inviteUsesLeft(row: Doc<"invites">): number {
  return Math.max(0, inviteUses(row) - inviteJoins(row).length);
}

/** An invite's state, by the time `now`. "used" means every use is spent. */
export function inviteState(row: Doc<"invites">, now: number): "open" | "used" | "cancelled" | "expired" {
  if (inviteUsesLeft(row) === 0) return "used";
  if (row.cancelledAt !== undefined) return "cancelled";
  return row.expiresAt <= now ? "expired" : "open";
}

/** The invite a payload names, which must be open. */
async function openInvite(ctx: QueryCtx, raw: unknown): Promise<Doc<"invites">> {
  const id = typeof raw === "string" ? ctx.db.normalizeId("invites", raw) : null;
  const row = id ? await ctx.db.get("invites", id) : null;
  if (!row) refuse("NO_SUCH_INVITE", "There is no such invite.");
  const state = inviteState(row, Date.now());
  if (state === "used") refuse("CODE_USED", "That invite has already been used.");
  if (state === "cancelled") refuse("CODE_CANCELLED", "That invite was cancelled.");
  if (state === "expired") refuse("CODE_EXPIRED", "That invite has run out.");
  return row;
}

/**
 * How many more people a citizen may invite now, counted in uses: null for the
 * sovereign (no limit), "unpaid" when their dues are not paid in this
 * deployment's books. Everyone who joined on any of their codes counts, and so
 * do the uses left on their open codes; uses left on a cancelled or expired
 * code come back.
 */
export async function invitesLeft(ctx: QueryCtx, citizen: Doc<"citizens">): Promise<number | null | "unpaid"> {
  if (citizen.role === "sovereign") return null;
  const mode = currentMode();
  const dues = mode ? await duesRow(ctx, citizen._id, mode) : null;
  const now = Date.now();
  if (!dues || dues.paidThrough <= now || dues.lapsedAt !== undefined) return "unpaid";
  const max = LAW.civil.citizenship.invitesPerPaidCitizen;
  const rows = await ctx.db
    .query("invites")
    .withIndex("by_maker", (q) => q.eq("maker", citizen._id))
    .take(1000);
  // Past a thousand made and cancelled, the count would no longer be read whole: stop there.
  if (rows.length >= 1000) return 0;
  let counted = 0;
  for (const r of rows) counted += inviteJoins(r).length + (inviteState(r, now) === "open" ? inviteUsesLeft(r) : 0);
  // Invitations paid for whose code is not made yet hold their places too, and so does a payment page still open at Stripe.
  for (const p of await unmadePaidInvites(ctx, citizen._id)) counted += p.uses;
  if (mode) {
    const holds = await ctx.db
      .query("inviteHolds")
      .withIndex("by_citizen_mode", (q) => q.eq("citizen", citizen._id).eq("mode", mode))
      .take(10);
    for (const h of holds) if (h.until > now) counted += h.uses;
  }
  return Math.max(0, max - counted);
}

/** A citizen's invitations paid for at Stripe whose code is not made yet, and that Stripe has not taken back. */
export async function unmadePaidInvites(ctx: QueryCtx, maker: Id<"citizens">): Promise<Doc<"invitePayments">[]> {
  const mode = currentMode();
  const rows = await ctx.db
    .query("invitePayments")
    .withIndex("by_maker", (q) => q.eq("maker", maker))
    .take(200);
  return rows.filter((r) => r.mode === mode && r.madeBy === undefined && r.closedBy === undefined && r.uses > 0);
}

/** Refuses an invitation for more people than the maker may invite now, or any while their dues are unpaid. */
export async function refuseOverAllowance(ctx: QueryCtx, maker: Doc<"citizens">, uses: number): Promise<void> {
  const left = await invitesLeft(ctx, maker);
  if (left === "unpaid") refuse("DUES_UNPAID", "Invites come with paid dues.");
  if (left !== null && uses > left) {
    const all = LAW.civil.citizenship.invitesPerPaidCitizen;
    refuse(
      "NO_INVITES_LEFT",
      left === 0
        ? `You have none of your ${all} invites left. Cancel an open code to get back the uses it has left.`
        : `You have ${left} ${left === 1 ? "invite" : "invites"} left, so this code can be good for at most ${left} ${left === 1 ? "person" : "people"}.`,
    );
  }
}

/** What an invite.made payload's gift must say, and what it sets aside from the maker's balance. */
type GiftClaim = { micros: number; funding: "sovereign" | "balance" | "payment"; payment?: string };

/** What a cancelled or run-out invitation still holds for places no one took, to go back to its maker; undefined when nothing is held. */
export function giftToReturn(invite: Doc<"invites">): number | undefined {
  const gift = invite.gift;
  if (!gift || gift.funding === "sovereign" || gift.returnedBy !== undefined || gift.heldMicros <= 0) return undefined;
  return gift.heldMicros;
}

async function returnGift(ctx: MutationCtx, invite: Doc<"invites">, event: Written, micros: number | undefined): Promise<void> {
  if (!invite.gift || micros === undefined || micros <= 0) return;
  await ctx.db.patch("invites", invite._id, { gift: { ...invite.gift, heldMicros: 0, returnedBy: event._id } });
  await creditTokens(ctx, { citizen: invite.maker, mode: invite.gift.mode, micros, event: event._id, kind: "giftBack" });
}

async function citizenCount(ctx: MutationCtx): Promise<number> {
  // Citizens are few until open sign-up; step 12 replaces this with a counter.
  return (await ctx.db.query("citizens").take(2)).length;
}

/** Every bill event names its petition (the filing event and the number) and its pull request. */
const BILL_REF_KEYS = ["petition", "number", "pr"] as const;
/** What a review carries, besides the bill it names (convex/billKinds.ts). */
const REVIEW_KEYS = ["verdict", "gate", "grounds", "description", "costAndRisk", "advice", "charterClauses", "lawFiles", "lawPatches", "files", "model", "costMicros"] as const;

export const KINDS: Record<string, KindRule> = {
  ...repairKinds,
  /** A new citizen. The registrar enrolls them under the law of citizenship. */
  "citizen.founded": {
    law: "LAWS/civil/citizenship.md",
    authors: { citizens: false, system: ["registrar"] },
    visibility: "public",
    async check(ctx, draft) {
      const p = obj(draft.payload);
      const name = text(p, "name", 64);
      const law = LAW.civil.citizenship;
      const problem = nameProblem(name);
      if (problem) refuse(problem.code, problem.message);
      const taken = await ctx.db
        .query("citizens")
        .withIndex("by_name", (q) => q.eq("name", name))
        .first();
      if (taken !== null) refuse("NAME_TAKEN", "That name belongs to someone else, permanently.");
      if (p.invite !== undefined) {
        // A citizen made by an invite code (the law's "Invites"): the code must be open, and the payload must name its maker.
        const invite = await openInvite(ctx, p.invite);
        const maker = await ctx.db.get("citizens", invite.maker);
        if (p.invitedBy !== invite.maker || !maker || p.inviter !== maker.name) refuse("BAD_PAYLOAD", "An invited citizen's record names the citizen who invited them.");
        if (name === law.foundingCitizenName) refuse("NAME_RESERVED", "That name is the sovereign's.");
        return;
      }
      if (p.invitedBy !== undefined || p.inviter !== undefined) refuse("BAD_PAYLOAD", "Only a citizen made by an invite names an inviter.");
      if (!law.openSignUp) {
        if (name !== law.foundingCitizenName || (await citizenCount(ctx)) > 0) {
          refuse("CLOSED", "The world is not open to new citizens yet.");
        }
      }
    },
    async apply(ctx, event) {
      const p = event.payload as { name: string; invitedBy?: Id<"citizens">; invite?: Id<"invites"> };
      const sovereign = p.name === LAW.civil.citizenship.foundingCitizenName && p.invite === undefined;
      const id = await ctx.db.insert("citizens", {
        name: p.name,
        role: sovereign ? "sovereign" : "citizen",
        foundedBy: event._id,
        foundedAt: event.at,
        ...(p.invitedBy ? { invitedBy: p.invitedBy } : {}),
      });
      if (p.invite) {
        // Spend one use. The check above found the code open in this same transaction, so two people racing for its last use cannot both land.
        const invite = (await ctx.db.get("invites", p.invite)) as Doc<"invites">;
        await ctx.db.patch("invites", p.invite, { joined: [...inviteJoins(invite), { citizen: id, at: event.at }] });
      }
      return id;
    },
  },

  /**
   * A citizen made an invite code (LAWS/civil/citizenship.md). Private to its
   * maker. The code is never logged; convex/invites.ts keeps its keyed hash.
   */
  "invite.made": {
    law: "LAWS/civil/citizenship.md",
    authors: { citizens: true, system: [] },
    visibility: "private",
    async check(ctx, draft) {
      if (draft.author.kind !== "citizen") refuse("NOT_PERMITTED", "Only a citizen makes an invite.");
      const p = obj(draft.payload);
      const days = LAW.civil.citizenship.inviteLifetimeDays;
      const now = Date.now();
      if (typeof p.expiresAt !== "number" || p.expiresAt <= now || p.expiresAt > now + days * 86_400_000) {
        refuse("BAD_PAYLOAD", `An invite runs out within ${days} days.`);
      }
      const maxUses = LAW.civil.citizenship.inviteCodeMaxUses;
      const uses = p.uses === undefined ? 1 : p.uses;
      if (typeof uses !== "number" || !Number.isInteger(uses) || uses < 1 || uses > maxUses) {
        refuse("BAD_USES", `A code is good for 1 to ${maxUses} people.`);
      }
      const maker = (await ctx.db.get("citizens", draft.author.id)) as Doc<"citizens">;
      // The gift (LAWS/civil/citizenship.md): every invitation made while payments are open carries the law's gift for each place.
      const gift = p.gift as GiftClaim | undefined;
      const mode = currentMode();
      const lawGift = inviteGiftMicros();
      let paid: Doc<"invitePayments"> | null = null;
      if (mode === null || lawGift === 0) {
        if (gift !== undefined || p.setAsideMicros !== undefined) refuse("BAD_PAYLOAD", "No gift can be carried while payments are not open.");
      } else {
        if (gift === undefined || gift === null || typeof gift !== "object") refuse("BAD_PAYLOAD", "An invitation carries its gift.");
        // Only the sovereign's invitations carry the sovereign's gift.
        const funding = maker.role === "sovereign" ? "sovereign" : gift.funding === "sovereign" ? null : gift.funding;
        if (gift.funding !== funding || (funding !== "balance" && funding !== "payment" && funding !== "sovereign")) {
          refuse("BAD_PAYLOAD", "The sovereign's invitations carry the sovereign's gift; a citizen's are paid from their balance or at Stripe.");
        }
        if (funding === "payment") {
          const id = typeof gift.payment === "string" ? ctx.db.normalizeId("invitePayments", gift.payment) : null;
          paid = id ? await ctx.db.get("invitePayments", id) : null;
          if (!paid || paid.maker !== maker._id || paid.mode !== mode || paid.madeBy !== undefined || paid.closedBy !== undefined) {
            refuse("NO_SUCH_PAYMENT", "There is no paid invitation of yours waiting for its code.");
          }
          if (uses !== paid.uses || gift.micros !== paid.giftMicros) refuse("BAD_PAYLOAD", "A paid invitation's code is good for the places that were paid for.");
          if (p.setAsideMicros !== undefined) refuse("BAD_PAYLOAD", "A paid invitation sets nothing aside from the balance.");
        } else {
          // The sovereign may name his gift for each person; a citizen's is the law's.
          if (funding === "sovereign") {
            const problem = sovereignGiftProblem(typeof gift.micros === "number" ? gift.micros / 1_000_000 : NaN);
            if (problem) refuse("BAD_GIFT", problem);
          } else if (gift.micros !== lawGift) refuse("BAD_PAYLOAD", "An invitation carries the gift the law sets.");
          if (gift.payment !== undefined) refuse("BAD_PAYLOAD", "Only a paid invitation names a payment.");
          const setAside = funding === "balance" ? uses * lawGift : undefined;
          if (p.setAsideMicros !== setAside) refuse("BAD_PAYLOAD", "A citizen's invitation sets aside its gifts from their balance.");
          if (setAside !== undefined) {
            const have = await available(ctx, maker._id, mode);
            if (have < setAside) {
              refuse("NEEDS_BALANCE", `This invitation carries $${(setAside / 1_000_000).toFixed(2)} of gifts and your balance holds $${(have / 1_000_000).toFixed(2)}. Pay for the gifts instead.`);
            }
          }
        }
      }
      // A paid invitation's places were counted when it was paid for; its code may be made even if dues have since lapsed.
      if (paid) return;
      await refuseOverAllowance(ctx, maker, uses);
    },
    async apply(ctx, event) {
      const p = event.payload as { setAsideMicros?: number; gift?: GiftClaim };
      const maker = (event.author as { kind: "citizen"; id: Id<"citizens"> }).id;
      // From the balance: the gifts are set aside now, in the same transaction as the code.
      if (p.setAsideMicros !== undefined && p.setAsideMicros > 0) await drawDown(ctx, { citizen: maker, micros: p.setAsideMicros, event: event._id });
      // Paid at Stripe: what the payment holds moves to the code (convex/invites.ts writes the code's row with it).
      if (p.gift?.funding === "payment" && p.gift.payment) {
        await ctx.db.patch("invitePayments", p.gift.payment as Id<"invitePayments">, { madeBy: event._id, heldMicros: 0 });
      }
      return null;
    },
  },

  /**
   * The maker of an open invite cancelled it, and the uses it had left come
   * back to them. Whoever already joined on it stays. Gifts still set aside
   * for places no one took go back to the maker's balance (`giftBackMicros`).
   * Private to its maker.
   */
  "invite.cancelled": {
    law: "LAWS/civil/citizenship.md",
    authors: { citizens: true, system: [] },
    visibility: "private",
    async check(ctx, draft) {
      const p = obj(draft.payload);
      const invite = await openInvite(ctx, p.invite);
      if (draft.author.kind !== "citizen" || invite.maker !== draft.author.id) refuse("NO_SUCH_INVITE", "You have no such invite.");
      if (p.giftBackMicros !== giftToReturn(invite)) refuse("BAD_PAYLOAD", "A cancelled invitation returns exactly what it still holds.");
      if (p.giftBackMicros !== undefined) {
        // HARDEN LATER: (c) a switch between sandbox and live strands gifts held on open codes in the other mode:
        // they can be neither returned nor taken back. Return them on the switch, or let them close in their own books.
        if (p.mode !== currentMode()) refuse("WRONG_MODE", "That invitation's gifts are in other books.");
        if (p.citizen !== invite.maker) refuse("BAD_PAYLOAD", "A returned gift names its maker.");
      }
    },
    async apply(ctx, event) {
      const p = event.payload as { invite: Id<"invites">; giftBackMicros?: number; mode?: MoneyMode };
      const invite = (await ctx.db.get("invites", p.invite)) as Doc<"invites">;
      await ctx.db.patch("invites", p.invite, { cancelledAt: event.at });
      await returnGift(ctx, invite, event, p.giftBackMicros);
      return null;
    },
  },

  /**
   * An invitation ran out with gifts still set aside for places no one took,
   * and they go back to its maker's balance (LAWS/civil/citizenship.md).
   * Scheduled for the moment the code runs out. Private to its maker.
   */
  "invite.expired": {
    law: "LAWS/civil/citizenship.md",
    authors: { citizens: false, system: ["registrar"] },
    visibility: "private",
    async check(ctx, draft) {
      const p = obj(draft.payload);
      const id = typeof p.invite === "string" ? ctx.db.normalizeId("invites", p.invite) : null;
      const invite = id ? await ctx.db.get("invites", id) : null;
      if (!invite || inviteState(invite, Date.now()) !== "expired") refuse("NOT_EXPIRED", "Only an invitation that has run out returns its gifts by itself.");
      const back = giftToReturn(invite);
      if (back === undefined || p.giftBackMicros !== back) refuse("BAD_PAYLOAD", "A run-out invitation returns exactly what it still holds.");
      if (p.citizen !== invite.maker || p.mode !== currentMode()) refuse("BAD_PAYLOAD", "A returned gift names its maker, in these books.");
    },
    async apply(ctx, event) {
      const p = event.payload as { invite: Id<"invites">; giftBackMicros: number };
      await returnGift(ctx, (await ctx.db.get("invites", p.invite)) as Doc<"invites">, event, p.giftBackMicros);
      return null;
    },
  },

  /** The sovereign's welcome gift follows the founding it belongs to, once. */
  "welcome.gift": {
    law: "LAWS/civil/citizenship.md",
    authors: { citizens: false, system: ["registrar"] },
    visibility: "private",
    async check(ctx, draft) {
      const p = obj(draft.payload);
      const gift = await nextWelcomeGift(ctx);
      if (!gift) refuse("NO_GIFT", "There is no welcome gift to give.");
      if (draft.reality !== "main" || p.funding !== "sovereign" || p.number !== gift.number || p.mode !== gift.mode || p.micros !== gift.micros) {
        refuse("BAD_PAYLOAD", "The welcome gift must be the next one due under the law of citizenship.");
      }
      const id = typeof p.citizen === "string" ? ctx.db.normalizeId("citizens", p.citizen) : null;
      const citizen = id ? await ctx.db.get("citizens", id) : null;
      const last = await ctx.db.query("events").withIndex("by_reality_seq", (q) => q.eq("reality", "main")).order("desc").first();
      if (!citizen || citizen.role !== "citizen" || citizen.invitedBy || last?.kind !== "citizen.founded" || citizen.foundedBy !== last._id) {
        refuse("BAD_PAYLOAD", "A welcome gift goes only to the person who just joined without an invite.");
      }
    },
    async apply(ctx, event) {
      const p = event.payload as { citizen: Id<"citizens">; micros: number; mode: MoneyMode };
      await creditTokens(ctx, { citizen: p.citizen, mode: p.mode, micros: p.micros, event: event._id, kind: "giftIn" });
      return null;
    },
  },

  /**
   * A person joined on a gift-carrying invitation and receives their gift
   * (LAWS/civil/citizenship.md). Appended by the registrar right after their
   * `citizen.founded`, in the same transaction. Private: the new citizen's
   * Billing shows "A gift from <maker>", and the maker's shows it given.
   */
  "invite.gift": {
    law: "LAWS/civil/citizenship.md",
    authors: { citizens: false, system: ["registrar"] },
    visibility: "private",
    async check(ctx, draft) {
      const p = obj(draft.payload);
      const id = typeof p.invite === "string" ? ctx.db.normalizeId("invites", p.invite) : null;
      const invite = id ? await ctx.db.get("invites", id) : null;
      if (!invite?.gift) refuse("NO_GIFT", "That invitation carries no gift.");
      const joiner = typeof p.citizen === "string" ? ctx.db.normalizeId("citizens", p.citizen) : null;
      if (!joiner || !inviteJoins(invite).some((j) => j.citizen === joiner)) refuse("BAD_PAYLOAD", "A gift goes to someone who joined on the invitation.");
      if (invite.gift.given.some((g) => g.citizen === joiner)) refuse("ALREADY_GIVEN", "That gift was already given.");
      if (p.giver !== invite.maker || p.micros !== invite.gift.micros || p.mode !== invite.gift.mode || p.mode !== currentMode()) {
        refuse("BAD_PAYLOAD", "A gift is the invitation's own, from its maker, in these books.");
      }
      if (invite.gift.funding !== "sovereign" && invite.gift.heldMicros < invite.gift.micros) refuse("NOTHING_SET_ASIDE", "Nothing is set aside for that place.");
    },
    async apply(ctx, event) {
      const p = event.payload as { invite: Id<"invites">; citizen: Id<"citizens">; micros: number; mode: MoneyMode };
      const invite = (await ctx.db.get("invites", p.invite)) as Doc<"invites">;
      const gift = invite.gift!;
      await ctx.db.patch("invites", invite._id, {
        gift: {
          ...gift,
          heldMicros: gift.funding === "sovereign" ? 0 : gift.heldMicros - p.micros,
          given: [...gift.given, { citizen: p.citizen, at: event.at, event: event._id }],
        },
      });
      await creditTokens(ctx, { citizen: p.citizen, mode: p.mode, micros: p.micros, event: event._id, kind: "giftIn" });
      return null;
    },
  },

  /**
   * A citizen paid at Stripe for the gifts an invitation will carry, because
   * their balance was short (LAWS/civil/money.md, "Building tokens"). Written
   * only by the Stripe webhook. The payment splits on the books as a token
   * purchase does; the balance it buys is held for the places, in no
   * citizen's balance, until the code is made and people join.
   */
  "invite.funded": {
    law: "LAWS/civil/money.md",
    authors: { citizens: false, system: ["stripe"] },
    visibility: "private",
    async check(ctx, draft) {
      if (draft.reality !== "main") refuse("NO_MONEY_HERE", "Only the main reality takes payments.");
      const p = obj(draft.payload);
      const money = LAW.civil.money;
      const priceCents = cents(p.priceCents, false);
      const uses = p.uses;
      if (typeof uses !== "number" || !Number.isInteger(uses) || uses < 1 || uses > LAW.civil.citizenship.inviteCodeMaxUses) {
        refuse("BAD_USES", `An invitation is good for 1 to ${LAW.civil.citizenship.inviteCodeMaxUses} people.`);
      }
      const gift = inviteGiftMicros();
      if (gift === 0 || p.giftMicros !== gift || priceCents * MICROS_PER_CENT !== uses * gift) {
        refuse("BAD_AMOUNT", "An invitation's gifts cost exactly the law's gift for each place.");
      }
      const split = tryTokenSplit(priceCents, money.tokenSurcharge, money.reserveShare);
      if (split === null) refuse("BELOW_COST", "That payment would sell tokens below cost.");
      if (p.reserveCents !== split.reserveCents || p.surchargeCents !== split.surchargeCents) refuse("BAD_SPLIT", "The payment must split exactly as the law says.");
      paymentMode(p);
      stripeIds(p, ["eventId", "sessionId"]);
      await payloadCitizen(ctx, p);
    },
    async apply(ctx, event) {
      const p = event.payload as { citizen: string; uses: number; giftMicros: number; priceCents: number; reserveCents: number; surchargeCents: number; mode: MoneyMode; stripe: StripeIds };
      const citizen = p.citizen as Id<"citizens">;
      const base = { event: event._id, at: event.at, mode: p.mode, stripe: { eventId: p.stripe.eventId, mode: p.mode } };
      const what = `an invitation's gifts for ${p.uses} ${p.uses === 1 ? "person" : "people"}`;
      if (p.reserveCents > 0) await postReserve(ctx, { ...base, kind: "reserve_share", amountCents: p.reserveCents, memo: `Reserve's share of ${what}` });
      if (p.surchargeCents > 0) await postTreasury(ctx, { ...base, kind: "surcharge", amountCents: p.surchargeCents, memo: `Surcharge on ${what}` });
      const credit = p.priceCents * MICROS_PER_CENT;
      const payment = await rememberPayment(ctx, event, { citizen, mode: p.mode, for: "gifts", paidCents: p.priceCents, creditMicros: credit, stripe: p.stripe });
      return await ctx.db.insert("invitePayments", { maker: citizen, mode: p.mode, uses: p.uses, giftMicros: p.giftMicros, heldMicros: credit, payment, event: event._id });
    },
  },

  /**
   * The sovereign minted a claim code from the CLI. The code itself is never
   * logged. A recovery code, for a citizen who lost their number, names the
   * citizen it signs in as (`citizen`, `name`); the founder's claim code names no one.
   */
  "claim.minted": {
    law: "LAWS/civil/citizenship.md",
    authors: { citizens: false, system: ["sovereign"] },
    visibility: "private",
    async check(ctx, draft) {
      const p = obj(draft.payload);
      if (p.citizen === undefined && p.name === undefined) return;
      const id = typeof p.citizen === "string" ? ctx.db.normalizeId("citizens", p.citizen) : null;
      const citizen = id ? await ctx.db.get("citizens", id) : null;
      if (!citizen || citizen.name !== p.name) refuse("BAD_PAYLOAD", "A recovery code names the citizen it signs in as, by id and name.");
    },
    async apply() {
      return null;
    },
  },

  /**
   * A citizen set or replaced their phone number (LAWS/civil/citizenship.md,
   * "Signing in"). Private to the citizen. The payload holds only the number's
   * keyed hash, never the number or any part of it. The apply keeps one
   * `phones` row per citizen; a later event replaces it, and this one stays.
   */
  "citizen.phone.set": {
    law: "LAWS/civil/citizenship.md",
    authors: { citizens: true, system: [] },
    visibility: "private",
    async check(ctx, draft) {
      if (draft.author.kind !== "citizen") refuse("NOT_PERMITTED", "A citizen sets their own number.");
      const p = obj(draft.payload);
      if (typeof p.hash !== "string" || !/^[0-9a-f]{64}$/.test(p.hash) || Object.keys(p).length !== 1) {
        refuse("BAD_PAYLOAD", "A phone number is recorded as its keyed hash and nothing else.");
      }
      const hash = p.hash;
      const holder = await ctx.db
        .query("phones")
        .withIndex("by_hash", (q) => q.eq("hash", hash))
        .first();
      if (holder && holder.citizen !== draft.author.id) refuse("NUMBER_TAKEN", "That number already signs in another citizen.");
    },
    async apply(ctx, event) {
      const citizen = (event.author as { kind: "citizen"; id: Id<"citizens"> }).id;
      const hash = (event.payload as { hash: string }).hash;
      const row = await ctx.db
        .query("phones")
        .withIndex("by_citizen", (q) => q.eq("citizen", citizen))
        .unique();
      if (row) await ctx.db.patch("phones", row._id, { hash, setAt: event.at, event: event._id });
      else await ctx.db.insert("phones", { citizen, hash, setAt: event.at, event: event._id });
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
      reasonText(p);
      const target = typeof p.target === "string" ? ctx.db.normalizeId("events", p.target) : null;
      const event = target ? await ctx.db.get("events", target) : null;
      if (!event || event.reality !== draft.reality) refuse("NO_SUCH_EVENT", "There is no such event to take down.");
      if (event.kind === "takedown" || event.kind === "takedown.lifted") refuse("BAD_TARGET", "A takedown notice cannot itself be taken down.");
      // Only content comes down: a build, an object, a post or a petition. A citizen's founding, money and the rest of the record cannot (charter, article 1.2).
      if (!["build.committed", "object.placed", "object.revised", "chat.posted", "petition.filed"].includes(event.kind)) {
        refuse("BAD_TARGET", "Only a build, a post or a petition can be taken down.");
      }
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
      const targetEvent = (await ctx.db.get("events", target)) as Doc<"events">;
      for (const o of await contentObjects(ctx, targetEvent)) if (!o.hiddenBy) {
        await clearBell(ctx, o._id);
        await ctx.db.patch("objects", o._id, { hiddenBy: event._id });
      }
      // A post taken down keeps its place in the channel and shows the reason in place of its words.
      const post = await ctx.db
        .query("chatPosts")
        .withIndex("by_event", (q) => q.eq("event", target))
        .first();
      if (post) await setPostTakedown(ctx, post._id, p.reason);
      // So does a petition on the docket: its number, author, date and status stay; its words do not show.
      const petition = await petitionNamed(ctx, target);
      if (petition) await ctx.db.patch("petitions", petition._id, { takenDown: p.reason });
      return null;
    },
  },

  /**
   * A takedown is lifted: the content comes back, and the takedown's own
   * notice and this one both stay in the record for good. Names the takedown
   * event. The thing can be taken down again later by a new takedown.
   */
  "takedown.lifted": {
    law: "charter",
    authors: { citizens: false, system: ["steward", "sovereign"] },
    visibility: "public",
    async check(ctx, draft) {
      const p = obj(draft.payload);
      reasonText(p);
      const id = typeof p.takedown === "string" ? ctx.db.normalizeId("events", p.takedown) : null;
      const takedown = id ? await ctx.db.get("events", id) : null;
      if (!takedown || takedown.reality !== draft.reality || takedown.kind !== "takedown") refuse("NO_SUCH_TAKEDOWN", "There is no such takedown.");
      const row = await liveTakedown(ctx, takedown);
      if (!row) refuse("NOT_DOWN", "That takedown has already been lifted.");
    },
    async apply(ctx, event) {
      const p = event.payload as { takedown: string };
      const takedown = (await ctx.db.get("events", ctx.db.normalizeId("events", p.takedown) as Id<"events">)) as Doc<"events">;
      const row = (await liveTakedown(ctx, takedown)) as Doc<"takedowns">;
      await ctx.db.delete("takedowns", row._id);
      const target = (await ctx.db.get("events", row.target)) as Doc<"events">;
      for (const o of await contentObjects(ctx, target)) {
        if (o.hiddenBy !== takedown._id) continue;
        // Another takedown that still stands may cover the same object (its making and a later revision): it stays hidden by that one.
        let still: Id<"events"> | undefined;
        for (const source of new Set([o.createdBy, o.updatedBy])) {
          const other = await ctx.db
            .query("takedowns")
            .withIndex("by_target", (q) => q.eq("target", source))
            .first();
          if (other) still = other.takedown;
        }
        await ctx.db.patch("objects", o._id, { hiddenBy: still });
      }
      const post = await ctx.db
        .query("chatPosts")
        .withIndex("by_event", (q) => q.eq("event", row.target))
        .first();
      if (post) await setPostTakedown(ctx, post._id, undefined);
      const petition = await petitionNamed(ctx, row.target);
      if (petition) {
        await ctx.db.patch("petitions", petition._id, { takenDown: undefined });
        if (petition.status === "accepted" && process.env.HOLO_DRAFT_DISPATCH_TOKEN) {
          await ctx.scheduler.runAfter(0, internal.billDrafts.wake, {});
        }
      }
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
      const id = await ctx.db.insert("objects", {
        reality: event.reality,
        kind: p.kind,
        data: p.data ?? null,
        position: p.position,
        owner: event.author,
        visibility: event.visibility,
        createdBy: event._id,
        updatedBy: event._id,
      });
      await stopBlocked(ctx, event, [id]);
      return id;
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
      if (object.carved) refuse("BAD_CAVE", "Only a checked cave call may change a cave.");
      if (object.motion) refuse("BAD_MOTION", "Use a checked build to revise a moving object.");
      if (object.feature?.kind.startsWith("portal_")) refuse("BAD_FEATURE", "Remove and rebuild a portal through checked plans.");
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
      await clearBell(ctx, id);
      await ctx.db.patch("objects", id, {
        ...(p.data !== undefined ? { data: p.data } : {}),
        ...(p.position !== undefined ? { position: p.position } : {}),
        visibility: event.visibility,
        updatedBy: event._id,
      });
      await stopBlocked(ctx, event, [id]);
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
      if (!motionEnabled && p.objects.some(o => o.motion !== undefined)) refuse("BAD_MOTION", "Motion is not available.");
      if (p.keptSand !== undefined) {
        const id = typeof p.keptSand === "string" ? ctx.db.normalizeId("sandBuilds", p.keptSand) : null;
        const sand = id ? await ctx.db.get("sandBuilds", id) : null;
        const author = draft.author;
        if (author.kind !== "citizen" || !sand || sand.reality !== draft.reality || sand.expiresAt <= Date.now()) {
          refuse("NO_SUCH_OBJECT", "Only a sand build still standing can be kept.");
        }
        const key = await ctx.db.query("visitorKeys").withIndex("by_joined_by", (q) => q.eq("joinedBy", author.id)).unique();
        if (!key || key.expiresAt <= Date.now() || (key.built !== sand._id && !key.earlier?.includes(sand._id))) {
          refuse("NOT_YOURS", "Only the person who joined through this build's link can keep it.");
        }
        if (compareValues(draft.payload as Value, keptSandPayload(sand)) !== 0) refuse("BAD_PAYLOAD", "A sand build stays exactly as it stood.");
      }
      if (p.objects.length + p.removals.length === 0) refuse("BAD_PAYLOAD", "A build changes something.");
      if (p.agent !== undefined && (typeof p.agent !== "object" || p.agent === null || typeof p.agent.model !== "string" || p.agent.model.length > LAW.civil.agents.maxModelNameCharacters)) {
        refuse("BAD_PAYLOAD", "A build's agent names its model as text.");
      }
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
      const changed: Id<"objects">[] = [];
      for (const o of p.objects) {
        const fields = {
          name: o.name,
          motion: o.motion,
          ...(o.cave ? { carved: true, data: o.cave } : {}),
          ...(o.mesh ? { mesh: o.mesh } : {}),
          ...(o.materials ? { materials: o.materials } : {}),
          rotation: o.rotation,
          scale: o.scale,
          instances: o.instances ?? undefined,
          plaque: o.plaque ?? undefined,
          ...(o.feature ? { feature: o.feature.faces.length ? o.feature : undefined } : {}),
          ...(p.agent ? { model: p.agent.model } : {}),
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
          changed.push(id);
          first ??= id;
        } else {
          const id = ctx.db.normalizeId("objects", o.object as string) as Id<"objects">;
          await clearBell(ctx, id);
          await ctx.db.patch("objects", id, { ...fields, position, updatedBy: event._id });
          changed.push(id);
          first ??= id;
        }
      }
      for (const raw of p.removals) {
        const id = ctx.db.normalizeId("objects", raw) as Id<"objects">;
        await clearBell(ctx, id);
        await ctx.db.patch("objects", id, { removedBy: event._id, updatedBy: event._id });
      }
      await stopBlocked(ctx, event, changed);
      // The permanent object now owns the files. The tide will find no row to wash away.
      if (p.keptSand) await ctx.db.delete("sandBuilds", p.keptSand);
      return first;
    },
  },

  /**
   * Money in: dues, or the sovereign covering a shortfall (the Hadean subsidy).
   * The reserve's share posts first; the rest goes to the treasury. Posted to
   * the books of this deployment's mode (live or sandbox).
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
      booksMode();
    },
    async apply(ctx, event) {
      const p = event.payload as { source: "dues" | "subsidy"; amountCents: number; memo: string };
      const { reserveCents, treasuryCents } = splitPayment(p.amountCents);
      const base = { event: event._id, at: event.at, memo: p.memo, mode: booksMode() };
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
      booksMode();
    },
    async apply(ctx, event) {
      const p = event.payload as { kind: "compute" | "storage" | "tokens"; amountCents: number; memo: string };
      await postTreasury(ctx, { kind: p.kind, amountCents: p.amountCents, event: event._id, at: event.at, memo: p.memo, mode: booksMode() });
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
      booksMode();
    },
    async apply(ctx, event) {
      const p = event.payload as {
        kind: "emergency_compute" | "emergency_storage" | "emergency_tokens";
        amountCents: number;
        memo: string;
      };
      await postReserve(ctx, { kind: p.kind, amountCents: p.amountCents, event: event._id, at: event.at, memo: p.memo, mode: booksMode() });
      return null;
    },
  },

  /**
   * A month of dues paid through Stripe. Written only by the Stripe webhook
   * (convex/payments.ts), authored by `stripe`, naming the citizen in the
   * payload. The reserve's share posts first, the rest to the treasury as
   * dues. A $0 month (a friends-and-family code) posts nothing. A citizen has
   * one dues subscription per mode; an event about another one, about a
   * subscription that has ended, or older than what is already recorded is
   * refused (and the webhook sets it aside).
   */
  "dues.paid": {
    law: "LAWS/civil/money.md",
    authors: { citizens: false, system: ["stripe"] },
    visibility: "private",
    async check(ctx, draft) {
      if (draft.reality !== "main") refuse("NO_MONEY_HERE", "Only the main reality takes payments.");
      const p = obj(draft.payload);
      cents(p.amountCents, true);
      if (!isTime(p.periodStart) || !isTime(p.periodEnd) || (p.periodEnd as number) < (p.periodStart as number)) {
        refuse("BAD_PAYLOAD", "Dues need the start and end of the month they pay for.");
      }
      const mode = paymentMode(p);
      stripeIds(p, ["eventId", "invoiceId", "customerId", "subscriptionId"]);
      const citizen = await payloadCitizen(ctx, p);
      await duesOrder(ctx, citizen, mode, p, "paid");
    },
    async apply(ctx, event) {
      const p = event.payload as DuesPayload & { amountCents: number; periodEnd: number };
      const citizen = p.citizen as Id<"citizens">;
      if (p.amountCents > 0) {
        const { reserveCents, treasuryCents } = splitPayment(p.amountCents);
        const base = { event: event._id, at: event.at, mode: p.mode, stripe: { eventId: p.stripe.eventId, mode: p.mode } };
        if (reserveCents > 0) await postReserve(ctx, { ...base, kind: "reserve_share", amountCents: reserveCents, memo: "Reserve's share of dues" });
        if (treasuryCents > 0) await postTreasury(ctx, { ...base, kind: "dues", amountCents: treasuryCents, memo: "Dues" });
        await rememberPayment(ctx, event, { citizen, mode: p.mode, for: "dues", paidCents: p.amountCents, creditMicros: 0, stripe: p.stripe });
      }
      const row = await duesRow(ctx, citizen, p.mode);
      const fresh = { subscriptionId: p.stripe.subscriptionId, subscriptionEnded: false, stripeAt: p.stripeAt, lapsedAt: undefined, updatedBy: event._id };
      if (row) {
        const same = row.subscriptionId === p.stripe.subscriptionId;
        await ctx.db.patch("dues", row._id, { ...fresh, paidThrough: same ? Math.max(row.paidThrough, p.periodEnd) : p.periodEnd });
      } else {
        await ctx.db.insert("dues", { citizen, mode: p.mode, paidThrough: p.periodEnd, ...fresh });
      }
      return null;
    },
  },

  /** A dues subscription was cancelled or went unpaid. Nothing is taken away for it yet. */
  "dues.lapsed": {
    law: "LAWS/civil/money.md",
    authors: { citizens: false, system: ["stripe"] },
    visibility: "private",
    async check(ctx, draft) {
      const p = obj(draft.payload);
      text(p, "reason", 200);
      const mode = paymentMode(p);
      stripeIds(p, ["eventId", "subscriptionId"]);
      if (typeof p.ended !== "boolean") refuse("BAD_PAYLOAD", "A lapse says whether the subscription ended.");
      const citizen = await payloadCitizen(ctx, p);
      await duesOrder(ctx, citizen, mode, p, "lapsed");
    },
    async apply(ctx, event) {
      const p = event.payload as DuesPayload & { ended: boolean };
      const citizen = p.citizen as Id<"citizens">;
      const row = await duesRow(ctx, citizen, p.mode);
      const change = {
        lapsedAt: event.at,
        subscriptionId: p.stripe.subscriptionId,
        subscriptionEnded: p.ended,
        stripeAt: p.stripeAt,
        updatedBy: event._id,
      };
      if (row) await ctx.db.patch("dues", row._id, change);
      else await ctx.db.insert("dues", { citizen, mode: p.mode, paidThrough: 0, ...change });
      return null;
    },
  },

  /**
   * A citizen bought building tokens through Stripe. Written only by the
   * Stripe webhook, authored by `stripe`, naming the citizen in the payload.
   * The payment splits three ways (LAWS/civil/money.md): the reserve's share
   * posts first, the surcharge goes to the treasury, and the cost part becomes
   * the citizen's own building balance in this mode's books, in no ledger.
   * The split is re-derived here from the amount Stripe charged, under the law
   * in force. The whole payment becomes balance, dollar for dollar.
   */
  "tokens.purchased": {
    law: "LAWS/civil/money.md",
    authors: { citizens: false, system: ["stripe"] },
    visibility: "private",
    async check(ctx, draft) {
      if (draft.reality !== "main") refuse("NO_MONEY_HERE", "Only the main reality takes payments.");
      const p = obj(draft.payload);
      const money = LAW.civil.money;
      const priceCents = cents(p.priceCents, false);
      if (typeof p.packUsd !== "number" || p.packUsd * 100 !== priceCents || !money.tokenPacksUsd.includes(p.packUsd)) {
        refuse("BAD_PACK", "There is no token pack at that price in the law in force.");
      }
      const split = tryTokenSplit(priceCents, money.tokenSurcharge, money.reserveShare);
      if (split === null) refuse("BELOW_COST", "That payment would sell tokens below cost.");
      if (
        p.reserveCents !== split.reserveCents ||
        p.surchargeCents !== split.surchargeCents ||
        p.creditMicros !== split.creditMicros ||
        p.roundingMicros !== undefined
      ) {
        refuse("BAD_SPLIT", "The payment must split exactly as the law says.");
      }
      paymentMode(p);
      stripeIds(p, ["eventId", "sessionId"]);
      await payloadCitizen(ctx, p);
    },
    async apply(ctx, event) {
      const p = event.payload as {
        citizen: string;
        priceCents: number;
        reserveCents: number;
        surchargeCents: number;
        creditMicros: number;
        mode: MoneyMode;
        packUsd: number;
        stripe: StripeIds;
      };
      const citizen = p.citizen as Id<"citizens">;
      const base = { event: event._id, at: event.at, mode: p.mode, stripe: { eventId: p.stripe.eventId, mode: p.mode } };
      // The reserve's share first, then the surcharge. The cost part enters neither ledger.
      if (p.reserveCents > 0) {
        await postReserve(ctx, { ...base, kind: "reserve_share", amountCents: p.reserveCents, memo: `Reserve's share of a $${p.packUsd} token pack` });
      }
      if (p.surchargeCents > 0) {
        await postTreasury(ctx, { ...base, kind: "surcharge", amountCents: p.surchargeCents, memo: `Surcharge on a $${p.packUsd} token pack` });
      }
      await creditTokens(ctx, { citizen, mode: p.mode, micros: p.creditMicros, event: event._id, kind: "purchase" });
      await rememberPayment(ctx, event, { citizen, mode: p.mode, for: "tokens", paidCents: p.priceCents, creditMicros: p.creditMicros, stripe: p.stripe });
      return null;
    },
  },

  /**
   * Stripe took back some or all of a payment Holo recorded: a refund or a
   * dispute. Holo only records what Stripe reports; nothing here starts a
   * refund. Appended only by the Stripe webhook, authored by `stripe`. The
   * effects are in `applyPaymentReversal`, the one place this policy lives.
   */
  "payment.reversed": {
    law: "LAWS/civil/money.md",
    authors: { citizens: false, system: ["stripe"] },
    visibility: "private",
    async check(ctx, draft) {
      if (draft.reality !== "main") refuse("NO_MONEY_HERE", "Only the main reality takes payments.");
      const p = obj(draft.payload) as unknown as ReversalPayload;
      if (p.reason !== "refund" && p.reason !== "dispute") refuse("BAD_PAYLOAD", 'A reversal is a "refund" or a "dispute".');
      paymentMode(p as unknown as Record<string, unknown>);
      stripeIds(p as unknown as Record<string, unknown>, ["eventId"]);
      const payment = typeof p.payment === "string" ? ctx.db.normalizeId("stripePayments", p.payment) : null;
      const row = payment ? await ctx.db.get("stripePayments", payment) : null;
      if (!row) refuse("NO_SUCH_PAYMENT", "A reversal names a payment the books counted.");
      const terms = await reversalTerms(ctx, row, p.reversedCents);
      if (
        p.citizen !== row.citizen ||
        p.mode !== row.mode ||
        p.for !== row.for ||
        p.paidCents !== row.paidCents ||
        p.reversedBeforeCents !== row.reversedCents ||
        p.clawbackMicros !== terms.clawbackMicros ||
        p.fromBalanceMicros !== terms.fromBalanceMicros ||
        !sameHolds(p.fromHolds, terms.fromHolds) ||
        p.shortfallMicros !== terms.shortfallMicros
      ) {
        refuse("BAD_PAYLOAD", "A reversal must match the payment it reverses.");
      }
    },
    async apply(ctx, event) {
      await applyPaymentReversal(ctx, event);
      return null;
    },
  },

  /**
   * The sovereign gives a citizen building balance, with a memo (friends and
   * family). No money came in, so no ledger entry. The balance lands in the
   * books of the deployment's current mode.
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
      booksMode();
    },
    async apply(ctx, event) {
      const p = event.payload as { citizen: string; micros: number };
      const citizen = ctx.db.normalizeId("citizens", p.citizen) as Id<"citizens">;
      await creditTokens(ctx, { citizen, mode: booksMode(), micros: p.micros, event: event._id, kind: "grant" });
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
      // Drawn at cost plus the surcharge in force (LAWS/civil/money.md).
      if (p.chargedMicros !== priceMicros(p.modelCostMicros, LAW.civil.money.tokenSurcharge)) {
        refuse("BAD_PAYLOAD", "A draw is priced at cost plus the surcharge in force.");
      }
    },
    async apply(ctx, event) {
      if (event.author.kind !== "citizen") refuse("NOT_PERMITTED", "Only a citizen's balance is drawn.");
      const p = event.payload as { chargedMicros: number };
      await drawDown(ctx, { citizen: event.author.id, micros: p.chargedMicros, event: event._id });
      return null;
    },
  },

  /**
   * What the built-in agent's own work used since the last charge
   * (LAWS/civil/money.md, "The built-in agent"), at cost plus the surcharge,
   * drawn from the balance as a check is: what is there, with any rest
   * recorded as shortfall. Each charge carries on from the one before (the
   * session row's billed cost), for the highest count OpenAI has confirmed
   * (billableCostMicros: a reading without a count adds nothing, and Holo's
   * estimate is never charged), so a reading counts once however often it
   * arrives, and a charge written through the log can bill nothing OpenAI's
   * count does not show. Private.
   */
  "agent.billed": {
    law: "LAWS/civil/money.md",
    authors: { citizens: true, system: [] },
    visibility: "private",
    async check(ctx, draft) {
      // No flag check: a reading that arrives after the agent is switched off is still charged.
      const p = obj(draft.payload);
      exactKeys(p, ["citizen", "session", "mode", "model", "costBeforeMicros", "costMicros", "priceMicros", "drawnMicros", "shortfallMicros", "consumedCents", "usage"], "A charge for the built-in agent");
      if (draft.author.kind !== "citizen" || p.citizen !== draft.author.id) refuse("BAD_PAYLOAD", "A charge names its own citizen.");
      const sessionId = typeof p.session === "string" ? ctx.db.normalizeId("builtinSessions", p.session) : null;
      const session = sessionId ? await ctx.db.get("builtinSessions", sessionId) : null;
      if (!session || session.citizen !== draft.author.id) refuse("BAD_PAYLOAD", "A charge names its citizen's own session.");
      const mode = booksMode();
      if (p.mode !== mode || p.mode !== session.mode) refuse("WRONG_MODE", "A session is charged in the books it started in, while they are this deployment's.");
      if (p.model !== session.model) refuse("BAD_PAYLOAD", "A charge names its session's model.");
      if (p.costBeforeMicros !== session.billedCostMicros) refuse("ALREADY_BILLED", "A charge carries on from the session's last one.");
      const cost = billableCostMicros(session);
      if (p.costMicros !== cost || cost <= session.billedCostMicros) refuse("BAD_PAYLOAD", "A charge is for what OpenAI's count shows the session used since its last charge.");
      if (p.consumedCents !== (session.consumedCents ?? null) || JSON.stringify(p.usage) !== JSON.stringify(session.usage ?? null)) {
        refuse("BAD_PAYLOAD", "A charge carries the readings it was priced from.");
      }
      const surcharge = LAW.civil.money.tokenSurcharge;
      const price = priceMicros(cost, surcharge) - priceMicros(session.billedCostMicros, surcharge);
      const drawn = Math.min(price, await available(ctx, draft.author.id, mode));
      if (p.priceMicros !== price || p.drawnMicros !== drawn || p.shortfallMicros !== price - drawn) {
        refuse("BAD_PAYLOAD", "A charge draws exactly what the money law prices, as far as the balance goes.");
      }
    },
    async apply(ctx, event) {
      const p = event.payload as { citizen: Id<"citizens">; session: Id<"builtinSessions">; costMicros: number; drawnMicros: number; shortfallMicros: number };
      if (p.drawnMicros > 0) await drawDown(ctx, { citizen: p.citizen, micros: p.drawnMicros, event: event._id });
      // Marks the row, however the event was written, so the next charge carries on from this one.
      const row = (await ctx.db.get("builtinSessions", p.session))!;
      await ctx.db.patch("builtinSessions", p.session, {
        billedCostMicros: p.costMicros, billedMicros: row.billedMicros + p.drawnMicros, shortfallMicros: row.shortfallMicros + p.shortfallMicros,
        lastBilledEvent: event._id,
      });
      return null;
    },
  },

  /**
   * A check made with a citizen's agent key, paid from their balance
   * (LAWS/civil/money.md, "Checks"): the time it ran at the law's rate a
   * second, plus the surcharge. Appended after the check finishes. When other
   * checks of theirs left the balance short in the meantime, it draws what is
   * there and records the shortfall. Private to the citizen.
   */
  "check.charged": {
    law: "LAWS/civil/money.md",
    authors: { citizens: true, system: [] },
    visibility: "private",
    async check(ctx, draft) {
      if (draft.author.kind !== "citizen") refuse("NOT_PERMITTED", "Only a citizen's check is charged.");
      const p = obj(draft.payload);
      text(p, "name", 200);
      text(p, "planHash", 200);
      if (typeof p.ms !== "number" || !Number.isSafeInteger(p.ms) || p.ms < 0) refuse("BAD_PAYLOAD", "A check's time is a whole number of milliseconds.");
      const price = checkPrice(p.ms);
      const mode = booksMode();
      if (p.mode !== mode) refuse("WRONG_MODE", "A check is charged in this deployment's books.");
      const have = await available(ctx, draft.author.id, mode);
      const drawn = Math.min(price.priceMicros, have);
      if (p.costMicros !== price.costMicros || p.priceMicros !== price.priceMicros || p.drawnMicros !== drawn || p.shortfallMicros !== price.priceMicros - drawn) {
        refuse("BAD_PAYLOAD", "A check is charged exactly as the money law prices it.");
      }
    },
    async apply(ctx, event) {
      if (event.author.kind !== "citizen") refuse("NOT_PERMITTED", "Only a citizen's check is charged.");
      const p = event.payload as { drawnMicros: number };
      if (p.drawnMicros > 0) await drawDown(ctx, { citizen: event.author.id, micros: p.drawnMicros, event: event._id });
      return null;
    },
  },

  /**
   * A balance restated once, dollar for dollar, when a dollar paid became a
   * dollar of balance (LAWS/civil/money.md). Recorded as a gift for the
   * difference, never lowering a balance. Written only by `tokens:restate`.
   */
  "tokens.restated": {
    law: "LAWS/civil/money.md",
    authors: { citizens: false, system: ["steward"] },
    visibility: "private",
    async check(ctx, draft) {
      const p = obj(draft.payload);
      text(p, "memo", 500);
      const id = typeof p.citizen === "string" ? ctx.db.normalizeId("citizens", p.citizen) : null;
      if (!id || !(await ctx.db.get("citizens", id))) refuse("NO_SUCH_CITIZEN", "There is no such citizen.");
      const mode = booksMode();
      if (p.mode !== mode) refuse("WRONG_MODE", "A restatement is made in this deployment's books.");
      const done = await ctx.db
        .query("events")
        .withIndex("by_kind_citizen", (q) => q.eq("reality", "main").eq("kind", "tokens.restated").eq("payload.citizen", id))
        .filter((q) => q.eq(q.field("payload.mode"), mode))
        .first();
      if (done) refuse("ALREADY_RESTATED", "That balance was already restated.");
      const owed = (await restatedBalance(ctx, id, mode)) - (await available(ctx, id, mode));
      if (typeof p.micros !== "number" || owed <= 0 || p.micros !== owed) refuse("BAD_AMOUNT", "A restatement gives exactly the difference, and only when it raises the balance.");
    },
    async apply(ctx, event) {
      const p = event.payload as { citizen: Id<"citizens">; micros: number; mode: MoneyMode };
      await creditTokens(ctx, { citizen: p.citizen, mode: p.mode, micros: p.micros, event: event._id, kind: "grant" });
      return null;
    },
  },

  /**
   * A citizen's post in a channel (LAWS/civil/speech.md). Public and
   * permanent: it cannot be edited or deleted, only taken down by the steward.
   */
  "chat.posted": {
    law: "LAWS/civil/speech.md",
    authors: { citizens: true, system: [] },
    visibility: "public",
    async check(ctx, draft) {
      const law = LAW.civil.speech;
      const p = obj(draft.payload);
      if (typeof p.channel !== "string" || !law.channels.includes(p.channel)) refuse("NO_SUCH_CHANNEL", "There is no such channel.");
      postProblem(p.text);
      if (draft.author.kind !== "citizen") refuse("NOT_PERMITTED", "Only citizens post.");
      const author = draft.author.id;
      const recent = await ctx.db
        .query("chatPosts")
        .withIndex("by_author_at", (q) => q.eq("author", author).gt("at", Date.now() - 60_000))
        .take(law.postsPerMinute);
      if (recent.length >= law.postsPerMinute) {
        refuse("SLOW_DOWN", `A citizen may post at most ${law.postsPerMinute} times a minute. Wait a moment, then post again.`);
      }
    },
    async apply(ctx, event) {
      if (event.author.kind !== "citizen") refuse("NOT_PERMITTED", "Only citizens post.");
      const p = event.payload as { channel: string; text: string };
      const citizen = await ctx.db.get("citizens", event.author.id);
      const post = await ctx.db.insert("chatPosts", {
        reality: event.reality,
        channel: p.channel,
        event: event._id,
        author: event.author.id,
        by: citizen?.name ?? "",
        at: event.at,
        text: p.text,
      });
      if (event.reality === "main" && p.text.includes("@") && await mentionsInForce(ctx)) {
        for (const name of mentionedNames(p.text)) {
          if (name === citizen?.name) continue;
          const recipient = await ctx.db.query("citizens").withIndex("by_name", (q) => q.eq("name", name)).unique();
          if (recipient) await ctx.db.insert("chatMentions", { recipient: recipient._id, post, read: false, hidden: false });
        }
      }
      return null;
    },
  },

  /**
   * A citizen's petition (LAWS/civil/petitions.md): public and permanent, on
   * the docket under its author's name. The payload carries its number, the
   * next after the newest on the docket, so the record itself says
   * "Petition 12". Two filed at once both read the newest number, so Convex
   * runs one again and it takes the next.
   */
  "petition.filed": {
    law: "LAWS/civil/petitions.md",
    authors: { citizens: true, system: [] },
    visibility: "public",
    async check(ctx, draft) {
      const law = LAW.civil.petitions;
      const p = obj(draft.payload);
      if (draft.author.kind !== "citizen") refuse("NOT_PERMITTED", "Only citizens file petitions.");
      petitionProblem(p.text);
      if (p.agent !== undefined) text(p, "agent", LAW.civil.agents.maxAgentNameCharacters);
      const newest = await ctx.db
        .query("petitions")
        .withIndex("by_reality_number", (q) => q.eq("reality", draft.reality))
        .order("desc")
        .first();
      if (p.number !== (newest?.number ?? 0) + 1) refuse("BAD_PAYLOAD", "A petition takes the next number on the docket.");
      const author = await ctx.db.get("citizens", draft.author.id);
      if (author?.role === "sovereign") return;
      const recent = await petitionsFiledInLastDay(ctx, draft.author.id, Date.now(), law.petitionsPerCitizenPerDay);
      if (recent.length >= law.petitionsPerCitizenPerDay) {
        refuse("PETITION_LIMIT", `You and your agents may file ${law.petitionsPerCitizenPerDay} petitions in any 24 hours. You can file again 24 hours after the oldest filing in that window.`);
      }
    },
    async apply(ctx, event) {
      if (event.author.kind !== "citizen") refuse("NOT_PERMITTED", "Only citizens file petitions.");
      const p = event.payload as { number: number; text: string; agent?: string };
      const citizen = await ctx.db.get("citizens", event.author.id);
      return await ctx.db.insert("petitions", {
        reality: event.reality,
        number: p.number,
        event: event._id,
        author: event.author.id,
        by: citizen?.name ?? "",
        ...(p.agent !== undefined ? { agent: p.agent } : {}),
        text: p.text,
        filedAt: event.at,
        status: "filed",
        history: [{ status: "filed", at: event.at, event: event._id }],
      });
    },
  },

  /**
   * Its author takes a petition back while nothing has been decided on it
   * (LAWS/civil/petitions.md). The petition stays in the record, marked
   * withdrawn. Names the filing event, and the number for people reading the log.
   */
  "petition.withdrawn": {
    law: "LAWS/civil/petitions.md",
    authors: { citizens: true, system: [] },
    visibility: "public",
    async check(ctx, draft) {
      const p = obj(draft.payload);
      if (draft.author.kind !== "citizen") refuse("NOT_PERMITTED", "Only a petition's author withdraws it.");
      const row = await petitionNamed(ctx, p.petition);
      if (!row || row.reality !== draft.reality || p.number !== row.number) refuse("NO_SUCH_PETITION", "There is no such petition.");
      if (row.author !== draft.author.id) refuse("NOT_YOUR_PETITION", "Only the citizen who filed a petition can withdraw it.");
      if (row.status !== "filed") refuse("NOT_WAITING", `Petition ${row.number} is no longer waiting, so it cannot be withdrawn.`);
    },
    async apply(ctx, event) {
      const row = (await petitionNamed(ctx, (event.payload as { petition: string }).petition)) as Doc<"petitions">;
      await ctx.db.patch("petitions", row._id, { status: "withdrawn", history: [...row.history, { status: "withdrawn", at: event.at, event: event._id }] });
      return null;
    },
  },

  /**
   * The steward's ruling on a petition (LAWS/civil/steward.md): public and
   * permanent, under the petition on the docket. Names the filing event and
   * the number, and carries the ruling, the model that made it, its token
   * usage, its cost in micro-dollars and the provider's request id. Only a
   * petition still waiting can be ruled, so a withdrawn one never is, and a
   * ruling is never replaced: a second one finds the petition no longer waiting.
   */
  "petition.ruled": {
    law: "LAWS/civil/steward.md",
    authors: { citizens: false, system: ["steward"] },
    visibility: "public",
    async check(ctx, draft) {
      const p = obj(draft.payload);
      rulingProblem(p);
      const row = await petitionNamed(ctx, p.petition);
      if (!row || row.reality !== draft.reality || p.number !== row.number) refuse("NO_SUCH_PETITION", "There is no such petition.");
      if (row.status !== "filed" || row.ruling !== undefined) refuse("NOT_WAITING", `Petition ${row.number} is no longer waiting, so it cannot be ruled on.`);
    },
    async apply(ctx, event) {
      const p = event.payload as RuledPayload;
      const row = (await petitionNamed(ctx, p.petition)) as Doc<"petitions">;
      await ctx.db.patch("petitions", row._id, {
        status: p.decision,
        history: [...row.history, { status: p.decision, at: event.at, event: event._id }],
        ruling: {
          event: event._id,
          at: event.at,
          decision: p.decision,
          changeKind: p.changeKind,
          summary: p.summary,
          reasons: p.reasons,
          costAndRisk: p.costAndRisk,
          charterClauses: p.charterClauses,
          lawFiles: p.lawFiles,
          model: p.model,
          costMicros: p.costMicros,
        },
      });
      if (p.decision === "accepted" && (p.changeKind === "natural_law" || p.changeKind === "civil_law") && process.env.HOLO_DRAFT_DISPATCH_TOKEN) {
        await ctx.scheduler.runAfter(0, internal.billDrafts.wake, {});
      }
      return null;
    },
  },

  /*
   * Bills and acts (LAWS/civil/bills.md). GitHub's signed webhooks report a
   * bill's pull request (convex/github.ts); `github` records those steps, the
   * steward records its own review, and the sovereign's enact job proclaims an
   * act or says where it stalled. Each names the petition's filing event, its
   * number and the pull request. Only a petition accepted as a change to
   * natural or civil law has bills, and only one with no bill merged yet takes
   * a new step.
   */
  "bill.opened": billKind(["github"], ["url", "branch", "headSha", "draft"]),
  "bill.ready": billKind(["github"], ["url", "branch", "headSha"]),
  "bill.drafting": billKind(["github"], ["url", "branch", "headSha"]),
  "bill.closed": billKind(["github"], ["url", "branch", "headSha"]),
  "bill.merged": billKind(["github"], ["url", "branch", "headSha", "mergeSha"]),
  "bill.reviewed": billKind(["steward"], ["url", "headSha", "checkRun", ...REVIEW_KEYS]),

  /**
   * An act is proclaimed (LAWS/civil/bills.md): the merged bill's commit is
   * running, and the law it carries takes effect now. Numbered in order, once
   * per commit. Written by the sovereign's enact job (acts.proclaim).
   */
  "act.enacted": {
    law: "LAWS/civil/bills.md",
    authors: { citizens: false, system: ["sovereign"] },
    visibility: "public",
    async check(ctx, draft) {
      const p = obj(draft.payload);
      exactKeys(p, [...BILL_REF_KEYS, "act", "sha", "description", "lawFiles"], "An act");
      const { petition, bill } = await billPetition(ctx, draft, p);
      if (typeof p.sha !== "string" || !SHA.test(p.sha)) refuse("BAD_PAYLOAD", "An act names its commit.");
      const twice = await ctx.db
        .query("acts")
        .withIndex("by_sha", (q) => q.eq("sha", p.sha as string))
        .first();
      if (twice) refuse("ACT_EXISTS", `Commit ${p.sha} is already act ${twice.number}.`);
      if (!bill || bill.state !== "merged" || bill.mergeSha !== p.sha || petition.status !== "merged") {
        refuse("NOT_MERGED", `Pull request ${String(p.pr)} is not a merged bill for petition ${petition.number} whose commit is ${p.sha}.`);
      }
      const newest = await ctx.db
        .query("acts")
        .withIndex("by_reality_number", (q) => q.eq("reality", draft.reality))
        .order("desc")
        .first();
      if (p.act !== (newest?.number ?? 0) + 1) refuse("BAD_PAYLOAD", "An act takes the next number.");
      if (typeof p.description !== "string" || p.description.trim().length === 0 || [...p.description].length > REVIEW_CAPS.description || CONTROL.test(p.description)) {
        refuse("BAD_PAYLOAD", "An act carries its description in plain text.");
      }
      const files = p.lawFiles;
      if (!Array.isArray(files) || files.length > REVIEW_CAPS.files || !files.every((f) => typeof f === "string" && LAW_FILE.test(f))) {
        refuse("BAD_PAYLOAD", "An act lists the law files it changes.");
      }
    },
    async apply(ctx, event) {
      const p = event.payload as { petition: string; number: number; pr: number; act: number; sha: string };
      const petition = (await petitionNamed(ctx, p.petition)) as Doc<"petitions">;
      const bill = (await billOf(ctx, event.reality, p.pr)) as Doc<"bills">;
      await ctx.db.insert("acts", { reality: event.reality, number: p.act, sha: p.sha, petition: p.number, petitionEvent: petition.event, pr: p.pr, event: event._id, at: event.at });
      await ctx.db.insert("deploys", { sha: p.sha, at: event.at, act: p.act });
      await ctx.db.patch("bills", bill._id, { state: "enacted", act: p.act, trail: [...bill.trail, { step: "enacted", at: event.at, event: event._id }] });
      await movePetition(ctx, petition, "enacted", event);
      return null;
    },
  },

  /**
   * The enact job could not put a commit into effect, and says at which step
   * (LAWS/civil/bills.md). Until a later commit is proclaimed, the old law
   * governs. Names the merged bill when the commit is one.
   */
  "act.stalled": {
    law: "LAWS/civil/bills.md",
    authors: { citizens: false, system: ["sovereign"] },
    visibility: "public",
    async check(ctx, draft) {
      const p = obj(draft.payload);
      exactKeys(p, ["sha", "step", "petition", "number", "pr"], "A stalled act");
      if (typeof p.sha !== "string" || !SHA.test(p.sha)) refuse("BAD_PAYLOAD", "A stall names its commit.");
      if (typeof p.step !== "string" || !STEP.test(p.step)) refuse("BAD_PAYLOAD", "A stall names its step in a few plain words.");
      if (p.petition === null && p.number === null && p.pr === null) return;
      const { bill } = await billPetition(ctx, draft, p);
      if (!bill || bill.state !== "merged" || bill.mergeSha !== p.sha) refuse("NOT_MERGED", `Pull request ${String(p.pr)} is not the merged bill whose commit is ${p.sha}.`);
    },
    async apply(ctx, event) {
      const p = event.payload as { sha: string; step: string; pr: number | null };
      if (p.pr === null) return null;
      const bill = (await billOf(ctx, event.reality, p.pr)) as Doc<"bills">;
      await ctx.db.patch("bills", bill._id, {
        stalled: { step: p.step, at: event.at, sha: p.sha, event: event._id },
        trail: [...bill.trail, { step: "stalled", at: event.at, event: event._id }],
      });
      return null;
    },
  },
};

function exactKeys(p: Record<string, unknown>, keys: readonly string[], what: string): void {
  if (Object.keys(p).sort().join() !== [...keys].sort().join()) refuse("BAD_PAYLOAD", `${what}'s fields are ${keys.join(", ")}.`);
}

async function billOf(ctx: QueryCtx, reality: Reality, pr: number): Promise<Doc<"bills"> | null> {
  return await ctx.db
    .query("bills")
    .withIndex("by_reality_pr", (q) => q.eq("reality", reality).eq("pr", pr))
    .unique();
}

/**
 * The petition and bill a bill or act event names. Refuses unless the
 * petition exists under that number, was accepted as a change to natural or
 * civil law, and the pull request, if already a bill, is that petition's.
 */
async function billPetition(ctx: QueryCtx, draft: Draft, p: Record<string, unknown>): Promise<{ petition: Doc<"petitions">; bill: Doc<"bills"> | null }> {
  const petition = await petitionNamed(ctx, p.petition);
  if (!petition || petition.reality !== draft.reality || p.number !== petition.number) refuse("NO_SUCH_PETITION", "There is no such petition.");
  const r = petition.ruling;
  if (!r || r.decision !== "accepted" || (r.changeKind !== "natural_law" && r.changeKind !== "civil_law")) {
    refuse("NOT_ACCEPTED", `Petition ${petition.number} was not accepted as a change to natural or civil law, so it has no bill.`);
  }
  if (!Number.isSafeInteger(p.pr) || (p.pr as number) < 1) refuse("BAD_PAYLOAD", "A bill names its pull request by number.");
  const bill = await billOf(ctx, draft.reality, p.pr as number);
  if (bill && bill.petition !== petition.number) refuse("WRONG_PETITION", `Pull request ${bill.pr} is the bill for petition ${bill.petition}.`);
  return { petition, bill };
}

/** Moves a petition to `status`, adding the step to its history, when that is a change. */
async function movePetition(ctx: MutationCtx, petition: Doc<"petitions">, status: Doc<"petitions">["status"], event: Written): Promise<void> {
  if (petition.status === status) return;
  await ctx.db.patch("petitions", petition._id, { status, history: [...petition.history, { status, at: event.at, event: event._id }] });
}

type BillKind = "bill.opened" | "bill.ready" | "bill.drafting" | "bill.closed" | "bill.merged" | "bill.reviewed";

/** One `bill.*` kind: its author, the fields it carries besides the petition and pull request, its check and its apply. */
function billKind(authors: readonly SystemActor[], fields: readonly string[]): KindRule {
  return {
    law: "LAWS/civil/bills.md",
    authors: { citizens: false, system: authors },
    visibility: "public",
    async check(ctx, draft) {
      const kind = draft.kind as BillKind;
      const p = obj(draft.payload);
      exactKeys(p, [...BILL_REF_KEYS, ...fields], `A ${kind} event`);
      const { petition, bill } = await billPetition(ctx, draft, p);
      if (!["accepted", "drafting", "under_test"].includes(petition.status)) {
        refuse("BILL_DONE", `Petition ${petition.number} already has a merged bill, so it takes no further bill.`);
      }
      if (kind === "bill.opened" && bill) refuse("BILL_EXISTS", `Pull request ${bill.pr} is already a bill.`);
      if (bill && ["closed", "merged", "enacted"].includes(bill.state)) refuse("BILL_CLOSED", `Pull request ${bill.pr} is closed.`);
      const pr = p.pr as number;
      if (typeof p.url !== "string" || !/^https:\/\/github\.com\/[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}\/pull\/\d{1,10}$/.test(p.url) || !p.url.endsWith(`/pull/${pr}`)) {
        refuse("BAD_PAYLOAD", "A bill's address is its pull request on GitHub.");
      }
      if ("branch" in p && (typeof p.branch !== "string" || !BILL_BRANCH.test(p.branch))) refuse("BAD_PAYLOAD", "A bill's branch starts with bill/.");
      if (typeof p.headSha !== "string" || !SHA.test(p.headSha)) refuse("BAD_PAYLOAD", "A bill names its head commit.");
      if (kind === "bill.opened" && typeof p.draft !== "boolean") refuse("BAD_PAYLOAD", "An opened bill says whether it is a draft.");
      if (kind === "bill.merged" && (typeof p.mergeSha !== "string" || !SHA.test(p.mergeSha))) refuse("BAD_PAYLOAD", "A merged bill names the commit the merge made.");
      if (kind === "bill.reviewed") {
        if (!Number.isSafeInteger(p.checkRun) || (p.checkRun as number) < 1) refuse("BAD_PAYLOAD", "A review names its check run.");
        if (bill?.reviews.some((r) => r.checkRun === p.checkRun)) refuse("DUPLICATE_REVIEW", `Check run ${String(p.checkRun)} is already recorded.`);
        const problem = reviewProblem(p);
        if (problem) refuse("BAD_PAYLOAD", `In a review, ${problem}.`);
      }
    },
    async apply(ctx, event) {
      const kind = event.kind as BillKind;
      const p = event.payload as {
        petition: string;
        number: number;
        pr: number;
        url: string;
        branch?: string;
        headSha: string;
        draft?: boolean;
        mergeSha?: string;
        checkRun?: number;
        verdict?: "pass" | "fail";
        gate?: Gate | null;
        grounds?: Ground[];
      };
      const petition = (await petitionNamed(ctx, p.petition)) as Doc<"petitions">;
      const step = ({ "bill.opened": "opened", "bill.ready": "ready", "bill.drafting": "drafting", "bill.closed": "closed", "bill.merged": "merged", "bill.reviewed": "reviewed" } as const)[kind];
      const bill = await billOf(ctx, event.reality, p.pr);
      // A review that could not be completed, or a gate that only makes the bill wait, decides nothing: the bill stays where it was.
      const outcome = kind === "bill.reviewed" ? reviewOutcome({ verdict: p.verdict!, gate: p.gate ?? null, grounds: p.grounds ?? [] }) : null;
      const decides = outcome !== "incomplete" && !(outcome === "stopped" && !REFUSING_GATES.includes(p.gate as Gate));
      const state: Doc<"bills">["state"] = !decides
        ? (bill?.state ?? "under_test")
        :
        kind === "bill.opened"
          ? p.draft
            ? "drafting"
            : "under_test"
          : kind === "bill.ready"
            ? "under_test"
            : kind === "bill.drafting"
              ? "drafting"
              : kind === "bill.closed"
                ? "closed"
                : kind === "bill.merged"
                  ? "merged"
                  : p.verdict === "pass"
                    ? "passed"
                    : "refused";
      const trail = { step, at: event.at, event: event._id };
      const review = kind === "bill.reviewed" ? [{ event: event._id, at: event.at, checkRun: p.checkRun as number, verdict: p.verdict as "pass" | "fail" }] : [];
      const fields = { state, headSha: p.headSha, ...(p.branch !== undefined ? { branch: p.branch } : {}), ...(p.mergeSha !== undefined ? { mergeSha: p.mergeSha } : {}) };
      if (bill) {
        await ctx.db.patch("bills", bill._id, { ...fields, trail: [...bill.trail, trail], reviews: [...bill.reviews, ...review] });
      } else {
        await ctx.db.insert("bills", {
          reality: event.reality,
          pr: p.pr,
          petition: p.number,
          petitionEvent: petition.event,
          url: p.url,
          branch: p.branch ?? null,
          openedAt: event.at,
          trail: [trail],
          reviews: review,
          ...fields,
        });
      }
      // The petition follows its newest bill: a draft is drafting; one sent to review, or passed, is under test;
      // a refusal or a bill closed unmerged leaves it accepted, waiting for its bill; a merge, merged.
      const status = state === "drafting" ? "drafting" : state === "under_test" || state === "passed" ? "under_test" : state === "merged" ? "merged" : "accepted";
      await movePetition(ctx, petition, status, event);
      return null;
    },
  };
}

/** What a `petition.ruled` event carries. */
export interface RuledPayload {
  /** The `petition.filed` event. */
  petition: string;
  number: number;
  decision: "accepted" | "declined";
  changeKind: "world" | "natural_law" | "civil_law" | null;
  summary: string;
  reasons: string;
  costAndRisk: string;
  charterClauses: string[];
  lawFiles: string[];
  model: string;
  usage: { inputTokens: number; cacheWrite5mTokens: number; cacheWrite1hTokens: number; cacheReadTokens: number; outputTokens: number };
  costMicros: number;
  requestId: string | null;
}

const RULED_KEYS = ["petition", "number", "decision", "changeKind", "summary", "reasons", "costAndRisk", "charterClauses", "lawFiles", "model", "usage", "costMicros", "requestId"];
const USAGE_KEYS = ["inputTokens", "cacheWrite5mTokens", "cacheWrite1hTokens", "cacheReadTokens", "outputTokens"];

/** Refuses a ruling's payload unless it has exactly the fields a checked ruling and its cost give, within the harness's caps. */
function rulingProblem(p: Record<string, unknown>): void {
  const bad = (what: string): never => refuse("BAD_PAYLOAD", `A ruling's ${what}.`);
  const keys = Object.keys(p).sort();
  if (keys.join() !== [...RULED_KEYS].sort().join()) bad(`fields are ${RULED_KEYS.join(", ")}`);
  if (p.decision !== "accepted" && p.decision !== "declined") bad('decision is "accepted" or "declined"');
  if (p.decision === "declined" ? p.changeKind !== null : !["world", "natural_law", "civil_law"].includes(p.changeKind as string)) {
    bad("kind of change is named when it is accepted, and only then");
  }
  for (const [key, cap] of [
    ["summary", STEWARD_CAPS.summary],
    ["reasons", STEWARD_CAPS.reasons],
    ["costAndRisk", STEWARD_CAPS.costAndRisk],
  ] as const) {
    const t = p[key];
    if (typeof t !== "string" || t.trim().length === 0 || [...t].length > cap) bad(`${key} is text of 1 to ${cap} characters`);
  }
  for (const key of ["charterClauses", "lawFiles"] as const) {
    const list = p[key];
    if (!Array.isArray(list) || list.length > STEWARD_CAPS.citations || !list.every((c) => typeof c === "string" && /^[A-Za-z0-9][A-Za-z0-9./_-]{0,120}$/.test(c))) {
      bad(`${key} is a list of at most ${STEWARD_CAPS.citations} citations`);
    }
  }
  if (!(p.lawFiles as string[]).every((f) => f.startsWith("LAWS/") && Object.prototype.hasOwnProperty.call(LAW_TEXTS, f.slice(5)))) bad("law files are files under LAWS/");
  if (typeof p.model !== "string" || !/^[a-z0-9][a-z0-9.-]{0,63}$/.test(p.model)) bad("model is a model id");
  const u = p.usage;
  if (typeof u !== "object" || u === null || Array.isArray(u)) bad("usage is the token counts");
  const usage = u as Record<string, unknown>;
  if (Object.keys(usage).sort().join() !== [...USAGE_KEYS].sort().join() || !USAGE_KEYS.every((k) => Number.isSafeInteger(usage[k]) && (usage[k] as number) >= 0)) {
    bad("usage is the token counts");
  }
  if (!Number.isSafeInteger(p.costMicros) || (p.costMicros as number) < 0) bad("cost is a whole number of micro-dollars");
  if (p.requestId !== null && (typeof p.requestId !== "string" || p.requestId.length > 200)) bad("request id is the provider's, or null");
}

/** The docket row of the petition whose filing event `raw` names, or null. */
async function petitionNamed(ctx: QueryCtx, raw: unknown): Promise<Doc<"petitions"> | null> {
  const id = typeof raw === "string" ? ctx.db.normalizeId("events", raw) : null;
  if (!id) return null;
  return await ctx.db
    .query("petitions")
    .withIndex("by_event", (q) => q.eq("event", id))
    .first();
}

/** Refuses a petition's text unless it is plain text the law of petitions allows. Expects it trimmed. */
function petitionProblem(text: unknown): void {
  const max = LAW.civil.petitions.maxPetitionCharacters;
  if (typeof text !== "string" || text.trim().length === 0) refuse("EMPTY_PETITION", "A petition needs some words.");
  if (text !== text.trim()) refuse("BAD_PAYLOAD", "A petition's text is trimmed before it is written.");
  // Counted as a post is (LAWS/civil/speech.md): an emoji counts once.
  if ([...text].length > max) refuse("PETITION_TOO_LONG", `A petition can be at most ${max} characters.`);
  if (CONTROL.test(text)) refuse("BAD_CHARACTERS", "A petition is plain text: letters, numbers, punctuation, spaces and line breaks.");
}

// Both petitions change the same file. Neither proclamation authorizes the other feature.
async function speechInForce(ctx: QueryCtx, feature: "mentions_petition" | "messages_petition") {
  const speech: Readonly<Record<string, unknown>> = LAW_FILES["civil/speech.md"];
  const petition = feature === "mentions_petition" ? 17 : 18;
  if (speech[feature] !== petition) return false;
  const act = await ctx.db.query("acts")
    .withIndex("by_reality_petition", q => q.eq("reality", "main").eq("petition", petition)).unique();
  if (!act) return false;
  const event = await ctx.db.get("events", act.event);
  return event?.kind === "act.enacted" && event.reality === "main" &&
    event.author.kind === "system" && event.author.name === "sovereign" &&
    event.payload.number === petition && event.payload.petition === act.petitionEvent &&
    event.payload.act === act.number && event.payload.sha === act.sha && event.payload.pr === act.pr &&
    Array.isArray(event.payload.lawFiles) && event.payload.lawFiles.includes("LAWS/civil/speech.md");
}

export const mentionsInForce = (ctx: QueryCtx) => speechInForce(ctx, "mentions_petition");
export const messagesInForce = (ctx: QueryCtx) => speechInForce(ctx, "messages_petition");

function mentionedNames(text: string) {
  const names = new Set<string>();
  const valid = new RegExp(LAW.civil.citizenship.namePattern);
  for (const [, name] of text.matchAll(/(?:^|[\s([{"'“‘])@([a-z0-9-]+)(?=$|[\s,!?;:)\]}"'”’…]|\.(?![\p{L}\p{M}\p{N}_-]))/gu)) {
    if (name && valid.test(name)) names.add(name);
  }
  return names;
}

async function setPostTakedown(ctx: MutationCtx, post: Id<"chatPosts">, takenDown: string | undefined) {
  await ctx.db.patch("chatPosts", post, { takenDown });
  // Bounded by the distinct names in a single post. Restoration preserves read state.
  const mentions = await ctx.db.query("chatMentions").withIndex("by_post_recipient", (q) => q.eq("post", post)).collect();
  for (const m of mentions) await ctx.db.patch("chatMentions", m._id, { hidden: takenDown !== undefined });
}

// Control characters, except the newline a post may break lines with.
const CONTROL = /[\u0000-\u0009\u000B-\u001F\u007F-\u009F]/;

/** Refuses a post's text unless it is plain text the law of speech allows. Expects it trimmed. */
export function postProblem(text: unknown): void {
  const max = LAW.civil.speech.maxPostCharacters;
  if (typeof text !== "string" || text.trim().length === 0) refuse("EMPTY_POST", "A post needs some words.");
  if (text !== text.trim()) refuse("BAD_PAYLOAD", "A post's text is trimmed before it is written.");
  // Count characters as people do, so an emoji counts once.
  if ([...text].length > max) refuse("POST_TOO_LONG", `A post can be at most ${max} characters.`);
  if (CONTROL.test(text)) refuse("BAD_CHARACTERS", "A post is plain text: letters, numbers, punctuation, spaces and line breaks.");
}

/** A takedown's or a lift's reason: plain text, trimmed, 1 to 2,000 characters. */
function reasonText(p: Record<string, unknown>): string {
  const reason = text(p, "reason", 2000);
  if (reason !== reason.trim()) refuse("BAD_PAYLOAD", "A reason is trimmed before it is written.");
  if (CONTROL.test(reason)) refuse("BAD_CHARACTERS", "A reason is plain text: letters, numbers, punctuation, spaces and line breaks.");
  return reason;
}

/**
 * The objects whose content an event put in the world: those it made, and
 * those it revised that still show its revision. A takedown hides these, and
 * lifting it shows them again.
 */
async function contentObjects(ctx: QueryCtx, event: Doc<"events">): Promise<Doc<"objects">[]> {
  const out = await ctx.db
    .query("objects")
    .withIndex("by_created_by", (q) => q.eq("createdBy", event._id))
    .take(100);
  const p = event.payload as { objects?: { kind?: unknown; object?: unknown }[]; object?: unknown } | null;
  const revised =
    event.kind === "build.committed" && Array.isArray(p?.objects)
      ? p.objects.filter((o) => o?.kind === "revise").map((o) => o.object)
      : event.kind === "object.revised"
        ? [p?.object]
        : [];
  for (const raw of revised) {
    const id = typeof raw === "string" ? ctx.db.normalizeId("objects", raw) : null;
    const o = id ? await ctx.db.get("objects", id) : null;
    if (o && o.updatedBy === event._id && !out.some((x) => x._id === o._id)) out.push(o);
  }
  return out;
}

/** The `takedowns` row a takedown event made, while it still stands; null once lifted. */
async function liveTakedown(ctx: QueryCtx, takedown: Doc<"events">): Promise<Doc<"takedowns"> | null> {
  const target = ctx.db.normalizeId("events", (takedown.payload as { target?: string }).target ?? "");
  if (!target) return null;
  const row = await ctx.db
    .query("takedowns")
    .withIndex("by_target", (q) => q.eq("target", target))
    .first();
  return row && row.takedown === takedown._id ? row : null;
}

type StripeIds = { eventId: string; subscriptionId?: string | null; paymentIntentId?: string | null; chargeId?: string | null };
type DuesPayload = { citizen: string; mode: MoneyMode; stripeAt: number; stripe: StripeIds & { subscriptionId: string } };

/** Gifts a reversal takes from one hold: a code's, or a paid invitation's whose code is not made yet. */
export interface HoldTake {
  invite?: Id<"invites">;
  paid?: Id<"invitePayments">;
  /** Taken back for Stripe. */
  takenMicros: number;
  /** What was left of a place the take emptied part of: back to the maker's balance, so nothing vanishes. */
  backMicros: number;
  /** The places the hold is good for after: on a code, everyone who joined plus the places still held. */
  usesAfter: number;
}

export interface ReversalTerms {
  /**
   * Building balance to take back for this part, and what could not be taken.
   * Tokens: from the buyer's balance first, then from gifts still held on
   * their own balance-funded codes, oldest code first. An invitation's gifts:
   * from what that code (or payment) still holds, then from the maker's
   * balance up to what those gifts put back there (the code closing, or an
   * earlier part refund). What was given, or spent,
   * counts as spent and is the shortfall.
   */
  clawbackMicros: number;
  /** Of the clawback, what came from the citizen's balance. */
  fromBalanceMicros: number;
  /** Of the clawback, what came from gifts held for places, and the places that closed. */
  fromHolds: HoldTake[];
  shortfallMicros: number;
}

export interface ReversalPayload extends ReversalTerms {
  citizen: string;
  mode: MoneyMode;
  /** The stripePayments row of the payment reversed, and what it was for. */
  payment: string;
  for: "tokens" | "dues" | "gifts";
  reason: "refund" | "dispute";
  paidCents: number;
  /** Already reversed before this event, and reversed by it, in cents. */
  reversedBeforeCents: number;
  reversedCents: number;
  stripe: StripeIds & { refundId?: string | null; disputeId?: string | null };
}

/**
 * What a payment's balance is worth now, in micro-dollars. A dollar paid is a
 * dollar of balance. A token purchase recorded before that bought less; once
 * its buyer's balance has been restated (`tokens:restate`) it counts at the
 * amount paid, and until then at what it bought. So a reversal never takes
 * back more than the purchase is now worth, nor less than was restated.
 */
export async function paymentCreditNow(ctx: QueryCtx, row: Doc<"stripePayments">): Promise<number> {
  const face = row.paidCents * MICROS_PER_CENT;
  if (row.for === "dues" || row.creditMicros >= face) return row.creditMicros;
  const restated = await ctx.db
    .query("events")
    .withIndex("by_kind_citizen", (q) => q.eq("reality", "main").eq("kind", "tokens.restated").eq("payload.citizen", row.citizen))
    .filter((q) => q.eq(q.field("payload.mode"), row.mode))
    .first();
  return restated ? face : row.creditMicros;
}

/**
 * Where an invitation paid for at Stripe holds its gifts now: on the payment
 * until its code is made, on the code after. `heldMicros` is 0 once the code
 * gave back what it held (cancelled or run out).
 */
export async function giftHold(
  ctx: QueryCtx,
  row: Doc<"stripePayments">,
): Promise<{ paid: Doc<"invitePayments">; invite: Doc<"invites"> | null; heldMicros: number } | null> {
  const paid = await ctx.db
    .query("invitePayments")
    .withIndex("by_payment", (q) => q.eq("payment", row._id))
    .unique();
  if (!paid) return null;
  if (paid.madeBy === undefined) return { paid, invite: null, heldMicros: paid.closedBy ? 0 : paid.heldMicros };
  const invites = await ctx.db
    .query("invites")
    .withIndex("by_maker", (q) => q.eq("maker", paid.maker))
    .take(1000);
  const invite = invites.find((i) => i.gift?.payment === paid._id) ?? null;
  return { paid, invite, heldMicros: invite?.gift && invite.gift.returnedBy === undefined ? invite.gift.heldMicros : 0 };
}

/**
 * Takes up to `want` from a hold of `held` whose places carry `each`: the
 * places it empties close, and what is left of a place it emptied only in
 * part goes back to the maker's balance (LAWS/civil/money.md, "Refunds and
 * disputes"), so nothing vanishes.
 */
function takeFromHold(held: number, each: number, want: number): { takenMicros: number; backMicros: number; placesLeft: number } {
  const takenMicros = Math.min(want, held);
  const after = held - takenMicros;
  const placesLeft = Math.floor(after / each);
  return { takenMicros, backMicros: after - placesLeft * each, placesLeft };
}

/** What a code gave back to its maker's balance when it was cancelled or ran out. */
async function returnedByCode(ctx: QueryCtx, invite: Doc<"invites"> | null): Promise<number> {
  const by = invite?.gift?.returnedBy;
  if (!by) return 0;
  const event = await ctx.db.get("events", by);
  const back = (event?.payload as { giftBackMicros?: unknown } | undefined)?.giftBackMicros;
  return typeof back === "number" ? back : 0;
}

/**
 * What earlier reversals of this payment did to its maker's balance: what they
 * took from it, and what they sent back to it from places emptied in part.
 */
async function reversedBefore(ctx: QueryCtx, row: Doc<"stripePayments">): Promise<{ takenMicros: number; backMicros: number }> {
  const earlier = await ctx.db
    .query("events")
    .withIndex("by_kind_citizen", (q) => q.eq("reality", "main").eq("kind", "payment.reversed").eq("payload.citizen", row.citizen))
    .filter((q) => q.eq(q.field("payload.payment"), row._id))
    .take(100);
  let takenMicros = 0;
  let backMicros = 0;
  for (const e of earlier) {
    const p = e.payload as { fromBalanceMicros?: number; fromHolds?: { backMicros?: number }[] };
    takenMicros += p.fromBalanceMicros ?? 0;
    for (const h of p.fromHolds ?? []) backMicros += h.backMicros ?? 0;
  }
  return { takenMicros, backMicros };
}

/**
 * What reversing `reversedCents` more of a payment takes back, and from where.
 * Balance comes back in proportion to the cents reversed, counted on the
 * running total so a full reversal returns exactly what the payment is worth
 * now. Never more than was paid. Only what no rule can reach is shortfall.
 */
export async function reversalTerms(ctx: QueryCtx, row: Doc<"stripePayments">, reversedCents: number): Promise<ReversalTerms> {
  if (!Number.isSafeInteger(reversedCents) || reversedCents <= 0 || row.reversedCents + reversedCents > row.paidCents) {
    refuse("BAD_AMOUNT", "A reversal takes back between one cent and what is left of the payment.");
  }
  const credit = await paymentCreditNow(ctx, row);
  const upTo = (c: number) => Math.floor((credit * c) / row.paidCents);
  const clawbackMicros = upTo(row.reversedCents + reversedCents) - upTo(row.reversedCents);
  const fromHolds: HoldTake[] = [];
  let fromBalanceMicros = 0;
  let rest = clawbackMicros;
  if (row.for === "tokens") {
    // The balance first.
    fromBalanceMicros = Math.min(rest, await available(ctx, row.citizen, row.mode));
    rest -= fromBalanceMicros;
    // Then gifts this balance set aside on the buyer's own codes and that no one took yet, oldest code first.
    if (rest > 0) {
      const codes = await ctx.db
        .query("invites")
        .withIndex("by_maker", (q) => q.eq("maker", row.citizen))
        .take(1000);
      const holding = codes
        .filter((i) => i.gift?.funding === "balance" && i.gift.mode === row.mode && i.gift.returnedBy === undefined && i.gift.heldMicros > 0)
        .sort((a, b) => a.madeAt - b.madeAt || a._creationTime - b._creationTime);
      for (const code of holding) {
        if (rest <= 0) break;
        const gift = code.gift!;
        const take = takeFromHold(gift.heldMicros, gift.micros, rest);
        fromHolds.push({ invite: code._id, takenMicros: take.takenMicros, backMicros: take.backMicros, usesAfter: inviteJoins(code).length + take.placesLeft });
        rest -= take.takenMicros;
      }
    }
  } else if (row.for === "gifts") {
    const hold = await giftHold(ctx, row);
    // What the code (or the payment, before its code) still holds for places no one took goes first.
    if (hold && hold.heldMicros > 0 && rest > 0) {
      const take = takeFromHold(hold.heldMicros, hold.paid.giftMicros, rest);
      fromHolds.push({
        ...(hold.invite ? { invite: hold.invite._id, usesAfter: inviteJoins(hold.invite).length + take.placesLeft } : { paid: hold.paid._id, usesAfter: take.placesLeft }),
        takenMicros: take.takenMicros,
        backMicros: take.backMicros,
      });
      rest -= take.takenMicros;
    }
    // Then the maker's balance, up to what this payment's gifts put there: what the code gave back
    // when it closed, and what earlier part refunds sent back from places they emptied in part.
    if (rest > 0 && hold) {
      const before = await reversedBefore(ctx, row);
      const room = (await returnedByCode(ctx, hold.invite)) + before.backMicros - before.takenMicros;
      fromBalanceMicros = Math.max(0, Math.min(rest, room, await available(ctx, row.citizen, row.mode)));
      rest -= fromBalanceMicros;
    }
  }
  return { clawbackMicros, fromBalanceMicros, fromHolds, shortfallMicros: rest };
}

/** Whether a payload's holds are exactly the ones the rule takes from, in order. */
function sameHolds(a: unknown, b: HoldTake[]): boolean {
  if (!Array.isArray(a) || a.length !== b.length) return false;
  const key = (h: Partial<HoldTake>) => [h.invite ?? null, h.paid ?? null, h.takenMicros, h.backMicros, h.usesAfter].join("|");
  return b.every((h, i) => key(a[i] as Partial<HoldTake>) === key(h));
}

/**
 * THE REVERSAL POLICY (proposed by the lead, for Andy to confirm). When Stripe
 * takes money back:
 * - building balance bought by it comes back, never below zero: from the
 *   balance, and from gifts it set aside that no one took (reversalTerms); the
 *   payload records where each part came from, and any shortfall;
 * - dues it paid for lapse now;
 * - the reserve is walled off and is not touched;
 * - the treasury records the whole reversed amount as a `reversal`, even if
 *   that takes it below zero.
 */
async function applyPaymentReversal(ctx: MutationCtx, event: Written): Promise<void> {
  const p = event.payload as ReversalPayload;
  const row = (await ctx.db.get("stripePayments", p.payment as Id<"stripePayments">)) as Doc<"stripePayments">;
  await ctx.db.patch("stripePayments", row._id, { reversedCents: row.reversedCents + p.reversedCents, updatedBy: event._id });
  // Places emptied close; what was left of a place emptied in part goes back to the maker.
  for (const h of p.fromHolds) {
    const gone = h.takenMicros + h.backMicros;
    if (h.invite) {
      const code = (await ctx.db.get("invites", h.invite)) as Doc<"invites">;
      await ctx.db.patch("invites", code._id, { uses: h.usesAfter, gift: { ...code.gift!, heldMicros: code.gift!.heldMicros - gone } });
    } else if (h.paid) {
      const paid = (await ctx.db.get("invitePayments", h.paid)) as Doc<"invitePayments">;
      await ctx.db.patch("invitePayments", paid._id, { uses: h.usesAfter, heldMicros: paid.heldMicros - gone, ...(h.usesAfter === 0 ? { closedBy: event._id } : {}) });
    }
  }
  // One change to the balance: what was taken from it, less what came back to it from part-emptied places.
  const net = p.fromHolds.reduce((sum, h) => sum + h.backMicros, 0) - p.fromBalanceMicros;
  if (net !== 0) await settleReversal(ctx, { citizen: row.citizen, mode: row.mode, micros: net, event: event._id });
  if (row.for === "dues") {
    const dues = await duesRow(ctx, row.citizen, row.mode);
    if (dues) await ctx.db.patch("dues", dues._id, { lapsedAt: event.at, updatedBy: event._id });
  }
  await postTreasury(ctx, {
    kind: "reversal",
    amountCents: p.reversedCents,
    event: event._id,
    at: event.at,
    mode: row.mode,
    memo: `Stripe took back ${p.reversedCents} cents of ${row.for === "tokens" ? "a token pack" : row.for === "gifts" ? "an invitation's gifts" : "a dues payment"} (${p.reason})`,
    stripe: { eventId: p.stripe.eventId, mode: row.mode },
  });
}

async function rememberPayment(
  ctx: MutationCtx,
  event: Written,
  a: { citizen: Id<"citizens">; mode: MoneyMode; for: "tokens" | "dues" | "gifts"; paidCents: number; creditMicros: number; stripe: StripeIds },
): Promise<Id<"stripePayments">> {
  return await ctx.db.insert("stripePayments", {
    mode: a.mode,
    citizen: a.citizen,
    for: a.for,
    paymentIntentId: a.stripe.paymentIntentId ?? undefined,
    chargeId: a.stripe.chargeId ?? undefined,
    paidCents: a.paidCents,
    creditMicros: a.creditMicros,
    reversedCents: 0,
    event: event._id,
    updatedBy: event._id,
  });
}

/** The citizen a payment event is about, named in its payload, who must exist. */
async function payloadCitizen(ctx: MutationCtx, p: Record<string, unknown>): Promise<Id<"citizens">> {
  const id = typeof p.citizen === "string" ? ctx.db.normalizeId("citizens", p.citizen) : null;
  if (!id || !(await ctx.db.get("citizens", id))) refuse("NO_SUCH_CITIZEN", "A payment names a real citizen.");
  return id;
}

/**
 * Keeps one dues subscription per citizen per mode, in Stripe's own order:
 * refuses an event older than the newest one applied, one about another
 * subscription while this one is live, and a payment for a subscription that
 * has ended.
 */
async function duesOrder(ctx: MutationCtx, citizen: Id<"citizens">, mode: MoneyMode, p: Record<string, unknown>, what: "paid" | "lapsed") {
  if (!isTime(p.stripeAt)) refuse("BAD_PAYLOAD", "A dues event carries Stripe's time.");
  const subscription = (p.stripe as { subscriptionId: string }).subscriptionId;
  const row = await duesRow(ctx, citizen, mode);
  if (!row) return;
  if (row.stripeAt !== undefined && (p.stripeAt as number) < row.stripeAt) {
    refuse("STALE_EVENT", "Stripe sent this before a newer change that is already recorded.");
  }
  if (row.subscriptionId !== undefined && subscription !== row.subscriptionId) {
    const current = row.lapsedAt === undefined && !row.subscriptionEnded;
    if (what === "lapsed" || current) refuse("OTHER_SUBSCRIPTION", "This citizen's dues are on another subscription.");
  }
  if (what === "paid" && subscription === row.subscriptionId && row.subscriptionEnded) {
    refuse("SUBSCRIPTION_ENDED", "That dues subscription has ended.");
  }
}

async function duesRow(ctx: QueryCtx, citizen: Id<"citizens">, mode: MoneyMode) {
  return await ctx.db
    .query("dues")
    .withIndex("by_citizen_mode", (q) => q.eq("citizen", citizen).eq("mode", mode))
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
  if (p.mode !== currentMode()) refuse("WRONG_MODE", `This deployment keeps ${currentMode() ?? "no"} books, not ${p.mode}.`);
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
