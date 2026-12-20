/**
 * The world's tables. The log (`events`) is the world; every other world table
 * is a view of it, written in the same transaction by convex/log.ts. Nothing
 * edits or deletes an event.
 */
import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

import { vInviteGift, vMode, vReserveKind, vStripeRef, vTokenEntryKind, vTreasuryKind } from "./ledgerKinds";
import { vAuthor, vBillState, vBillStep, vMeshFeature, vMotion, vObjectMesh, vPetitionStatus, vPoint, vReality, vRepairState, vRuling, vVisibility } from "./model";

export default defineSchema({
  // Private correspondence never advances the public log or clock. Names are permanent.
  mailboxes: defineTable({
    owner: v.string(), peer: v.string(),
    state: v.union(v.literal("new"), v.literal("incoming"), v.literal("sent"), v.literal("accepted"), v.literal("closed")),
    blocked: v.boolean(), unread: v.boolean(), latest: v.optional(v.id("letters")), at: v.number(),
  })
    .index("by_pair", ["owner", "peer"])
    .index("by_owner_unread_at", ["owner", "unread", "at"]),
  letters: defineTable({
    pair: v.string(), sender: v.string(), recipient: v.string(), text: v.string(),
  }).index("by_pair", ["pair"]).index("by_sender", ["sender"]),
  messageReports: defineTable({
    letter: v.id("letters"), sender: v.string(), reporter: v.string(), text: v.string(),
  }).index("by_letter", ["letter"]).index("by_reporter", ["reporter"]),

  /** The append-only log. Only `appendEvent` in convex/log.ts inserts here. */
  events: defineTable({
    reality: vReality,
    /** 1, 2, 3, ... per reality, with no gaps. */
    seq: v.number(),
    /** Server time in ms since the Unix epoch, never earlier than the event before. */
    at: v.number(),
    author: vAuthor,
    kind: v.string(),
    payload: v.any(),
    /** Fixed at write time. Never widened. */
    visibility: vVisibility,
    /** The law (a path under LAWS/, or "charter") or ruling this was made under. */
    law: v.string(),
  })
    .index("by_reality_seq", ["reality", "seq"])
    .index("by_reality_visibility_seq", ["reality", "visibility", "seq"])
    .index("by_kind", ["reality", "kind", "seq"])
    /** Events of one kind that name a citizen in their payload (money, invites): a citizen's own dues and refunds. */
    .index("by_kind_citizen", ["reality", "kind", "payload.citizen"]),

  /** One row per reality: the clock and the log's head. Written only by appendEvent. */
  clock: defineTable({
    reality: vReality,
    /** Sequence number of the newest event (0 before the first). */
    seq: v.number(),
    /** Server time of the newest event. */
    lastAt: v.number(),
    /** Server time of the first event. */
    genesisAt: v.number(),
  }).index("by_reality", ["reality"]),

  /** Takedowns, a view of `takedown` events: which events' content is hidden, and why. */
  takedowns: defineTable({
    reality: vReality,
    target: v.id("events"),
    takedown: v.id("events"),
    reason: v.string(),
  }).index("by_target", ["target"]),

  /**
   * Posts in channels (LAWS/civil/speech.md), a view of `chat.posted` events,
   * written only by its apply in kinds.ts. The author's name is copied in
   * because names never change, so reading a channel needs no lookups.
   */
  chatPosts: defineTable({
    reality: vReality,
    channel: v.string(),
    event: v.id("events"),
    author: v.id("citizens"),
    by: v.string(),
    at: v.number(),
    text: v.string(),
    /** The takedown's reason, set when a `takedown` event names this post. The post's own event is untouched. */
    takenDown: v.optional(v.string()),
  })
    .index("by_event", ["event"])
    .index("by_reality_channel_at", ["reality", "channel", "at"])
    .index("by_author_at", ["author", "at"]),

  chatMentions: defineTable({
    recipient: v.id("citizens"),
    post: v.id("chatPosts"),
    read: v.boolean(),
    hidden: v.boolean(),
  })
    .index("by_inbox", ["recipient", "read", "hidden"])
    .index("by_post_recipient", ["post", "recipient"]),

  /**
   * Petitions on the docket (LAWS/civil/petitions.md), a view of
   * `petition.filed` and `petition.withdrawn` events, written only by their
   * applies in kinds.ts. One row per petition; its text is never edited.
   */
  petitions: defineTable({
    reality: vReality,
    /** "Petition 12": given in order of filing, carried in the filing event, never reused. */
    number: v.number(),
    /** The `petition.filed` event. */
    event: v.id("events"),
    author: v.id("citizens"),
    /** The author's name, copied in because names never change. */
    by: v.string(),
    agent: v.optional(v.string()),
    text: v.string(),
    filedAt: v.number(),
    status: vPetitionStatus,
    /** Every change of status, oldest first, each with the event that made it. */
    history: v.array(v.object({ status: vPetitionStatus, at: v.number(), event: v.id("events") })),
    /** The takedown's reason, set when a `takedown` event names the filing. The filing event itself is untouched. Hides only the petitioner's words; a ruling stays. */
    takenDown: v.optional(v.string()),
    /** The steward's ruling, copied from its `petition.ruled` event. Set once, never replaced. */
    ruling: v.optional(vRuling),
  })
    .index("by_event", ["event"])
    .index("by_reality_number", ["reality", "number"])
    .index("by_reality_status_number", ["reality", "status", "number"])
    .index("by_author_filed", ["author", "filedAt"]),

  /**
   * Bills (LAWS/civil/bills.md): one row per pull request that names an
   * accepted petition, a view of the `bill.*` and `act.*` events, written only
   * by their applies in kinds.ts. The trail lists every step with its event;
   * a review's words stay in its `bill.reviewed` event, which the docket reads.
   */
  bills: defineTable({
    reality: vReality,
    /** The pull request's number. */
    pr: v.number(),
    /** The petition's number, and its filing event. */
    petition: v.number(),
    petitionEvent: v.id("events"),
    /** The pull request's address, built from the bills repository's name and the number, never taken from GitHub's payload. */
    url: v.string(),
    /** The head branch, `bill/...`, or null when the first step recorded was a review. */
    branch: v.union(v.string(), v.null()),
    state: vBillState,
    /** The newest head commit GitHub reported. */
    headSha: v.string(),
    /** The commit the merge made on main, once merged. */
    mergeSha: v.optional(v.string()),
    openedAt: v.number(),
    trail: v.array(v.object({ step: vBillStep, at: v.number(), event: v.id("events") })),
    /** Every review, oldest first, by its `bill.reviewed` event and the check run that carried it. */
    reviews: v.array(v.object({ event: v.id("events"), at: v.number(), checkRun: v.number(), verdict: v.union(v.literal("pass"), v.literal("fail")) })),
    /** The act's number, once proclaimed. */
    act: v.optional(v.number()),
    /** The newest failure to put the merged bill into effect. */
    stalled: v.optional(v.object({ step: v.string(), at: v.number(), sha: v.string(), event: v.id("events") })),
  })
    .index("by_reality_pr", ["reality", "pr"])
    .index("by_reality_petition", ["reality", "petition"])
    .index("by_merge_sha", ["mergeSha"]),

  /** Acts, a view of `act.enacted` events: numbered in the order they were proclaimed, one per commit. */
  acts: defineTable({
    reality: vReality,
    number: v.number(),
    sha: v.string(),
    petition: v.number(),
    petitionEvent: v.id("events"),
    pr: v.number(),
    event: v.id("events"),
    at: v.number(),
  })
    .index("by_sha", ["sha"])
    .index("by_reality_number", ["reality", "number"])
    .index("by_reality_petition", ["reality", "petition"]),

  /**
   * Commits put into effect on this deployment, newest last: each proclaimed
   * act, and each deploy of main the enact job recorded that was not an act.
   * The newest is the commit in force (acts.reviewGate). Never edited or deleted.
   */
  deploys: defineTable({
    sha: v.string(),
    at: v.number(),
    /** The act's number, or null for a deploy that proclaimed nothing. */
    act: v.union(v.number(), v.null()),
    publicRefusals: v.optional(v.literal(true)),
  }).index("by_at", ["at"]).index("by_public_refusals", ["publicRefusals"]),

  /**
   * GitHub webhook deliveries that reached the record, by GitHub's delivery id,
   * so a delivery sent twice is recorded once. Kept, like Stripe's events.
   */
  githubDeliveries: defineTable({
    delivery: v.string(),
    /** GitHub's event name: "pull_request" or "check_run". */
    event: v.string(),
    at: v.number(),
    /** What it did: the kind it appended, or why nothing was recorded. */
    outcome: v.string(),
    /** The steward's check run, for reviews: its cost goes on the books once. */
    checkRun: v.optional(v.number()),
  })
    .index("by_delivery", ["delivery"])
    .index("by_check_run", ["checkRun"]),

  /**
   * The steward's desk: at most one row, the petition it is ruling on now
   * (convex/rulings.ts). Taking it is a mutation, so two runs can never rule at
   * once; an expired desk may be taken even after a queue-wide pause.
   */
  stewardClaim: defineTable({
    number: v.number(),
    claimedAt: v.number(),
    expiresAt: v.number(),
    paused: v.optional(v.boolean()),
  }),

  /** Coalesce acceptances while a wake for the head of the queue is outstanding. */
  billWake: defineTable({ number: v.number(), nextAt: v.number() }),

  /** One attempt per petition, including lost workers. Never used as evidence of a bill. */
  billDrafts: defineTable({
    number: v.number(),
    runId: v.string(),
    spend: v.id("stewardSpend"),
    state: v.union(v.literal("active"), v.literal("expired"), v.literal("opened"), v.literal("failed"), v.literal("skipped")),
    pr: v.optional(v.number()),
    costMicros: v.optional(v.union(v.number(), v.null())),
  }).index("by_number", ["number"]).index("by_run", ["runId"]).index("by_state", ["state"]),

  /** Failed tries at ruling on one petition, until it is ruled or given up on. */
  rulingTries: defineTable({
    number: v.number(),
    tries: v.number(),
    /** Not before this time (the growing delay after a retryable failure). */
    nextTryAt: v.number(),
    /** Set when the runner stopped trying; the next filing or the hourly sweep clears it. */
    gaveUpAt: v.optional(v.number()),
    /** Hard failures and exhausted validation retries wait a day, even across filings. */
    cooldown: v.optional(v.boolean()),
    correction: v.optional(v.string()),
    lastCode: v.string(),
    lastMessage: v.string(),
  }).index("by_number", ["number"]),

  /**
   * What every call to the steward's model cost, in exact micro-dollars.
   * Private: no public query reads it. Rows for answers name no citizen. A
   * call that timed out is counted at its worst case for the budget and never
   * goes on the books (nothing came back to say it was billed).
   */
  stewardSpend: defineTable({
    at: v.number(),
    /** "2026-12", UTC: the budget's calendar month. */
    month: v.string(),
    /** "2026-12-14", UTC. */
    day: v.string(),
    job: v.union(v.literal("rule"), v.literal("answer"), v.literal("review"), v.literal("draft"), v.literal("repair")),
    /** The petition, for rulings and reviews of its bill. */
    petition: v.optional(v.number()),
    micros: v.number(),
    /** True when `micros` is the worst case of a call that never reported what it cost. */
    worstCase: v.boolean(),
    model: v.string(),
    requestId: v.union(v.string(), v.null()),
    /** The failure, when the call failed but was billed. */
    failure: v.optional(v.string()),
    /** pending: a ruling's or review's line not yet on the books; posted: on the books as its own line; daily: an answer, in its day's line; never: not billed. */
    onBooks: v.union(v.literal("pending"), v.literal("posted"), v.literal("daily"), v.literal("never")),
    /** The `treasury.spent` event of the line, once posted. */
    line: v.optional(v.id("events")),
  })
    .index("by_job_onBooks", ["job", "onBooks"])
    .index("by_month", ["month"]),

  /** The month's running total, every call counted (worst case for timeouts). The budget reads this. */
  stewardMonths: defineTable({ month: v.string(), micros: v.number() }).index("by_month", ["month"]),

  /** Each day's private answers, summed: what the daily line on the books posts. */
  stewardDays: defineTable({
    day: v.string(),
    answers: v.number(),
    micros: v.number(),
    posted: v.boolean(),
    /** The day's `treasury.spent` event, when its line came to at least a cent. */
    line: v.optional(v.id("events")),
  })
    .index("by_day", ["day"])
    .index("by_posted_day", ["posted", "day"]),

  /**
   * At most one row: micro-dollars spent but not yet on the books (positive),
   * or already paid ahead by rounding a ruling's line up to the cent (negative).
   * The books hold whole cents; this keeps their sum exact over time.
   */
  stewardCarry: defineTable({ micros: v.number() }),

  /**
   * A citizen's private session with the built-in agent. Only the ordinary
   * key's row id lives here. Its charges (agent.billed) are private events;
   * the chat and OpenAI's identifiers never enter the log.
   */
  builtinSessions: defineTable({
    citizen: v.id("citizens"),
    status: v.union(v.literal("starting"), v.literal("open"), v.literal("closing"), v.literal("closed")),
    key: v.id("agentKeys"),
    /** The books the session is charged in: this deployment's when it started. */
    mode: vMode,
    model: v.string(),
    openaiSession: v.optional(v.string()),
    vault: v.optional(v.string()),
    /** The last item fully relayed, never one still in progress. */
    cursor: v.optional(v.string()),
    usage: v.optional(v.object({ inputTokens: v.number(), cachedTokens: v.number(), outputTokens: v.number() })),
    consumedCents: v.optional(v.number()),
    /** The latest reading gave no count from OpenAI. Nothing is charged for it; a later count is. */
    uncounted: v.optional(v.boolean()),
    remoteStatus: v.optional(v.string()),
    remoteCreatedAt: v.optional(v.number()),
    /** What the tokens and sandbox time kept cost at list price. Shown to the operator, never charged. */
    estimateMicros: v.number(),
    /** What it has been charged up to (agent.billed): cost, then what was drawn and what the balance could not pay. */
    billedCostMicros: v.number(),
    billedMicros: v.number(),
    shortfallMicros: v.number(),
    /** The newest charge's event, for the session's one row on Billing. */
    lastBilledEvent: v.optional(v.id("events")),
    /** Messages sent to OpenAI whose outcome is not known yet (the Build line included). Closing waits for them. */
    inFlight: v.optional(v.number()),
    /**
     * The one turn the session may have outstanding at OpenAI: its message's
     * line, when it was taken, when its sending settled and whether OpenAI was
     * seen working on it. No other message is taken while it is here, so no
     * turn waits in OpenAI's queue to start after a stop.
     */
    turn: v.optional(v.object({
      line: v.id("builtinLines"),
      since: v.number(),
      settledAt: v.optional(v.number()),
      seen: v.optional(v.boolean()),
    })),
    /** A message has gone to OpenAI: until then the session has done no work and needs no count. */
    inputSent: v.optional(v.boolean()),
    /** When a message's delivery was last left unknown. */
    unknownSendAt: v.optional(v.number()),
    /** Holo asked OpenAI to make the session and never learned whether it did. Cleanup looks it up by its Holo id. */
    lostCreate: v.optional(v.boolean()),
    /** When OpenAI last gave a final count: the session stopped, nothing in flight, the count present. Only then is it deleted. */
    finalAt: v.optional(v.number()),
    /** A count OpenAI gave in other books than this deployment's, kept on the row and charged when those books are back. */
    otherBooks: v.optional(v.boolean()),
    /**
     * Work OpenAI may have done that Holo can no longer read or confirm. Holo
     * pays it, never the citizen (LAWS/civil/money.md). Fixed words, for the
     * operator; the remote session is left undeleted when no final count came.
     */
    unreconciled: v.optional(v.string()),
    /** Sending a message replaces the polling loop. Older generations stop without writing. */
    pumpGen: v.number(),
    pumpFailures: v.number(),
    startedAt: v.number(),
    lastActivityAt: v.number(),
    /** When the polling loop last wrote. The session's watch restarts a loop that has gone quiet. */
    lastPumpAt: v.optional(v.number()),
    /** When closing began: sandbox time stops counting here, and the watch takes over a close that never finished. */
    closingAt: v.optional(v.number()),
    /** Plans its agent left waiting, dropped when its key was revoked (closing, or closed). */
    droppedPlans: v.optional(v.number()),
    /** The watch moves an open session to closing here, and closes one that has not finished closing soon after. Absent on rows from before it. */
    deadlineAt: v.optional(v.number()),
    /** Polling loops the watch restarted in a row with none of them writing. */
    restarts: v.optional(v.number()),
    closingReason: v.optional(v.string()),
    closedAt: v.optional(v.number()),
    /** Remote ids not deleted yet, comma-separated. Deletion runs after closing and is retried a few times, each try reading and charging OpenAI's count first; after that the sovereign deletes them. */
    leftAtOpenAI: v.optional(v.string()),
    tidyTries: v.optional(v.number()),
    /** Which chain of deletion retries is current; a new chain (closing, or ids learned late) replaces the old one. */
    tidyGen: v.optional(v.number()),
    /** The deadline's two timers are scheduled. Absent on rows from before they were (see watchUnfinished). */
    timersSet: v.optional(v.boolean()),
  })
    .index("by_citizen_started", ["citizen", "startedAt"])
    .index("by_status_timers", ["status", "timersSet"])
    .index("by_key", ["key"])
    .index("by_unreconciled", ["unreconciled"]),

  /** Private to the session's citizen. Only relayed lines have an OpenAI item id. */
  builtinLines: defineTable({
    session: v.id("builtinSessions"),
    citizen: v.id("citizens"),
    at: v.number(),
    role: v.union(v.literal("person"), v.literal("agent"), v.literal("work"), v.literal("notice")),
    text: v.string(),
    final: v.boolean(),
    itemId: v.optional(v.string()),
    /** The Build line Holo sent for the citizen to start the session; the page labels it "Sent for you". */
    launch: v.optional(v.boolean()),
    /** A citizen's message: whether it reached OpenAI. Its line id is the request's idempotency key, kept on retry. */
    delivery: v.optional(v.union(v.literal("sending"), v.literal("delivered"), v.literal("failed"), v.literal("unknown"))),
  })
    .index("by_session_at", ["session", "at"])
    .index("by_session_item", ["session", "itemId"]),

  /**
   * A citizen's conversations with the steward (LAWS/civil/steward.md: private
   * to the citizen who had it). Never in the log. Only the citizen's own
   * session reads them, through queries that take no citizen id.
   */
  conversations: defineTable({
    citizen: v.id("citizens"),
    startedAt: v.number(),
    /** Set when the citizen starts a new one; the old one stays, readable to them. */
    endedAt: v.optional(v.number()),
  }).index("by_citizen_started", ["citizen", "startedAt"]),

  /** One exchange: the citizen's message and the steward's checked answer, stored together. */
  conversationTurns: defineTable({
    conversation: v.id("conversations"),
    citizen: v.id("citizens"),
    at: v.number(),
    message: v.string(),
    reply: v.string(),
    draftPetition: v.union(v.string(), v.null()),
    charterClauses: v.array(v.string()),
    lawFiles: v.array(v.string()),
    model: v.string(),
    /** Exact cost of the answer, shown to no one but its citizen. */
    costMicros: v.number(),
  }).index("by_conversation_at", ["conversation", "at"]),

  /**
   * The waitlist (LAWS/civil/citizenship.md): an email address and when it was
   * left, nothing else. Kept out of the log on purpose: the law promises to
   * delete an address when its owner asks, which the append-only log could
   * never do. Only internal functions read it; no public function returns an address.
   */
  waitlist: defineTable({
    email: v.string(),
    at: v.number(),
  })
    .index("by_email", ["email"])
    .index("by_at", ["at"]),

  /** Citizens: permanent id and name. Inserted only from a `citizen.founded` event. */
  citizens: defineTable({
    name: v.string(),
    role: v.union(v.literal("sovereign"), v.literal("citizen")),
    /** The event that founded this citizen. */
    foundedBy: v.optional(v.id("events")),
    foundedAt: v.number(),
    /** The citizen whose invite code made this one. Absent for the sovereign. */
    invitedBy: v.optional(v.id("citizens")),
  }).index("by_name", ["name"]),

  /**
   * Invite codes (LAWS/civil/citizenship.md). Only the keyed hash of a code is
   * kept; the code is shown once to its maker. convex/invites.ts inserts a row
   * in the same transaction as its `invite.made` event; after that only the
   * applies in kinds.ts change it (`invite.cancelled`, `citizen.founded`).
   * Read a row through `inviteUses`/`inviteJoins` in kinds.ts, which also
   * understand the older one-use shape.
   */
  invites: defineTable({
    maker: v.id("citizens"),
    hash: v.string(),
    madeAt: v.number(),
    expiresAt: v.number(),
    /** The `invite.made` event. */
    made: v.id("events"),
    cancelledAt: v.optional(v.number()),
    /** How many people the code is good for. Absent on a row from before shared codes, which was good for one. */
    uses: v.optional(v.number()),
    /** Everyone who joined on the code, oldest first. Absent on a row from before shared codes. */
    joined: v.optional(v.array(v.object({ citizen: v.id("citizens"), at: v.number() }))),
    /** A row from before shared codes: when its one use was spent, and the citizen it made. New rows never set these. */
    usedAt: v.optional(v.number()),
    usedBy: v.optional(v.id("citizens")),
    /**
     * The gift every place carries (LAWS/civil/citizenship.md), fixed when the
     * code is made. Absent on a code made before gifts: it carries none.
     */
    gift: v.optional(vInviteGift),
  })
    .index("by_hash", ["hash"])
    .index("by_maker", ["maker"]),

  /**
   * Invitations a citizen paid for at Stripe because their balance was short
   * (LAWS/civil/citizenship.md). A view of `invite.funded`, written only by the
   * applies in kinds.ts. The code is made only after the payment is recorded,
   * when its maker asks to see it (`invites.reveal`): its `invite.made` event
   * is `madeBy`, and the code's row names this payment in `gift.payment`.
   */
  invitePayments: defineTable({
    maker: v.id("citizens"),
    mode: vMode,
    uses: v.number(),
    /** Building balance each place carries, micro-dollars. */
    giftMicros: v.number(),
    /** What the payment still holds for places; it moves to the code when the code is made. */
    heldMicros: v.number(),
    payment: v.id("stripePayments"),
    event: v.id("events"),
    /** The `invite.made` event of the code made from this payment, once its maker asked to see it. */
    madeBy: v.optional(v.id("events")),
    /** Stripe took the payment back before the code was made. */
    closedBy: v.optional(v.id("events")),
  })
    .index("by_maker", ["maker"])
    .index("by_payment", ["payment"]),

  /**
   * A short hold while a citizen is on Stripe's page paying for an invitation,
   * so two tabs cannot start two payments. Bookkeeping, not the record.
   */
  inviteHolds: defineTable({
    citizen: v.id("citizens"),
    mode: vMode,
    uses: v.number(),
    until: v.number(),
  }).index("by_citizen_mode", ["citizen", "mode"]),

  /**
   * Plans whose check the citizen's balance could not pay for
   * (LAWS/civil/agents.md, "When the balance is short"). The plan and, once it
   * has run, the check's answer are kept as files. Bookkeeping, not the record:
   * the charge for a check that ran is a `check.charged` event. Owner only.
   */
  waitingChecks: defineTable({
    citizen: v.id("citizens"),
    key: v.id("agentKeys"),
    keyName: v.string(),
    planHash: v.string(),
    /** The plan's JSON. */
    plan: v.id("_storage"),
    /** What the plan builds, in a few words, for Billing. */
    name: v.string(),
    createdAt: v.number(),
    expiresAt: v.number(),
    state: v.union(v.literal("waiting"), v.literal("running"), v.literal("done")),
    startedAt: v.optional(v.number()),
    ranAt: v.optional(v.number()),
    /** The check's answer as JSON, kept while its draft is. */
    result: v.optional(v.id("_storage")),
    /** When the answer stops being given back: its draft's end. */
    resultUntil: v.optional(v.number()),
    /** Runs started; after the law's tries a failing plan stops waiting (convex/checks.ts `fail`). */
    attempts: v.optional(v.number()),
  })
    .index("by_citizen", ["citizen", "createdAt"])
    .index("by_key_plan", ["key", "planHash"])
    .index("by_key_state", ["key", "state"])
    .index("by_state", ["state", "createdAt"])
    .index("by_expires", ["expiresAt"]),

  /**
   * Each citizen's phone number (LAWS/civil/citizenship.md, "Signing in"), as
   * its keyed hash only: the number itself is never stored. A view of the
   * private `citizen.phone.set` events, written only by their apply in
   * kinds.ts. One row per citizen; a new number replaces the row, and the old
   * event stays in the log. No public query returns `hash`.
   */
  phones: defineTable({
    citizen: v.id("citizens"),
    /** keyedHash("phone", the number in E.164 form). */
    hash: v.string(),
    setAt: v.number(),
    /** The `citizen.phone.set` event. */
    event: v.id("events"),
  })
    .index("by_hash", ["hash"])
    .index("by_citizen", ["citizen"]),

  /**
   * One-time proofs that someone just typed the right texted code for a number
   * (convex/phone.ts). The proof itself goes back to the browser once and is
   * kept only as its keyed hash, beside the number's keyed hash. Spent once,
   * and gone within minutes either way. Bookkeeping, not the record.
   */
  phoneProofs: defineTable({
    hash: v.string(),
    phone: v.string(),
    expiresAt: v.number(),
  }).index("by_hash", ["hash"]),

  /**
   * Each citizen's dues status: a view of `dues.paid` and `dues.lapsed`, written
   * only by their apply in kinds.ts. Kept apart from `citizens`, whose rows
   * never change. Nothing is taken away from a lapsed citizen yet.
   */
  dues: defineTable({
    citizen: v.id("citizens"),
    /** Live or sandbox: the two are separate books and never mix. */
    mode: vMode,
    /** The one dues subscription this citizen has in this mode. */
    subscriptionId: v.optional(v.string()),
    /** That subscription was cancelled; nothing later about it reopens the dues. */
    subscriptionEnded: v.optional(v.boolean()),
    /** Stripe's `created` time (ms) of the newest event applied, so an older one never overwrites it. */
    stripeAt: v.optional(v.number()),
    /** Dues are paid through this time (ms). */
    paidThrough: v.number(),
    /** Set by `dues.lapsed`, cleared by the next paid month. */
    lapsedAt: v.optional(v.number()),
    updatedBy: v.id("events"),
  }).index("by_citizen_mode", ["citizen", "mode"]),

  /**
   * Each citizen's building balance, in micro-dollars (1,000,000 = one
   * dollar; a dollar paid is a dollar of balance). A view of the
   * log, written only by convex/tokens.ts from inside an event's `apply`.
   * It is the citizen's own prepaid building money, never treasury money.
   */
  tokenBalances: defineTable({
    citizen: v.id("citizens"),
    mode: vMode,
    micros: v.number(),
    updatedBy: v.id("events"),
  }).index("by_citizen_mode", ["citizen", "mode"]),

  /** Every change to a building balance, one row per event. Written only by convex/tokens.ts. */
  tokenEntries: defineTable({
    citizen: v.id("citizens"),
    mode: vMode,
    kind: vTokenEntryKind,
    /** Positive for what raises the balance, negative for what lowers it. */
    micros: v.number(),
    balanceAfterMicros: v.number(),
    at: v.number(),
    event: v.id("events"),
  })
    .index("by_citizen_mode", ["citizen", "mode"])
    .index("by_citizen_mode_kind", ["citizen", "mode", "kind"])
    .index("by_event", ["event"]),

  stripePayments: defineTable({
    mode: vMode,
    citizen: v.id("citizens"),
    for: v.union(v.literal("tokens"), v.literal("dues"), v.literal("gifts")),
    paymentIntentId: v.optional(v.string()),
    chargeId: v.optional(v.string()),
    paidCents: v.number(),
    /** Building credit the payment bought (tokens only). */
    creditMicros: v.number(),
    reversedCents: v.number(),
    event: v.id("events"),
    updatedBy: v.id("events"),
  })
    .index("by_mode_payment_intent", ["mode", "paymentIntentId"])
    .index("by_mode_charge", ["mode", "chargeId"]),

  /** A short hold while a citizen is on a dues Checkout page, so two tabs cannot start two subscriptions. */
  checkoutHolds: defineTable({
    citizen: v.id("citizens"),
    mode: vMode,
    until: v.number(),
  }).index("by_citizen_mode", ["citizen", "mode"]),

  /**
   * Stripe events already handled, so a redelivered event changes nothing.
   * Inserted in the same transaction as the log events it caused.
   */
  stripeEvents: defineTable({
    eventId: v.string(),
    type: v.string(),
    mode: v.union(v.literal("live"), v.literal("sandbox")),
    at: v.number(),
    /** What it did: the kinds of log event it appended, or why nothing was recorded. */
    outcome: v.string(),
    /** Money that arrived but could not be recorded: kept in sight until someone sorts it out. */
    setAside: v.optional(v.boolean()),
    amountCents: v.optional(v.number()),
    citizen: v.optional(v.string()),
  })
    .index("by_event_id", ["eventId"])
    .index("by_set_aside", ["setAside", "mode"]),

  /** One Stripe customer per citizen per mode, created on first use. */
  stripeCustomers: defineTable({
    citizen: v.id("citizens"),
    mode: v.union(v.literal("live"), v.literal("sandbox")),
    customerId: v.string(),
  })
    .index("by_citizen_mode", ["citizen", "mode"])
    .index("by_customer", ["customerId"]),

  /** Public case projection and the private one-attempt steward reservation. */
  repairs: defineTable({
    name: v.string(), by: v.string(), to: v.string(), text: v.string(), reasons: v.optional(v.string()), objector: v.optional(v.id("citizens")),
    object: v.id("objects"), version: v.id("events"), act: v.id("events"),
    maker: v.id("citizens"), repairer: v.id("citizens"), planHash: v.string(),
    notice: v.id("events"), eligibleAt: v.number(), last: v.id("events"),
    state: vRepairState,
    objection: v.optional(v.id("events")), appeal: v.optional(v.id("events")),
    decision: v.optional(v.id("events")), applied: v.optional(v.id("events")),
    reservation: v.optional(v.id("stewardSpend")),
  }).index("by_maker", ["maker"]).index("by_object", ["object"])
    .index("by_plan", ["repairer", "planHash", "version"])
    .index("by_applied", ["object", "applied"]),

  /** Outside the log. The row's creation time is the bell's cooldown clock. */
  tidebells: defineTable({
    object: v.id("objects"),
    notes: v.array(v.union(v.literal(0), v.literal(1), v.literal(2), v.literal(3))),
  }).index("by_object", ["object"]),

  /** Things in the world, as data. A view of the log. */
  objects: defineTable({
    reality: vReality,
    kind: v.string(),
    /** Shapes, materials and the rest, as data. Clients never run code from here. */
    data: v.any(),
    carved: v.optional(v.boolean()),
    position: vPoint,
    owner: vAuthor,
    visibility: vVisibility,
    createdBy: v.id("events"),
    updatedBy: v.id("events"),
    /** Set by a takedown; the record of what it was stays in the log. */
    hiddenBy: v.optional(v.id("events")),
    /** Set when its maker removed it (object.remove); the record stays in the log. */
    removedBy: v.optional(v.id("events")),
    // Built through the hooks (LAWS/natural/building.md). All data; no code reaches a client.
    name: v.optional(v.string()),
    /** A protected thing's handle (LAWS/civil/protected.md). */
    handle: v.optional(v.string()),
    /** The checked mesh: GLB and recipe source in file storage, and what was measured. */
    mesh: v.optional(vObjectMesh),
    /** Slot -> validated material graph. */
    materials: v.optional(v.any()),
    rotation: v.optional(v.array(v.number())),
    scale: v.optional(v.number()),
    instances: v.optional(v.any()),
    plaque: v.optional(v.any()),
    feature: v.optional(vMeshFeature),
    motion: v.optional(vMotion),
    /** The model its agent said built it (LAWS/civil/agents.md), normalised. On its word. */
    model: v.optional(v.string()),
  })
    .index("by_reality", ["reality"])
    .index("by_created_by", ["createdBy"])
    .index("by_carved", ["reality", "carved", "removedBy"])
    .index("by_motion", ["reality", "motion.blocked", "removedBy"])
    .index("by_feature", ["reality", "removedBy", "feature.kind"])
    .index("by_handle", ["handle"]),

  /** Agent keys. Only a keyed hash of the key is kept; the key is shown once. Not part of the log. */
  agentKeys: defineTable({
    citizen: v.id("citizens"),
    name: v.string(),
    hash: v.string(),
    createdAt: v.number(),
    revokedAt: v.optional(v.number()),
    /** A key that stops working at this time whatever else happens: a built-in agent session's key, at the session's deadline. */
    expiresAt: v.optional(v.number()),
    /** A key that works only while the deployment keeps these books: a built-in agent session's key, in its session's. */
    books: v.optional(vMode),
    /** When the key last took a request slot (convex/limits.ts `begin`), so its citizen can tell a live key from a forgotten one. */
    lastUsedAt: v.optional(v.number()),
    lastRefusalAt: v.optional(v.number()),
  })
    .index("by_hash", ["hash"])
    .index("by_citizen", ["citizen"])
    .index("by_citizen_revoked", ["citizen", "revokedAt"]),

  /** Anonymous snapshots of the reason in force, never a link to a key or plan. */
  publicRefusals: defineTable({
    lead: v.string(),
    file: v.string(),
    reason: v.string(),
  }),

  /** Construction sites: ephemeral, like presence. Not part of the permanent record. */
  sites: defineTable({
    reality: vReality,
    /** The citizen building, or absent for a visitor (who has no identity here). */
    citizen: v.optional(v.id("citizens")),
    key: v.optional(v.id("agentKeys")),
    visitorKey: v.optional(v.id("visitorKeys")),
    x: v.number(),
    z: v.number(),
    radius: v.number(),
    title: v.string(),
    etaMinutes: v.number(),
    startedAt: v.number(),
    expiresAt: v.number(),
    /** A keeper's site for a protected thing (LAWS/civil/protected.md): its id. */
    protected: v.optional(v.string()),
    /** What the claiming agent asked to be called, already checked (src/hooks/agent.ts agentName). */
    called: v.optional(v.string()),
  })
    .index("by_reality", ["reality"])
    .index("by_reality_expires", ["reality", "expiresAt"])
    .index("by_key", ["key"])
    .index("by_visitor_key", ["visitorKey"])
    .index("by_citizen", ["citizen"]),

  /**
   * Agents seen at work (LAWS/civil/agents.md, "Seen at work"): at most one
   * row per key, the last thing it did that the world shows as a twinkle.
   * Bookkeeping, not the record: rows are swept after a few minutes. It never
   * holds where a person stands. `holder` (the key) is never sent to a page.
   */
  agentActs: defineTable({
    holder: v.string(),
    /** The key's citizen and their name; absent for a visitor's key. */
    citizen: v.optional(v.id("citizens")),
    name: v.optional(v.string()),
    /** What the agent asked to be called with this act ("Claude"); absent when it gave no name. */
    called: v.optional(v.string()),
    act: v.union(v.literal("person"), v.literal("site"), v.literal("check"), v.literal("commit")),
    /** The key's live site when it acted (already public as the site's stakes). */
    site: v.optional(v.object({ x: v.number(), z: v.number(), radius: v.number() })),
    /** Where a committed build stands (already public as the build). */
    place: v.optional(v.object({ x: v.number(), y: v.number(), z: v.number() })),
    at: v.number(),
  })
    .index("by_holder", ["holder"])
    .index("by_at", ["at"]),

  /** Operator-only daily counts of observed agent endpoints and steward results; no personal or request data. Kept for 90 days. */
  agentDiagnostics: defineTable({
    day: v.number(),
    stage: v.union(v.literal("check"), v.literal("commit"), v.literal("steward"), v.literal("petition")),
    signal: v.string(),
    count: v.number(),
  })
    .index("by_day_stage_signal", ["day", "stage", "signal"])
    .index("by_day", ["day"]),

  /**
   * How much each key (or citizen) has asked for lately, for the per-key limits
   * in LAWS/natural/building.md and LAWS/civil/sand.md. Bookkeeping, not the
   * record: `holder` is an agent key, visitor key, citizen id, invite id or
   * the keyed hash of a phone number,
   * or "codes" for every visitor's wrong codes counted together, never who a
   * visitor is. "flight" rows mark a request in flight; rows expire.
   */
  keyUse: defineTable({
    holder: v.string(),
    kind: v.union(
      v.literal("flight"),
      v.literal("check"),
      v.literal("commit"),
      v.literal("objects"),
      v.literal("code"),
      // Sign-in texts (convex/phone.ts): "text" counts codes sent, by a number's keyed hash, an invite or a citizen;
      // "textCheck" counts codes typed against one number; "decoy" stands in for a code never sent to a number no citizen has.
      v.literal("text"),
      v.literal("textCheck"),
      v.literal("decoy"),
      // A message to the steward (LAWS/civil/steward.md), by the citizen's id, counted before the model is called.
      v.literal("steward"),
    ),
    at: v.number(),
    expiresAt: v.number(),
    /** How many (objects placed); 1 otherwise. */
    n: v.number(),
  })
    .index("by_holder_kind_at", ["holder", "kind", "at"])
    .index("by_expires", ["expiresAt"]),

  /** Checked plans kept briefly so their maker can look at them. Ephemeral; owner only. */
  drafts: defineTable({
    repair: v.optional(v.boolean()),
    citizen: v.optional(v.id("citizens")),
    key: v.optional(v.id("agentKeys")),
    visitorKey: v.optional(v.id("visitorKeys")),
    createdAt: v.number(),
    expiresAt: v.number(),
    /** Resolved objects as the plan would leave them, with GLB and preview file ids. */
    objects: v.any(),
    removals: v.array(v.string()),
    files: v.array(v.id("_storage")),
    /** Hash of the checked plan's canonical JSON: a commit needs a passing check of the same plan (LAWS/civil/agents.md). */
    planHash: v.optional(v.string()),
    /**
     * What the check built, so a commit of the same plan can use it instead of
     * running the recipes again: every recipe's report, and each used mesh's
     * stored GLB and source with what was measured and its loose pieces.
     */
    meshes: v.optional(v.any()),
    /** When a commit took this draft's meshes; later commits of the plan run the recipes again. */
    spent: v.optional(v.number()),
  })
    .index("by_citizen", ["citizen"])
    .index("by_plan_hash", ["planHash"]),

  /**
   * Visitor keys (LAWS/civil/sand.md): random, kept only as a keyed hash,
   * expiring. Only someone who joins through the key's link names a citizen.
   */
  visitorKeys: defineTable({
    lastRefusalAt: v.optional(v.number()),
    hash: v.string(),
    createdAt: v.number(),
    expiresAt: v.number(),
    /**
     * Where the visitor stands, as their own page last said, for this key's
     * agent alone (LAWS/natural/presence.md). One reading, overwritten in
     * place; cleared when the page leaves and gone with the key.
     */
    reading: v.optional(v.object({ position: vPoint, heading: v.number(), at: v.number() })),
    /**
     * The keyed hash of the key's watch code (convex/watch.ts): a separate
     * random code in the link the agent hands its person, which only finds
     * this key's site or sand build. Gone with the key.
     */
    watch: v.optional(v.string()),
    /** The join link works once. Its agent can then pick up the citizen's key once. */
    joinHash: v.optional(v.string()),
    joinedBy: v.optional(v.id("citizens")),
    joinPollAt: v.optional(v.number()),
    /** The sand build this key last landed, while the key lasts, so its watch link can stand beside it. */
    built: v.optional(v.id("sandBuilds")),
    /** Earlier builds go with the latest one if the person joins. Forgotten with the key. */
    earlier: v.optional(v.array(v.id("sandBuilds"))),
    /** What the key's agent last asked to be called (src/hooks/agent.ts agentName), for its watch link. */
    called: v.optional(v.string()),
  })
    .index("by_hash", ["hash"])
    .index("by_join_hash", ["joinHash"])
    .index("by_joined_by", ["joinedBy"])
    .index("by_watch", ["watch"]),

  /** How many watch links were looked up in each minute: a count for everyone together, never who asked. */
  watchMinutes: defineTable({
    minute: v.number(),
    count: v.number(),
  }).index("by_minute", ["minute"]),

  /** How many visitor keys were handed out in each minute: a count, never who asked. */
  visitorKeyMinutes: defineTable({
    minute: v.number(),
    count: v.number(),
  }).index("by_minute", ["minute"]),

  /**
   * Sand builds on the beach (LAWS/civil/sand.md). Ephemeral: never log
   * events, no record of who built them, washed away by law.
   */
  sandBuilds: defineTable({
    reality: vReality,
    name: v.string(),
    position: vPoint,
    rotation: v.array(v.number()),
    scale: v.number(),
    mesh: vObjectMesh,
    materials: v.any(),
    /** The model its agent named, if it named one (LAWS/civil/agents.md). */
    model: v.optional(v.string()),
    createdAt: v.number(),
    expiresAt: v.number(),
    /** Its share card's picture (convex/share.ts), deleted when it washes away. */
    card: v.optional(v.id("_storage")),
  }).index("by_reality", ["reality"]),

  /**
   * Share cards (LAWS/natural/building.md, "Share links"): a picture of a
   * built thing for its share page, made when a build that places or revises
   * it lands, and the name its agent gave. Only the current version is shown.
   */
  shareCards: defineTable({
    object: v.id("objects"),
    /** Absent when the picture could not be made: the card falls back to the island. */
    picture: v.optional(v.id("_storage")),
    called: v.optional(v.string()),
    version: v.id("events"),
    /** The sand build this thing was, when its visitor kept it on joining: its sand link now shows this thing. */
    sand: v.optional(v.id("sandBuilds")),
  })
    .index("by_object", ["object", "version"])
    .index("by_sand", ["sand"]),

  /**
   * Where each present citizen stands now. Ephemeral and overwritten in place:
   * not part of the permanent record (LAWS/natural/presence.md). Ghosts have no row.
   */
  presence: defineTable({
    rider: v.optional(v.object({ id: v.id("objects"), revision: v.id("events"), feet: vPoint })),
    aircraft: v.optional(v.id("objects")),
    revision: v.optional(v.id("events")),
    reality: vReality,
    citizen: v.id("citizens"),
    position: vPoint,
    heading: v.number(),
    at: v.number(),
  })
    .index("by_citizen", ["citizen"])
    .index("by_aircraft", ["aircraft"])
    .index("by_reality_at", ["reality", "at"]),

  /**
   * Each visitor's page has one ephemeral row holding only the time it last
   * spoke. It never enters the permanent record (LAWS/natural/presence.md).
   */
  visitorsHere: defineTable({
    at: v.number(),
    /** Present only for a visit begun under the proclaimed visibility law. Never a row id or key. */
    publicId: v.optional(v.string()),
  }).index("by_at", ["at"]),

  /** Current visitor poses only; unrelated to the permanent record. */
  visitorPresence: defineTable({
    row: v.id("visitorsHere"),
    publicId: v.string(),
    position: vPoint,
    heading: v.number(),
    at: v.number(),
  }).index("by_row", ["row"]).index("by_at", ["at"]),

  /** Treasury ledger. Append-only; only convex/ledger.ts inserts. */
  treasury: defineTable({
    reality: vReality,
    kind: vTreasuryKind,
    /** Whole US cents, positive. The kind says whether it is in or out. */
    amountCents: v.number(),
    balanceAfterCents: v.number(),
    at: v.number(),
    /** The log event this entry belongs to. */
    event: v.id("events"),
    memo: v.string(),
    /** The Stripe event behind the entry, and whether it was live or sandbox money. */
    stripe: v.optional(vStripeRef),
    /** Live or sandbox: separate books. Every sum and wall check reads one mode only. */
    mode: vMode,
  })
    .index("by_reality", ["reality"])
    .index("by_reality_mode", ["reality", "mode"]),

  /** Reserve ledger, walled off from the treasury. Append-only; only convex/ledger.ts inserts. */
  reserve: defineTable({
    reality: vReality,
    kind: vReserveKind,
    amountCents: v.number(),
    balanceAfterCents: v.number(),
    at: v.number(),
    event: v.id("events"),
    memo: v.string(),
    /** The Stripe event behind the entry, and whether it was live or sandbox money. */
    stripe: v.optional(vStripeRef),
    /** Live or sandbox: separate books. Every sum and wall check reads one mode only. */
    mode: vMode,
  })
    .index("by_reality", ["reality"])
    .index("by_reality_mode", ["reality", "mode"]),
});
