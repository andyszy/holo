/**
 * Talking with the steward (LAWS/civil/steward.md): a citizen asks what a law
 * says, what a change would cost and risk, and for help putting a petition
 * into words. "A conversation with the steward is private to the citizen who
 * had it" (and the charter, article 2.5): the turns live in tables only the
 * citizen's own session reads, through queries that take no citizen id, and
 * never in the log. An agent sees only the answer to its message.
 * The cost of each answer is kept exactly in private and
 * reaches the public books only as part of the day's line (convex/stewardBooks.ts).
 *
 * A citizen has one ongoing conversation and may start a new one; the old one
 * stays stored and readable to them. A message is counted against the day's
 * allowance before the model is called, even if the call then fails.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { type ActionCtx, internalMutation, type MutationCtx, query, type QueryCtx } from "./_generated/server";
import { currentCitizen } from "./citizens";
import { requireLiveKey } from "./agents";
import { recordSignal } from "./agentDiagnostics";
import { refuse } from "./errors";
import { citizenAction, citizenMutation } from "./functions";
import { LAW, LAW_TEXTS } from "./law";
import { record, usedSince } from "./limits";
import { stewardInOffice } from "./office";
import { snapshot } from "./rulings";
import { answer, MAX_HISTORY_TURNS, type Answer, type ConversationTurn, type StewardResult } from "./steward";
import { recordSpend, spentThisMonth } from "./stewardBooks";
import { CHARTER_TEXT } from "../src/law/library";

const DAY_MS = 86_400_000;
// Control characters, except the newline a message may break lines with.
const CONTROL = /[\u0000-\u0009\u000B-\u001F\u007F-\u009F]/;

async function openConversation(ctx: QueryCtx, citizen: Id<"citizens">): Promise<Doc<"conversations"> | null> {
  const newest = await ctx.db
    .query("conversations")
    .withIndex("by_citizen_started", (q) => q.eq("citizen", citizen))
    .order("desc")
    .first();
  return newest && newest.endedAt === undefined ? newest : null;
}

async function turnsOf(ctx: QueryCtx, conversation: Id<"conversations">, cap = 500) {
  return await ctx.db
    .query("conversationTurns")
    .withIndex("by_conversation_at", (q) => q.eq("conversation", conversation))
    .take(cap);
}

/** How many messages the citizen may still send the steward in the 24 hours from now. */
async function leftToday(ctx: QueryCtx, citizen: Id<"citizens">, now: number): Promise<number> {
  const limit = LAW.civil.steward.stewardMessagesPerCitizenPerDay;
  return Math.max(0, limit - (await usedSince(ctx, citizen, "steward", now - DAY_MS, limit)).length);
}

function shownTurn(t: Doc<"conversationTurns">) {
  return { at: t.at, message: t.message, reply: t.reply, draftPetition: t.draftPetition, charterClauses: t.charterClauses, lawFiles: t.lawFiles };
}

/**
 * The signed-in citizen's own conversation with the steward: its turns, how
 * many messages are left today, and their earlier conversations. Null for a
 * visitor. It takes no arguments, so no one can ask for anyone else's.
 */
export const mine = query({
  args: {},
  handler: async (ctx) => {
    const me = await currentCitizen(ctx);
    if (!me) return null;
    const open = await openConversation(ctx, me._id);
    const earlier = await ctx.db
      .query("conversations")
      .withIndex("by_citizen_started", (q) => q.eq("citizen", me._id))
      .order("desc")
      .take(50);
    const past = [];
    for (const c of earlier) {
      if (c.endedAt === undefined) continue;
      const first = await ctx.db
        .query("conversationTurns")
        .withIndex("by_conversation_at", (q) => q.eq("conversation", c._id))
        .first();
      if (first) past.push({ id: c._id, startedAt: c.startedAt, firstMessage: first.message });
    }
    return {
      turns: open ? (await turnsOf(ctx, open._id)).map(shownTurn) : [],
      leftToday: await leftToday(ctx, me._id, Date.now()),
      perDay: LAW.civil.steward.stewardMessagesPerCitizenPerDay,
      maxCharacters: LAW.civil.steward.maxStewardMessageCharacters,
      past,
    };
  },
});

/** One of the signed-in citizen's earlier conversations, or null if it is not theirs. */
export const earlier = query({
  args: { id: v.id("conversations") },
  handler: async (ctx, { id }) => {
    const me = await currentCitizen(ctx);
    const c = me ? await ctx.db.get("conversations", id) : null;
    if (!me || !c || c.citizen !== me._id) return null;
    return { startedAt: c.startedAt, turns: (await turnsOf(ctx, c._id)).map(shownTurn) };
  },
});

/** Start a new conversation. The current one stays stored and readable to its citizen. */
export const startNew = citizenMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const open = await openConversation(ctx, ctx.citizen._id);
    if (open && (await turnsOf(ctx, open._id, 1)).length > 0) await ctx.db.patch("conversations", open._id, { endedAt: Date.now() });
    return null;
  },
});

/** The message as it will be sent, or a refusal in plain words. */
function cleanMessage(text: string): string {
  const max = LAW.civil.steward.maxStewardMessageCharacters;
  const clean = text.replace(/\r\n?/g, "\n").trim();
  if (clean.length === 0) refuse("EMPTY_MESSAGE", "Write something to the steward first.");
  if ([...clean].length > max) refuse("MESSAGE_TOO_LONG", `A message to the steward can be at most ${max} characters.`);
  if (CONTROL.test(clean)) refuse("BAD_CHARACTERS", "A message is plain text: letters, numbers, punctuation, spaces and line breaks.");
  return clean;
}

/**
 * Count the message and gather what the steward needs. Refuses, writing
 * nothing, when the steward is not in office, the message breaks the law, or
 * the day's messages are used up.
 */
export const begin = internalMutation({
  args: { citizen: v.id("citizens"), text: v.string(), key: v.optional(v.id("agentKeys")) },
  handler: async (ctx: MutationCtx, { citizen, text, key }) => {
    await requireLiveKey(ctx, key, citizen);
    if (!(await stewardInOffice())) refuse("NOT_IN_OFFICE", "The steward has not taken office yet.");
    const me = await ctx.db.get("citizens", citizen);
    if (!me) refuse("NOT_A_CITIZEN", "Visitors can look but not change anything. Sign in first.");
    const message = cleanMessage(text);
    const now = Date.now();
    const perDay = LAW.civil.steward.stewardMessagesPerCitizenPerDay;
    if ((await leftToday(ctx, citizen, now)) === 0) {
      refuse("STEWARD_LIMIT", `You can send the steward ${perDay} messages a day. You can write again 24 hours after your earliest message today.`);
    }
    // Counted now, before the call, so a call that fails cannot be retried forever.
    await record(ctx, citizen, "steward", 1, DAY_MS);
    const open = await openConversation(ctx, citizen);
    const conversation = open?._id ?? (await ctx.db.insert("conversations", { citizen, startedAt: now }));
    const kept = await ctx.db
      .query("conversationTurns")
      .withIndex("by_conversation_at", (q) => q.eq("conversation", conversation))
      .order("desc")
      .take(Math.floor(MAX_HISTORY_TURNS / 2));
    const history: ConversationTurn[] = [];
    for (const t of kept.reverse()) {
      history.push({ role: "citizen", text: t.message });
      history.push({ role: "steward", answer: { reply: t.reply, draftPetition: t.draftPetition, charterClauses: t.charterClauses, lawFiles: t.lawFiles } });
    }
    return { conversation, citizenName: me.name, message, history, state: await snapshot(ctx, now), spentThisMonthMicros: await spentThisMonth(ctx, now) };
  },
});

/** Record what the answer cost and, when it came back, store the turn. */
export const finish = internalMutation({
  args: { citizen: v.id("citizens"), conversation: v.id("conversations"), message: v.string(), result: v.any() },
  handler: async (ctx, args) => {
    const result = args.result as StewardResult<Answer>;
    const now = Date.now();
    const model = (result.ok ? result.spent.model : result.spent?.model) ?? process.env.HOLO_STEWARD_HELPER_MODEL?.trim() ?? "unknown";
    if (result.ok || result.spent) {
      const spent = result.ok ? result.spent : result.spent!;
      await recordSpend(ctx, { job: "answer", micros: spent.costMicros, worstCase: false, model, requestId: spent.requestId, ...(result.ok ? {} : { failure: result.code }) }, now);
    } else if (result.worstCaseMicros !== null) {
      await recordSpend(ctx, { job: "answer", micros: result.worstCaseMicros, worstCase: true, model, requestId: null, failure: result.code }, now);
    }
    try {
      await recordSignal(ctx, "steward", result.ok
        ? result.value.draftPetition ? "steward_draft_returned" : "steward_answer_only"
        : "steward_answer_failed");
    } catch (error) {
      console.error("Could not record aggregate steward outcome", error);
    }
    if (!result.ok) return null;
    const a = result.value;
    await ctx.db.insert("conversationTurns", {
      conversation: args.conversation,
      citizen: args.citizen,
      at: now,
      message: args.message,
      reply: a.reply,
      draftPetition: a.draftPetition,
      charterClauses: a.charterClauses,
      lawFiles: a.lawFiles,
      model,
      costMicros: result.spent.costMicros,
    });
    return null;
  },
});

/** What the citizen is told when the steward could not answer. Their message still counts toward the day. */
function failureWords(r: Extract<StewardResult<Answer>, { ok: false }>): string {
  if (r.code === "OVER_BUDGET") return "The steward has spent this month's budget, so it answers again next month.";
  if (r.code === "NOT_CONFIGURED" || r.code === "CHARTER_MISMATCH" || r.code === "UNKNOWN_MODEL") return "The steward is not answering right now.";
  if (r.retryable) return "The steward didn't answer in time. Try again in a minute; this message still counts toward today's.";
  return "The steward couldn't answer that. Try putting it another way; this message still counts toward today's.";
}

/** The citizen comes from the session or the agent key (`key`, checked again as the message is taken). Return only this turn's answer. */
export async function sendFor(ctx: ActionCtx, citizen: Id<"citizens">, text: string, key?: Id<"agentKeys">): Promise<Answer> {
  const job = await ctx.runMutation(internal.conversations.begin, { citizen, text, ...(key ? { key } : {}) });
  const result = await answer(
    { citizenName: job.citizenName, history: job.history, message: job.message },
    {
      charter: CHARTER_TEXT,
      laws: LAW_TEXTS,
      state: job.state,
      limits: { maxPetitionCharacters: LAW.civil.petitions.maxPetitionCharacters, maxMessageCharacters: LAW.civil.steward.maxStewardMessageCharacters },
    },
    { budget: { spentThisMonthMicros: job.spentThisMonthMicros, budgetUsdPerMonth: LAW.civil.steward.stewardBudgetUsdPerMonth } },
  );
  await ctx.runMutation(internal.conversations.finish, { citizen, conversation: job.conversation, message: job.message, result });
  if (!result.ok) refuse("STEWARD_FAILED", failureWords(result));
  return result.value;
}

/** Send the steward a message as the signed-in citizen. The answer appears in `mine`. */
export const send = citizenAction({
  args: { text: v.string() },
  handler: async (ctx, { text }): Promise<null> => {
    await sendFor(ctx, ctx.citizen._id, text);
    return null;
  },
});
