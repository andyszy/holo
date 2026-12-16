/**
 * The words an agent gets when a check waits for balance (LAWS/civil/agents.md,
 * "When the balance is short"), written so the agent can read them to its
 * person as they are. Pure, so the Node build entry point and the tests share them.
 */

/** Dollars as a person reads them: cents, or tenths of a cent below a cent. */
export function usd(micros: number): string {
  const d = micros / 1_000_000;
  return d >= 0.01 || d === 0 ? `$${d.toFixed(2)}` : `$${d.toFixed(4)}`;
}

/**
 * Two amounts a person compares, written to the same number of places: cents
 * when both are whole cents, otherwise hundredths of a cent. "$0.02" beside
 * "$0.0100" reads as if two cents were needed when $0.0156 is.
 */
export function usdPair(aMicros: number, bMicros: number): [string, string] {
  const whole = aMicros % 10_000 === 0 && bMicros % 10_000 === 0;
  const places = whole ? 2 : 4;
  const unit = whole ? 10_000 : 100;
  // Rounded down, so a balance just short of what is needed never reads as equal to it.
  // Nothing at all is always "$0.00".
  const write = (m: number) => (m === 0 ? "$0.00" : `$${((Math.floor(m / unit) * unit) / 1_000_000).toFixed(places)}`);
  return [write(aMicros), write(bMicros)];
}

export function needsBalanceMessage(balanceMicros: number, neededMicros: number): string {
  const [needed, holds] = usdPair(neededMicros, balanceMicros);
  return (
    `Your plan is saved and waiting. Checking it needs ${needed} in your building balance, and the balance holds ${holds}. ` +
    "Add to it on the Billing page in Holo. The plan is then checked by itself, and sending it again returns the result. " +
    "If your key is revoked first, the plan is dropped."
  );
}

/** How many runs a waiting plan gets before its answer is that it could not be checked. */
export const WAITING_TRIES = 2;

/** What an agent is told, asking again, about a waiting plan whose check failed every try. */
export function failedAnswer(): { ok: false; mode: "check"; refusals: { code: string; message: string; law: string }[]; meshes: [] } {
  return {
    ok: false,
    mode: "check",
    meshes: [],
    refusals: [
      {
        code: "CHECK_FAILED",
        message: `This plan failed its check ${WAITING_TRIES} times while it waited, so it stopped waiting. It was not charged. Change the plan and send it again.`,
        law: "LAWS/civil/agents.md",
      },
    ],
  };
}
