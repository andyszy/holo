/**
 * The shapes that cross the steward's seam: what the caller passes in, and
 * what comes back. Plain data, no Convex imports.
 */
import type { StewardUsage } from "./prices";

export type { StewardUsage } from "./prices";

/** Everything the steward knows. It reads nothing else (LAWS/civil/steward.md). */
export interface StewardContext {
  /** The charter's full text, byte for byte as the sovereign set it (CHARTER.md). */
  charter: string;
  /** Every law file's full text, keyed by path under LAWS/ ("civil/money.md"), as convex/law.ts LAW_TEXTS holds them. */
  laws: Record<string, string>;
  /** A small snapshot of the world, taken when the call is made. */
  state: WorldSnapshot;
  /** Lengths from law, so the harness can check input and output. */
  limits: {
    /** Longest petition, in characters (the law of petitions). */
    maxPetitionCharacters: number;
    /** Longest message to the steward, in characters (LAWS/civil/steward.md). */
    maxMessageCharacters: number;
  };
}

export interface WorldSnapshot {
  /** Number of citizens. */
  population: number;
  /** Treasury balance, whole cents (may be below zero). */
  treasuryCents: number;
  /** Reserve balance, whole cents. */
  reserveCents: number;
  /** Petitions on the docket still waiting for a ruling, this one included. */
  waitingPetitions: number;
  /** The day's date in the world, YYYY-MM-DD. */
  today: string;
}

/** One petition, as filed. */
export interface PetitionInput {
  /** The docket number. */
  number: number;
  /** The author's permanent citizen name. */
  authorName: string;
  /** The petition's text, as the citizen wrote it. */
  text: string;
  /** When it was filed, ms since the epoch. */
  filedAt: number;
}

export type Decision = "declined" | "accepted";
export type ChangeKind = "world" | "natural_law" | "civil_law";

/** A checked ruling. Nothing in it is an instruction; it is what goes on the docket. */
export interface Ruling {
  decision: Decision;
  /** Set when accepted, null when declined. */
  changeKind: ChangeKind | null;
  /** One sentence for the docket's list. */
  summary: string;
  /** Why, in plain words. */
  reasons: string;
  /** The long view: what the change would cost and what it risks. */
  costAndRisk: string;
  /** Charter clause ids relied on (see charterClauses). */
  charterClauses: string[];
  /** Law files relied on, as "LAWS/civil/money.md". */
  lawFiles: string[];
}

/** A turn of a private conversation, as the caller stores it. */
export type ConversationTurn = { role: "citizen"; text: string } | { role: "steward"; answer: Answer };

/** One message from a citizen, with the conversation so far. */
export interface QuestionInput {
  /** The citizen's permanent name. */
  citizenName: string;
  /** Earlier turns, oldest first, alternating citizen and steward, ending with the steward. */
  history: ConversationTurn[];
  /** The new message. */
  message: string;
}

/** A checked answer. It files nothing and decides nothing. */
export interface Answer {
  /** What the steward says to the citizen. */
  reply: string;
  /** A petition the citizen could file, in their voice, or null. The interface may put it into the filing form. */
  draftPetition: string | null;
  charterClauses: string[];
  lawFiles: string[];
}

export type StewardJob = "rule" | "answer";

/** What a call spent, reported whether or not its output passed the checks. */
export interface Spent {
  model: string;
  usage: StewardUsage;
  costMicros: number;
  /** The API's request id, for the books and for support. */
  requestId: string | null;
}

export type StewardFailureCode =
  | "NOT_CONFIGURED" // an environment variable is missing
  | "CHARTER_MISMATCH" // the charter text's hash is not the sovereign's
  | "UNKNOWN_MODEL" // no price for the configured model
  | "BAD_INPUT" // the petition, message or context failed its checks; nothing was sent
  | "OVER_BUDGET" // the call could pass the month's budget; nothing was sent
  | "API_ERROR" // the API answered with an error
  | "TIMEOUT" // no answer before the deadline
  | "NETWORK" // the request never completed
  | "REFUSED" // the model declined to answer (stop_reason "refusal")
  | "TRUNCATED" // the model ran out of max_tokens
  | "BAD_OUTPUT"; // the output failed the schema or the checks

export type StewardResult<T> =
  | { ok: true; job: StewardJob; value: T; spent: Spent; durationMs: number }
  | {
      ok: false;
      job: StewardJob;
      code: StewardFailureCode;
      /** Plain words, safe to show the sovereign; never contains the API key. */
      message: string;
      /** True when the call may succeed later, with a correction for invalid rulings. */
      retryable: boolean;
      /** Server-authored feedback only, never the raw reply or an API error. */
      correction?: string;
      /** What was spent anyway. Null when nothing was billed (the call never reached the model, or the API refused it). */
      spent: Spent | null;
      /**
       * The most this call could have cost, once it was sent. On TIMEOUT and
       * NETWORK the API may still bill a call whose answer never arrived, and
       * no usage comes back, so a careful caller counts this against the budget.
       */
      worstCaseMicros: number | null;
      durationMs: number;
    };
