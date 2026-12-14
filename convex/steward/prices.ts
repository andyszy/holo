/**
 * What the steward's models charge, and the budget rule of LAWS/civil/steward.md.
 *
 * Source: Anthropic's API prices per million tokens, as given in the
 * claude-api reference (model table cached 2026-11-03; Claude Fable 5.2
 * figures from its migration guide), read 2026-12-14. Check
 * https://platform.claude.com/docs/en/about-claude/pricing when a model is
 * added or a price changes. Cache writes here are the 5-minute kind (1.25x
 * input); the harness never asks for the 1-hour kind, but it is priced in
 * case the API ever reports some.
 *
 * All money here is in micro-dollars (millionths of a dollar), whole numbers.
 * A price "per million tokens" in dollars is the same number in micro-dollars
 * per token, so the arithmetic stays exact.
 */

export interface ModelPrice {
  /** Uncached input, micro-dollars per million tokens. */
  input: number;
  /** Input written to the 5-minute cache. */
  cacheWrite5m: number;
  /** Input written to the 1-hour cache. */
  cacheWrite1h: number;
  /** Input read from the cache. */
  cacheRead: number;
  /** Output, thinking included. */
  output: number;
}

const usd = (dollarsPerMillionTokens: number) => Math.round(dollarsPerMillionTokens * 1_000_000);

export const PRICES_CHECKED = "2026-12-14";

/** Prices of the models the sovereign may choose. A model missing here refuses to run. */
export const PRICES: Readonly<Record<string, ModelPrice>> = {
  "claude-fable-5-2": { input: usd(8), cacheWrite5m: usd(10), cacheWrite1h: usd(16), cacheRead: usd(0.2), output: usd(40) },
  "claude-opus-5-5": { input: usd(4), cacheWrite5m: usd(5), cacheWrite1h: usd(8), cacheRead: usd(0.2), output: usd(20) },
  "claude-sonnet-5-5": { input: usd(2), cacheWrite5m: usd(2.5), cacheWrite1h: usd(4), cacheRead: usd(0.1), output: usd(10) },
};

export function priceOf(model: string): ModelPrice | null {
  return Object.prototype.hasOwnProperty.call(PRICES, model) ? (PRICES[model] as ModelPrice) : null;
}

/** Token counts as the Messages API reports them. */
export interface StewardUsage {
  /** Input tokens read at the full price (after the last cache breakpoint). */
  inputTokens: number;
  /** Input tokens written to the 5-minute cache. */
  cacheWrite5mTokens: number;
  /** Input tokens written to the 1-hour cache. */
  cacheWrite1hTokens: number;
  /** Input tokens read from the cache. */
  cacheReadTokens: number;
  /** Output tokens, thinking included. */
  outputTokens: number;
}

/** What a call cost, in micro-dollars, rounded up to the whole micro-dollar. */
export function costMicros(model: string, u: StewardUsage): number {
  const p = priceOf(model);
  if (!p) throw new Error(`No price is known for the model "${model}".`);
  const nano =
    u.inputTokens * p.input + u.cacheWrite5mTokens * p.cacheWrite5m + u.cacheWrite1hTokens * p.cacheWrite1h + u.cacheReadTokens * p.cacheRead + u.outputTokens * p.output;
  return Math.ceil(nano / 1_000_000);
}

/**
 * The most a call can cost: every input token at the dearest input price the
 * harness can incur (a 5-minute cache write), and every token up to
 * `maxTokens` of output. `inputTokensAtMost` is an upper bound on the input:
 * the harness uses the request body's UTF-8 length in bytes, since a token is
 * never shorter than one byte.
 */
export function worstCaseMicros(model: string, inputTokensAtMost: number, maxTokens: number): number {
  const p = priceOf(model);
  if (!p) throw new Error(`No price is known for the model "${model}".`);
  return Math.ceil((inputTokensAtMost * Math.max(p.input, p.cacheWrite5m) + maxTokens * p.output) / 1_000_000);
}

export type BudgetVerdict = { ok: true; leftAfterMicros: number } | { ok: false; message: string };

/**
 * The budget rule of LAWS/civil/steward.md: the steward may spend up to the
 * month's budget. A call may start only if, even at its worst-case cost, the
 * month's spending stays within the budget. So the budget is never passed,
 * and the last few cents of a month may go unspent.
 */
export function mayStart(a: { spentThisMonthMicros: number; worstCaseMicros: number; budgetUsdPerMonth: number }): BudgetVerdict {
  const budgetMicros = Math.round(a.budgetUsdPerMonth * 1_000_000);
  if (!Number.isFinite(a.spentThisMonthMicros) || a.spentThisMonthMicros < 0) return { ok: false, message: "The month's spending so far is not a number of micro-dollars." };
  if (!Number.isFinite(a.worstCaseMicros) || a.worstCaseMicros < 0) return { ok: false, message: "The call's worst-case cost is not a number of micro-dollars." };
  const after = a.spentThisMonthMicros + a.worstCaseMicros;
  if (after > budgetMicros) {
    return {
      ok: false,
      message:
        `The steward has spent ${dollars(a.spentThisMonthMicros)} of its ${dollars(budgetMicros)} for this month, and this call could cost up to ${dollars(a.worstCaseMicros)}. ` +
        "It waits until the next month (LAWS/civil/steward.md).",
    };
  }
  return { ok: true, leftAfterMicros: budgetMicros - after };
}

/** Micro-dollars as whole cents for the treasury's books, rounded up so the books never show less than was spent. */
export function microsToCents(micros: number): number {
  return Math.ceil(micros / 10_000);
}

/** Micro-dollars as "$1.23" (to the cent, rounded up), or "$0.0042" below a cent. */
export function dollars(micros: number): string {
  if (micros > 0 && micros < 10_000) return `$${(micros / 1_000_000).toFixed(4)}`;
  return `$${(microsToCents(micros) / 100).toFixed(2)}`;
}
