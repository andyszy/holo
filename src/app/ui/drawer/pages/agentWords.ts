import type { BuiltinAgentState } from "@/net";
import { signedUsd } from "./transactions";

export type CitizenState = Extract<BuiltinAgentState, { citizen: true }>;
export type Session = NonNullable<CitizenState["session"]>;
export type Line = CitizenState["lines"][number];

/** Keep even a fraction of a cent visible, without a transaction's plus sign. */
export function amount(micros: number): string {
  return signedUsd(micros).replace(/^\+/, "");
}

/** Every digit the balance holds, so an amount just under the floor never reads as the floor: "$0.24987". */
export function exactAmount(micros: number): string {
  const sign = micros < 0 ? "−" : "";
  const fixed = (Math.abs(micros) / 1_000_000).toFixed(6);
  const [whole, frac] = fixed.split(".");
  let cents = frac!;
  while (cents.length > 2 && cents.endsWith("0")) cents = cents.slice(0, -1);
  return `${sign}$${whole}.${cents}`;
}

/** What the session has been charged so far. A count OpenAI gives after it ends adds to it. */
export function meter({ usedMicros }: Pick<Session, "usedMicros">): string {
  // Every digit, as at the start: a $0.104 charge reads as $0.104, not $0.10.
  return `Used ${exactAmount(usedMicros)} so far`;
}

/** From the session's own state (a message on its way, or OpenAI saying a turn runs), never from the last line shown. */
export function activity(status: Session["status"], working: boolean): string | null {
  if (status === "starting") return "Starting…";
  if (status === "closing") return "Ending…";
  return status === "open" && working ? "Working…" : null;
}

/** Under a message of the citizen's that has not plainly arrived. */
export function deliveryNote(delivery: Line["delivery"]): string | null {
  switch (delivery) {
    case "sending":
      return "Sending…";
    case "unknown":
      return "Not confirmed";
    case "failed":
      return "Not sent";
    default:
      return null;
  }
}

/** The note the composer's "Built-in agent" chip has always shown. */
export const LATER_NOTE = "The built-in agent opens later.";

/**
 * What the chip does. It opens the agent's page only once the server has said
 * the agent is on (HOLO_BUILTIN_AGENT=1, carried on whoAmI); before the answer
 * arrives, and whenever the agent is off, it shows the same note as before.
 */
export function chipAction(on: boolean): "open" | typeof LATER_NOTE {
  return on ? "open" : LATER_NOTE;
}
