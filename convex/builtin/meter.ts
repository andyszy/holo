/** Whole micro-dollars throughout, except where the API takes or reports whole cents. */
import { MICROS_PER_CENT, priceMicros } from "../../src/law/money";
import type { Usage } from "./agentsApi";

/** Micro-dollars per million tokens. Cache writes last 30 minutes. */
interface Rates {
  input: number;
  cached: number;
  cacheWrite: number;
  output: number;
}

export interface ModelPrice {
  short: Rates;
  /** Long rates apply above this many input tokens in one request, not across the session. */
  longAbove: number;
  long: Rates;
}

const usd = (dollars: number) => Math.round(dollars * 1_000_000);

export const PRICES_CHECKED = "2026-12-15";

/** https://developers.openai.com/api/docs/models/gpt-6.3-astra */
export const PRICES: Readonly<Record<string, ModelPrice>> = {
  "gpt-6.3-astra": {
    short: { input: usd(8), cached: usd(0.40), cacheWrite: usd(10), output: usd(40) },
    longAbove: 272_000,
    long: { input: usd(16), cached: usd(0.80), cacheWrite: usd(20), output: usd(60) },
  },
};

/** Small (1 GB): $0.03 per 20 minutes, five minutes minimum. https://developers.openai.com/api/docs/pricing */
const SANDBOX_MINUTE_MICROS = usd(0.03) / 20;

/**
 * The session doesn't say which requests were long or which tokens were
 * written to cache. Use short rates. To decide when to stop, count all
 * uncached input as cache writes ("cautious"); as a floor under what is
 * charged, count it as plain input ("list").
 */
export function estimateCostMicros(model: string, usage: Usage, sandboxMinutes: number, uncachedAs: "cautious" | "list" = "cautious"): number {
  const price = Object.hasOwn(PRICES, model) ? PRICES[model] : undefined;
  if (!price) throw new Error("No price is known for this agent model.");
  const rates = price.short;
  const uncached = Math.max(0, usage.inputTokens - usage.cachedTokens);
  const tokens = uncached * (uncachedAs === "cautious" ? rates.cacheWrite : rates.input) + usage.cachedTokens * rates.cached + usage.outputTokens * rates.output;
  const minutes = Math.max(5, Math.ceil(sandboxMinutes));
  return Math.ceil(tokens / 1_000_000) + minutes * SANDBOX_MINUTE_MICROS;
}

/** What the session has used so far, for stopping it: the cautious estimate, or OpenAI's count if that is higher. */
export function settledCostMicros(a: { estimateMicros: number; consumedCents: number | null }): number {
  return Math.max(a.estimateMicros, (a.consumedCents ?? 0) * MICROS_PER_CENT);
}

/**
 * What a finished session is charged. OpenAI's own count once the session has
 * stopped (reconciled), even when it is below the list estimate. Without that,
 * the larger of the last count and what the tokens and sandbox time cost at
 * list price; with no usage reading at all, the cautious figure.
 */
export function finalCostMicros(a: {
  model: string; usage: Usage | null; sandboxMinutes: number; consumedCents: number | null; estimateMicros: number; reconciled: boolean;
}): number {
  if (a.reconciled && a.consumedCents !== null) return a.consumedCents * MICROS_PER_CENT;
  if (!a.usage) return settledCostMicros(a);
  return Math.max((a.consumedCents ?? 0) * MICROS_PER_CENT, estimateCostMicros(a.model, a.usage, a.sandboxMinutes, "list"));
}

export function holdMicros(capUsd: number): number {
  if (!Number.isFinite(capUsd) || capUsd <= 0 || capUsd > 50) throw new Error("A session cap must be above zero and at most $50.");
  return usd(capUsd);
}

/** Check both sides of the division against the money law's own rounding rule. */
export function costBudgetMicros(holdMicros: number, surcharge: number): number {
  let cost = Math.floor(holdMicros / (1 + surcharge));
  while (cost > 0 && priceMicros(cost, surcharge) > holdMicros) cost -= 1;
  while (priceMicros(cost + 1, surcharge) <= holdMicros) cost += 1;
  return cost;
}

// OpenAI says the limit is best-effort: readings lag and spend can exceed it. Leave 5% on both stop signals.
const STOP_FRACTION = 0.95;

export function spendLimitCents(holdMicros: number, surcharge: number): number {
  return Math.max(1, Math.floor((costBudgetMicros(holdMicros, surcharge) * STOP_FRACTION) / MICROS_PER_CENT));
}

interface Charge {
  holdMicros: number;
  costMicros: number;
  surcharge: number;
}

/** The hold is all the citizen agreed to pay. Holo absorbs any overrun. */
export function settle(a: Charge) {
  const price = priceMicros(a.costMicros, a.surcharge);
  const drawn = Math.min(price, a.holdMicros);
  return { priceMicros: price, drawnMicros: drawn, returnedMicros: a.holdMicros - drawn, overrunMicros: price - drawn };
}

export function atCap(a: Charge): boolean {
  return priceMicros(a.costMicros, a.surcharge) >= a.holdMicros * STOP_FRACTION;
}
