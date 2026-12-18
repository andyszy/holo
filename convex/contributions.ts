/** Signed fork PRs request private qualification; only bill webhooks make bills official. */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import { internalAction, internalMutation, internalQuery, type QueryCtx } from "./_generated/server";
import { SHA } from "./billKinds";

const RECOVERY_MS = [5 * 60_000, 15 * 60_000] as const;
const REQUEST_WINDOW_MS = 25 * 60_000;
const CLAIM_HOLD_MS = 45 * 60_000;
const PRIVATE_REPO = "andyszy/holo-sovereign";

async function eligible(ctx: QueryCtx, petition: number): Promise<boolean> {
  const row = await ctx.db.query("petitions")
    .withIndex("by_reality_number", (q) => q.eq("reality", "main").eq("number", petition)).first();
  if (!row || row.takenDown !== undefined || row.ruling?.decision !== "accepted" ||
      (row.ruling.changeKind !== "natural_law" && row.ruling.changeKind !== "civil_law")) return false;
  const drafts = ctx.db.query("billDrafts").withIndex("by_number", (q) => q.eq("number", petition));
  for await (const draft of drafts) {
    if (draft.state === "active" || draft.state === "expired" || draft.state === "opened") return false;
  }
  return true;
}

export const receive = internalMutation({
  args: { delivery: v.string(), repository: v.string(), pr: v.number(), petition: v.number(), headSha: v.string(), bodyHash: v.string() },
  returns: v.string(),
  handler: async (ctx, a) => {
    if (!SHA.test(a.headSha) || !/^[0-9a-f]{64}$/.test(a.bodyHash) || !Number.isSafeInteger(a.pr) || a.pr < 1) throw new Error("Invalid contribution");
    if (await ctx.db.query("githubDeliveries").withIndex("by_delivery", (q) => q.eq("delivery", a.delivery)).first()) return "already recorded";
    let outcome = "not queued: petition is not awaiting a bill";
    if (await eligible(ctx, a.petition)) {
      const previous = await ctx.db.query("githubContributions").withIndex("by_pr", (q) => q.eq("pr", a.pr)).unique();
      if (previous?.headSha === a.headSha && previous.bodyHash === a.bodyHash && previous.nextRequestAt > Date.now()) {
        outcome = "already queued";
      } else {
        const details = {
          repository: a.repository, petition: a.petition, headSha: a.headSha, bodyHash: a.bodyHash,
          delivery: a.delivery, state: "queued" as const, nextRequestAt: Date.now() + REQUEST_WINDOW_MS,
          holdUntil: previous?.petition === a.petition && previous.holdUntil > Date.now()
            ? previous.holdUntil : Date.now() + CLAIM_HOLD_MS,
        };
        let id;
        if (previous) {
          await ctx.db.patch("githubContributions", previous._id, details);
          id = previous._id;
        } else {
          id = await ctx.db.insert("githubContributions", { pr: a.pr, ...details });
        }
        await ctx.scheduler.runAfter(0, internal.contributions.dispatch, { id, headSha: a.headSha, bodyHash: a.bodyHash });
        await ctx.scheduler.runAfter(RECOVERY_MS[0], internal.contributions.retry, { id, headSha: a.headSha, bodyHash: a.bodyHash, attempt: 0 });
        if (details.holdUntil !== previous?.holdUntil) {
          await ctx.scheduler.runAt(details.holdUntil, internal.billDrafts.wake, {});
        }
        outcome = "contribution queued";
      }
    }
    await ctx.db.insert("githubDeliveries", { delivery: a.delivery, event: "pull_request", at: Date.now(), outcome });
    return outcome;
  },
});

export const pending = internalQuery({
  args: { id: v.id("githubContributions"), headSha: v.string(), bodyHash: v.string() },
  handler: async (ctx, { id, headSha, bodyHash }) => {
    const row = await ctx.db.get("githubContributions", id);
    if (!row || row.state !== "queued" || row.headSha !== headSha || row.bodyHash !== bodyHash ||
        row.repository.toLowerCase() !== process.env.HOLO_BILLS_REPO?.trim().toLowerCase() ||
        !(await eligible(ctx, row.petition))) return null;
    return { repository: row.repository, pr: row.pr, head_sha: row.headSha, delivery: row.delivery };
  },
});

export const sent = internalMutation({
  args: { id: v.id("githubContributions"), headSha: v.string(), bodyHash: v.string() },
  handler: async (ctx, { id, headSha, bodyHash }) => {
    const row = await ctx.db.get("githubContributions", id);
    if (row?.headSha === headSha && row.bodyHash === bodyHash && row.state === "queued") {
      const holdUntil = Math.max(row.holdUntil, Date.now() + CLAIM_HOLD_MS);
      await ctx.db.patch("githubContributions", id, { state: "sent", holdUntil });
      if (holdUntil !== row.holdUntil) await ctx.scheduler.runAt(holdUntil, internal.billDrafts.wake, {});
    }
  },
});

export const retry = internalMutation({
  args: { id: v.id("githubContributions"), headSha: v.string(), bodyHash: v.string(), attempt: v.number() },
  handler: async (ctx, { id, headSha, bodyHash, attempt }) => {
    if (!Number.isSafeInteger(attempt) || attempt < 0 || attempt >= RECOVERY_MS.length) return;
    const row = await ctx.db.get("githubContributions", id);
    if (row?.headSha !== headSha || row.bodyHash !== bodyHash || row.state !== "queued") return;
    if (!(await eligible(ctx, row.petition))) return;
    await ctx.scheduler.runAfter(0, internal.contributions.dispatch, { id, headSha, bodyHash });
    const delay = RECOVERY_MS[attempt + 1];
    if (delay !== undefined) {
      await ctx.scheduler.runAfter(delay, internal.contributions.retry, { id, headSha, bodyHash, attempt: attempt + 1 });
    }
  },
});

export const dispatch = internalAction({
  args: { id: v.id("githubContributions"), headSha: v.string(), bodyHash: v.string() },
  handler: async (ctx, { id, headSha, bodyHash }) => {
    const token = process.env.HOLO_DRAFT_DISPATCH_TOKEN?.trim();
    if (!token) throw new Error("Contributor dispatch token is not configured");
    const contribution = await ctx.runQuery(internal.contributions.pending, { id, headSha, bodyHash });
    if (!contribution) return;
    const res = await fetch(`https://api.github.com/repos/${PRIVATE_REPO}/dispatches`, {
      method: "POST",
      redirect: "error",
      headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "Content-Type": "application/json", "User-Agent": "holo-contributions" },
      body: JSON.stringify({ event_type: "holo-contribution-ready", client_payload: contribution }),
    });
    if (res.status !== 204) throw new Error(`Contribution dispatch failed: HTTP ${res.status}`);
    await ctx.runMutation(internal.contributions.sent, { id, headSha, bodyHash });
  },
});
