/**
 * Try the steward from the command line: one ruling or one answer, with the
 * charter and laws read from this repository. Prints the checked result, the
 * usage and the cost. Spends real money: each call is billed.
 *
 *   tsx scripts/steward-try.ts rule "Build a lighthouse on the north point."
 *   tsx scripts/steward-try.ts rule --file petition.txt [--number 7] [--author andy]
 *   tsx scripts/steward-try.ts answer "What do dues pay for?" [--history turns.json]
 *
 * Options: --population N --treasury-cents N --reserve-cents N --waiting N
 * --today YYYY-MM-DD --max-petition N --spent-micros N --out result.json
 *
 * Needs, in the environment: ANTHROPIC_API_KEY, HOLO_STEWARD_MODEL,
 * HOLO_STEWARD_HELPER_MODEL and HOLO_CHARTER_SHA256 (shasum -a 256 CHARTER.md).
 */
import { readFileSync, writeFileSync } from "node:fs";

import { LAW } from "../convex/law";
import { answer, dollars, rule, type ConversationTurn, type StewardContext } from "../convex/steward";
import { readLawTexts } from "../src/law/files";

function main(): Promise<void> | void {
  const args = process.argv.slice(2);
  const job = args.shift();
  if (job !== "rule" && job !== "answer") {
    console.error('Usage: tsx scripts/steward-try.ts rule|answer "text" [--file path] [options]');
    process.exit(2);
  }
  const flags: Record<string, string> = {};
  const words: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a.startsWith("--")) flags[a.slice(2)] = args[++i] ?? "";
    else words.push(a);
  }
  const text = flags.file ? readFileSync(flags.file, "utf8").trim() : words.join(" ");
  const int = (name: string, fallback: number) => (flags[name] !== undefined ? Number.parseInt(flags[name]!, 10) : fallback);

  const ctx: StewardContext = {
    charter: readFileSync("CHARTER.md", "utf8"),
    laws: readLawTexts(),
    state: {
      population: int("population", 1),
      treasuryCents: int("treasury-cents", 0),
      reserveCents: int("reserve-cents", 0),
      waitingPetitions: int("waiting", 1),
      today: flags.today ?? new Date().toISOString().slice(0, 10),
    },
    limits: { maxPetitionCharacters: int("max-petition", 2000), maxMessageCharacters: LAW.civil.steward.maxStewardMessageCharacters },
  };
  const options = { budget: { spentThisMonthMicros: int("spent-micros", 0), budgetUsdPerMonth: LAW.civil.steward.stewardBudgetUsdPerMonth } };

  return (async () => {
    const result =
      job === "rule"
        ? await rule({ number: int("number", 1), authorName: flags.author ?? "andy", text, filedAt: Date.now() }, ctx, options)
        : await answer(
            { citizenName: flags.author ?? "andy", history: flags.history ? (JSON.parse(readFileSync(flags.history, "utf8")) as ConversationTurn[]) : [], message: text },
            ctx,
            options,
          );
    console.log(JSON.stringify(result, null, 2));
    const spent = result.ok ? result.spent : result.spent;
    if (spent) {
      const u = spent.usage;
      console.log(
        `\n${spent.model}: ${u.inputTokens} input, ${u.cacheWrite5mTokens} written to cache, ${u.cacheReadTokens} read from cache, ${u.outputTokens} output. ` +
          `Cost ${spent.costMicros} micro-dollars (${dollars(spent.costMicros)}), in ${(result.durationMs / 1000).toFixed(1)} s.`,
      );
    }
    if (flags.out) writeFileSync(flags.out, JSON.stringify({ job, text, result }, null, 2));
    if (!result.ok) process.exit(1);
  })();
}

void main();
