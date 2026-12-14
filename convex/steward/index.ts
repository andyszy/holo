/**
 * The steward's harness core (build step nine). Plain TypeScript, no Convex
 * imports: it runs in a Convex action ("use node" is not needed; it uses only
 * fetch and Web Crypto), in vitest and in scripts/steward-try.ts.
 *
 * THE SEAM: what the joining code must do
 * ========================================
 *
 * The core decides nothing about storage, money or scheduling. It takes data
 * and returns data. The joining code owns everything else:
 *
 *   rule(petition, context, { budget }): Promise<StewardResult<Ruling>>
 *   answer(question, context, { budget }): Promise<StewardResult<Answer>>
 *
 * 1. Build the context (StewardContext) in the action:
 *    - charter: CHARTER_TEXT from src/law/library.ts (CHARTER.md byte for byte).
 *    - laws: LAW_TEXTS from convex/law.ts (every file under LAWS/).
 *    - state: population, treasury and reserve balances in cents (this
 *      deployment's books mode), petitions still waiting, today's date.
 *    - limits: the petition law's length cap, and
 *      LAW.civil.steward.maxStewardMessageCharacters.
 *
 * 2. Enforce the law before calling (LAWS/civil/steward.md):
 *    - Budget: pass { spentThisMonthMicros, budgetUsdPerMonth:
 *      LAW.civil.steward.stewardBudgetUsdPerMonth }. The core refuses with
 *      OVER_BUDGET, sending nothing, when the call's worst case could pass the
 *      budget (mayStart). Keep a running total in micro-dollars per calendar
 *      month (UTC, unless law says otherwise): the sum of every spent.costMicros,
 *      plus worstCaseMicros for each TIMEOUT or NETWORK failure, since those
 *      may be billed with no usage reported. Read the total and record the
 *      new spend in one mutation each side of the action; two calls in flight
 *      at once can each pass mayStart, so run rulings one at a time (they go
 *      in filing order anyway) and accept that answers may overlap by at most
 *      one call's worst case.
 *    - Messages: at most LAW.civil.steward.stewardMessagesPerCitizenPerDay per
 *      citizen per day. Count with convex/limits.ts (record a "steward" kind
 *      against the citizen's id) before calling answer, and count the message
 *      even when the call fails, so a failing call cannot be retried forever.
 *    - Length: the core refuses an over-long message or petition (BAD_INPUT)
 *      without spending, but the form should stop it first.
 *
 * 3. Rulings (rule):
 *    - Schedule a ruling when a petition is filed (ctx.scheduler.runAfter(0,
 *      ...)), one at a time, oldest waiting petition first.
 *    - On ok: append one event authored { kind: "system", name: "steward" },
 *      public, naming the petition, with the Ruling's fields, spent.model,
 *      spent.usage, spent.costMicros and spent.requestId. That event is the
 *      ruling on the docket. An accepted ruling leaves the petition waiting for
 *      its bill; nothing else changes.
 *    - On failure: leave the petition waiting. Retry later when retryable;
 *      otherwise show the sovereign the message. Never post a failure as a
 *      ruling.
 *
 * 4. Money, for every call that returns spent (failures included):
 *    - Append "treasury.spent" { kind: "tokens", amountCents:
 *      microsToCents(spent.costMicros), memo } (the ledger is whole cents; it
 *      rounds up, so the books never show less than was charged). The memo
 *      names the job, the petition number or "a private answer", the model
 *      and the exact micro-dollars.
 *    - While the treasury cannot carry it, the sovereign posts
 *      "payment.received" with source "subsidy" for the shortfall.
 *    - The reserve is never drawn for the steward's ordinary work.
 *
 * 5. Conversations (answer):
 *    - Private to the citizen: store each turn in a table only that citizen's
 *      queries read, visibility "private", never in the public log. Store the
 *      citizen's text as { role: "citizen", text } and the returned Answer
 *      unchanged as { role: "steward", answer }, and pass them back as
 *      `history` (oldest first). The core replays at most the last
 *      MAX_HISTORY_TURNS.
 *    - The cost of an answer is public on the treasury's books (the law says
 *      the books show each one), but the memo must not quote the conversation.
 *    - Answer.draftPetition goes into the filing form for the citizen to edit
 *      and file. The steward never files.
 *
 * 6. Settings, outside the repository, on the deployment:
 *    ANTHROPIC_API_KEY, HOLO_STEWARD_MODEL (rulings),
 *    HOLO_STEWARD_HELPER_MODEL (conversation), HOLO_CHARTER_SHA256
 *    (`shasum -a 256 CHARTER.md`). A missing one refuses with NOT_CONFIGURED.
 */
export { rule, answer, configure, JOBS, MAX_HISTORY_TURNS, API_VERSION } from "./harness";
export type { Env, StewardOptions } from "./harness";
export { charterClauses, sha256Hex } from "./charter";
export type { CharterClause } from "./charter";
export { PRICES, PRICES_CHECKED, costMicros, worstCaseMicros, mayStart, microsToCents, dollars } from "./prices";
export type { ModelPrice, BudgetVerdict } from "./prices";
export { rulingSchema, answerSchema, checkRuling, checkAnswer, CAPS } from "./schema";
export type * from "./types";
