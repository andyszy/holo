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

export function needsBalanceMessage(balanceMicros: number, neededMicros: number): string {
  return (
    `Your plan is saved and waiting. Checking it needs ${usd(neededMicros)} in your building balance, and the balance holds ${usd(balanceMicros)}. ` +
    "Add to it on the Billing page in Holo. The plan is then checked by itself, and sending it again returns the result."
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
