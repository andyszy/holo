/**
 * What the Billing page reads: one citizen's own transactions, the card that
 * pays their dues, and the way to Stripe's customer portal to change it
 * (LAWS/civil/money.md).
 *
 * - Every read is the signed-in citizen's own, in this deployment's books
 *   (live or sandbox) only. A visitor gets nothing.
 * - The card is read live from Stripe each time and passed straight through:
 *   brand, last four digits and expiry. Nothing about a card is stored or
 *   logged here.
 * - The portal session is the only thing this file asks Stripe to create.
 *   The citizen changes their card, sees invoices or cancels dues there, on
 *   Stripe's own page; what Stripe then reports reaches the books only through
 *   the webhook in convex/payments.ts.
 */
import { ConvexError, type Infer, v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { query, type QueryCtx } from "./_generated/server";
import { currentCitizen } from "./citizens";
import { refuse } from "./errors";
import { citizenAction } from "./functions";
import { vMode } from "./ledgerKinds";
import { LIVE_SUBSCRIPTION, returnOrigin } from "./payments";
import { NOT_OPEN, StripeError, type StripeMode, stripeKey, stripeRequest } from "./stripe";
import { takenDownBuildNames } from "./takedowns";

// ---------------------------------------------------------------------------
// Transactions

/** Micro-dollars in a cent. Dues and refunds are in cents; balances in micro-dollars. */
const MICROS_PER_CENT = 10_000;

/** How many rows the page asks for at first, and the most it may ask for. */
export const FIRST_ROWS = 25;
export const MOST_ROWS = 500;

const vRow = v.object({
  /** The event that moved the money. */
  id: v.id("events"),
  at: v.number(),
  /** The event's place in the log, to order rows that share a time. */
  seq: v.number(),
  kind: v.union(
    v.literal("pack"),
    v.literal("gift"),
    v.literal("draw"),
    v.literal("check"),
    v.literal("dues"),
    v.literal("refund"),
    v.literal("dispute"),
    /** An invitation's gifts, set aside from the balance when its code was made. */
    v.literal("setAside"),
    /** An invitation's gifts, paid for at Stripe. Money paid; the balance is untouched. */
    v.literal("giftsPaid"),
    /** A gift that arrived with an invitation. */
    v.literal("giftIn"),
    /** One of your invitation's gifts, received by the person who joined. Nothing moves here: it was set aside or paid for already. */
    v.literal("giftGiven"),
    /** Unused invitation gifts, back in the balance. */
    v.literal("giftBack"),
  ),
  /**
   * What moved, in micro-dollars, signed from the citizen's side: a pack or a
   * gift adds to the building balance and a draw takes from it; dues are money
   * paid (zero for a month with nothing to pay). A refund or dispute undoes
   * its payment's row: building balance taken back for a token pack, money
   * returned for dues and for an invitation's gifts. A gift given moves
   * nothing here and carries the gift's amount.
   */
  micros: v.number(),
  /** A pack's price in dollars. */
  packUsd: v.optional(v.number()),
  /** For a draw: the event kind, which names what the draw paid for. */
  drawKind: v.optional(v.string()),
  /** A gift's memo, or the build or memo a draw carries, or a check's plan. */
  note: v.optional(v.string()),
  /** A gift that arrived: who gave it. A gift given: who received it. */
  who: v.optional(v.string()),
  /** An invitation's gifts: how many people it was for. */
  people: v.optional(v.number()),
  /** Dues: the start of the month paid for. */
  periodStart: v.optional(v.number()),
  /** A refund or dispute: what it took back of, and how much money Stripe took back, in cents. */
  for: v.optional(v.union(v.literal("tokens"), v.literal("dues"), v.literal("gifts"))),
  takenBackCents: v.optional(v.number()),
  /** A refund or dispute of an invitation's gifts: what it also moved in the building balance, signed, beside the money returned. */
  balanceMicros: v.optional(v.number()),
});
export type TransactionRow = Infer<typeof vRow>;

const vTransactions = v.object({ mode: vMode, rows: v.array(vRow), more: v.boolean() });
export type Transactions = Infer<typeof vTransactions>;

/** Newest first; rows at the same time in the log's order, newest first. */
export function newestFirst(a: Pick<TransactionRow, "at" | "seq">, b: Pick<TransactionRow, "at" | "seq">): number {
  return b.at - a.at || b.seq - a.seq;
}

/**
 * One list from several, each already newest first and each read one row past
 * `limit`: the newest `limit` rows of all of them, and whether there are more.
 */
export function mergeRows<R extends Pick<TransactionRow, "at" | "seq" | "id">>(lists: R[][], limit: number): { rows: R[]; more: boolean } {
  const seen = new Set<string>();
  const all = lists.flat().filter((r) => (seen.has(r.id) ? false : (seen.add(r.id), true)));
  all.sort(newestFirst);
  return { rows: all.slice(0, limit), more: all.length > limit };
}

const str = (x: unknown): string | undefined => (typeof x === "string" && x.trim() !== "" ? x.trim().slice(0, 200) : undefined);

/** What a draw paid for, when its event says: a build's name first, then its memo. */
function drawNote(payload: unknown): string | undefined {
  const p = (payload ?? {}) as Record<string, unknown>;
  return str(p.buildTitle) ?? str(p.title) ?? str(p.build) ?? str(p.memo);
}

/**
 * A balance entry as a row. Reversal entries are left out: the reversal's own
 * event is the row. So are the built-in agent's charges: each session is one
 * row (sessionRow).
 */
async function entryRow(ctx: QueryCtx, entry: Doc<"tokenEntries">, event: Doc<"events">, hidden: ReadonlySet<string>): Promise<TransactionRow | null> {
  const base = { id: event._id, at: entry.at, seq: event.seq, micros: entry.micros };
  const p = (event.payload ?? {}) as Record<string, unknown>;
  switch (entry.kind) {
    case "purchase":
      return { ...base, kind: "pack", ...(typeof p.packUsd === "number" ? { packUsd: p.packUsd } : {}) };
    case "grant":
      return { ...base, kind: "gift", ...(str(p.memo) ? { note: str(p.memo) } : {}) };
    case "draw": {
      if (event.kind === "check.charged") {
        const name = str(p.name);
        // A plan named after something since taken down shows without its name.
        return { ...base, kind: "check", ...(name && !hidden.has(name.replace(/ and \d+ more$/, "")) ? { note: name } : {}) };
      }
      const note = drawNote(event.payload);
      return { ...base, kind: "draw", drawKind: event.kind, ...(note ? { note } : {}) };
    }
    case "setAside":
      return { ...base, kind: "setAside", ...(typeof p.uses === "number" ? { people: p.uses } : {}) };
    case "giftIn": {
      if (event.kind === "welcome.gift") return { ...base, kind: "giftIn", who: "the sovereign" };
      const giver = typeof p.giver === "string" ? ctx.db.normalizeId("citizens", p.giver) : null;
      const name = giver ? (await ctx.db.get("citizens", giver))?.name : undefined;
      return { ...base, kind: "giftIn", ...(name ? { who: name } : {}) };
    }
    case "giftBack":
      return { ...base, kind: "giftBack" };
    case "reversal":
    case "agent":
      return null;
  }
}

/** The kinds of balance entry that are rows of their own. */
const ENTRY_ROWS = ["purchase", "grant", "draw", "setAside", "giftIn", "giftBack"] as const;

/**
 * A built-in agent session as one row: everything its charges drew from the
 * balance (the session's own total, never a sum of the charges read so far),
 * dated when it started. What the balance could not pay drew nothing.
 */
async function sessionRows(ctx: QueryCtx, citizen: Doc<"citizens">["_id"], mode: StripeMode, take: number): Promise<TransactionRow[]> {
  const sessions = await ctx.db
    .query("builtinSessions")
    .withIndex("by_citizen_started", (q) => q.eq("citizen", citizen))
    .order("desc")
    .filter((q) => q.and(q.eq(q.field("mode"), mode), q.gt(q.field("billedMicros"), 0)))
    .take(take);
  const rows: TransactionRow[] = [];
  for (const s of sessions) {
    const event = s.lastBilledEvent ? await ctx.db.get("events", s.lastBilledEvent) : null;
    if (event) rows.push({ id: event._id, at: s.startedAt, seq: event.seq, kind: "draw", drawKind: "agent.billed", micros: -s.billedMicros });
  }
  return rows;
}

/** Gifts the citizen's invitations gave, each as it was received, newest first. Bounded by the invitations read. */
async function giftsGiven(ctx: QueryCtx, maker: Doc<"citizens">, mode: StripeMode, take: number): Promise<TransactionRow[]> {
  const invites = await ctx.db
    .query("invites")
    .withIndex("by_maker", (q) => q.eq("maker", maker._id))
    .order("desc")
    .take(200);
  const rows: TransactionRow[] = [];
  for (const invite of invites) {
    if (!invite.gift || invite.gift.mode !== mode) continue;
    for (const g of invite.gift.given) {
      const event = await ctx.db.get("events", g.event);
      if (!event) continue;
      const name = (await ctx.db.get("citizens", g.citizen))?.name;
      rows.push({ id: event._id, at: g.at, seq: event.seq, kind: "giftGiven", micros: invite.gift.micros, ...(name ? { who: name } : {}) });
    }
  }
  rows.sort(newestFirst);
  return rows.slice(0, take);
}

function giftsPaidRow(event: Doc<"events">): TransactionRow {
  const p = event.payload as { priceCents: number; uses: number };
  return { id: event._id, at: event.at, seq: event.seq, kind: "giftsPaid", micros: -p.priceCents * MICROS_PER_CENT, people: p.uses };
}

function duesRow(event: Doc<"events">): TransactionRow {
  const p = event.payload as { amountCents: number; periodStart: number };
  return { id: event._id, at: event.at, seq: event.seq, kind: "dues", micros: p.amountCents === 0 ? 0 : -p.amountCents * MICROS_PER_CENT, periodStart: p.periodStart };
}

/**
 * A reversal as it moved this page's money. For a token pack, what left the
 * balance then: taken from it, less what part-emptied places sent back. A
 * place a code held already left the balance on its own row. The label
 * carries the amount Stripe took back.
 */
function reversalRow(event: Doc<"events">): TransactionRow {
  const p = event.payload as {
    reason: "refund" | "dispute"; for: "tokens" | "dues" | "gifts"; reversedCents: number;
    clawbackMicros?: number; fromBalanceMicros?: number; fromHolds?: { backMicros?: number }[];
  };
  const moved = p.fromBalanceMicros === undefined
    ? -(p.clawbackMicros ?? 0)
    : (p.fromHolds ?? []).reduce((sum, h) => sum + (h.backMicros ?? 0), 0) - p.fromBalanceMicros;
  const micros = p.for === "tokens" ? moved : p.reversedCents * MICROS_PER_CENT;
  const balance = p.for === "gifts" && p.fromBalanceMicros !== undefined && moved !== 0 ? { balanceMicros: moved } : {};
  return { id: event._id, at: event.at, seq: event.seq, kind: p.reason, micros, for: p.for, takenBackCents: p.reversedCents, ...balance };
}

/** The newest events of one kind that name this citizen, in one mode's books. */
async function citizenEvents(ctx: QueryCtx, kind: string, citizen: string, mode: StripeMode, take: number): Promise<Doc<"events">[]> {
  return await ctx.db
    .query("events")
    .withIndex("by_kind_citizen", (q) => q.eq("reality", "main").eq("kind", kind).eq("payload.citizen", citizen))
    .order("desc")
    .filter((q) => q.eq(q.field("payload.mode"), mode))
    .take(take);
}

/**
 * The signed-in citizen's own transactions in this deployment's books, newest
 * first: token packs, gifts, every draw on the balance, dues (months with
 * nothing to pay included) and money Stripe took back. Null for a visitor and
 * when payments are not open.
 */
export const transactions = query({
  args: { limit: v.optional(v.number()) },
  returns: v.union(v.null(), vTransactions),
  handler: async (ctx, args) => {
    const me = await currentCitizen(ctx);
    if (me === null) return null;
    const mode = stripeKey()?.mode ?? null;
    if (mode === null) return null;
    const limit = Math.min(MOST_ROWS, Math.max(1, Math.floor(args.limit ?? FIRST_ROWS)));
    const take = limit + 1;

    const hidden = await takenDownBuildNames(ctx, me._id);
    // Each kind of entry read through its own index, so many agent charges never crowd out the rest.
    const balanceRows: TransactionRow[][] = [];
    for (const kind of ENTRY_ROWS) {
      const entries = await ctx.db
        .query("tokenEntries")
        .withIndex("by_citizen_mode_kind", (q) => q.eq("citizen", me._id).eq("mode", mode).eq("kind", kind))
        .order("desc")
        .take(take);
      const rows: TransactionRow[] = [];
      for (const entry of entries) {
        const event = await ctx.db.get("events", entry.event);
        const row = event ? await entryRow(ctx, entry, event, hidden) : null;
        if (row) rows.push(row);
      }
      balanceRows.push(rows);
    }
    const sessions = await sessionRows(ctx, me._id, mode, take);
    const dues = (await citizenEvents(ctx, "dues.paid", me._id, mode, take)).map(duesRow);
    const reversals = (await citizenEvents(ctx, "payment.reversed", me._id, mode, take)).map(reversalRow);
    const giftsPaid = (await citizenEvents(ctx, "invite.funded", me._id, mode, take)).map(giftsPaidRow);
    const given = await giftsGiven(ctx, me, mode, take);
    const merged = mergeRows([...balanceRows, sessions, dues, reversals, giftsPaid, given], limit);
    return { mode, rows: merged.rows, more: merged.more };
  },
});

// ---------------------------------------------------------------------------
// The card, and Stripe's customer portal

export interface Card {
  brand: string;
  last4: string;
  expMonth: number;
  expYear: number;
}

type Json = Record<string, unknown>;
const objOf = (x: unknown): Json => (x !== null && typeof x === "object" && !Array.isArray(x) ? (x as Json) : {});

/** Brand, last four and expiry of a payment method Stripe expanded, and nothing else; null if it is not a card. */
export function cardOf(paymentMethod: unknown): Card | null {
  const card = objOf(objOf(paymentMethod).card);
  const { brand, last4, exp_month: expMonth, exp_year: expYear } = card;
  if (typeof brand !== "string" || typeof last4 !== "string" || !/^\d{4}$/.test(last4)) return null;
  if (typeof expMonth !== "number" || typeof expYear !== "number") return null;
  return { brand, last4, expMonth, expYear };
}

/**
 * The customer portal configuration Holo's sessions use: the one
 * scripts/stripe-setup.mjs made (metadata holo=portal), else the account's
 * default. Null when the account has neither, so the page offers no button.
 */
async function portalConfiguration(): Promise<string | null> {
  const list = await stripeRequest<{ data: Json[] }>("GET", "/v1/billing_portal/configurations", { active: true, limit: 100 });
  const ours = list.data.find((c) => objOf(c.metadata).holo === "portal") ?? list.data.find((c) => c.is_default === true);
  return typeof ours?.id === "string" ? ours.id : null;
}

/**
 * Whether Billing offers Stripe's page for changing the card or cancelling
 * dues: only when there is a card to change or running dues to cancel. Opening
 * a payment page makes a Stripe customer before anything is paid, so having a
 * customer is no sign of either.
 */
export function offersPortal(a: { configured: boolean; card: Card | null; runningDues: boolean }): boolean {
  return a.configured && (a.card !== null || a.runningDues);
}

/** The card that pays this customer's dues (the dues subscription's own, else the customer's default for invoices), and whether dues are running. */
async function duesCard(customerId: string): Promise<{ card: Card | null; runningDues: boolean }> {
  const subs = await stripeRequest<{ data: Json[] }>("GET", "/v1/subscriptions", {
    customer: customerId,
    status: "all",
    limit: 20,
    expand: ["data.default_payment_method"],
  });
  const dues = subs.data.filter((s) => objOf(s.metadata).holo_kind === "dues");
  const running = dues.find((s) => LIVE_SUBSCRIPTION.includes(String(s.status)));
  const runningDues = running !== undefined;
  const fromSubscription = cardOf(running?.default_payment_method);
  if (fromSubscription) return { card: fromSubscription, runningDues };
  const customer = await stripeRequest<Json>("GET", `/v1/customers/${encodeURIComponent(customerId)}`, { expand: ["invoice_settings.default_payment_method"] });
  if (customer.deleted === true) return { card: null, runningDues };
  return { card: cardOf(objOf(customer.invoice_settings).default_payment_method), runningDues };
}

async function readStripe<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (e) {
    if (e instanceof ConvexError) throw e;
    if (e instanceof StripeError) refuse(e.status === 503 ? "NOT_OPEN" : "STRIPE", e.status === 503 ? NOT_OPEN : "Stripe could not be reached. Try again in a moment.");
    throw e;
  }
}

/**
 * The card that pays the signed-in citizen's dues, read live from Stripe, and
 * whether Stripe's customer portal is there to change it. A citizen only ever
 * reads their own: the customer comes from the server's own records, never
 * from the browser.
 */
export const paymentMethod = citizenAction({
  args: {},
  handler: async (ctx): Promise<{ open: boolean; card: Card | null; canChange: boolean }> => {
    const account = stripeKey();
    if (!account) return { open: false, card: null, canChange: false };
    const customerId = await ctx.runQuery(internal.payments.customerFor, { citizen: ctx.citizen._id, mode: account.mode });
    if (customerId === null) return { open: true, card: null, canChange: false };
    return await readStripe(async () => {
      const [{ card, runningDues }, configuration] = await Promise.all([duesCard(customerId), portalConfiguration()]);
      return { open: true, card, canChange: offersPortal({ configured: configuration !== null, card, runningDues }) };
    });
  },
});

/**
 * A session on Stripe's customer portal for the signed-in citizen, where they
 * change the card that pays their dues, see invoices, or cancel dues at the end
 * of the paid month. It returns to this world's own /account page.
 */
export const startCardPortal = citizenAction({
  args: { origin: v.string() },
  handler: async (ctx, { origin }): Promise<{ url: string }> => {
    const account = stripeKey();
    if (!account) refuse("NOT_OPEN", NOT_OPEN);
    const back = returnOrigin(origin);
    const c = ctx.citizen;
    const customerId = await ctx.runQuery(internal.payments.customerFor, { citizen: c._id, mode: account.mode });
    if (customerId === null) refuse("NO_CUSTOMER", "Holo has no card of yours to change yet.");
    return await readStripe(async () => {
      const configuration = await portalConfiguration();
      if (configuration === null) refuse("NOT_OPEN", "Changing your card here is not open yet.");
      const session = await stripeRequest<{ url: string }>(
        "POST",
        "/v1/billing_portal/sessions",
        { customer: customerId, configuration, return_url: `${back}/account` },
        `holo-portal-${c._id}-${crypto.randomUUID()}`,
      );
      return { url: session.url };
    });
  },
});
