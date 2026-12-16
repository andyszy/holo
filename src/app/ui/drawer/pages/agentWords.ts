import type { BuiltinAgentState } from "@/net";
import { signedUsd } from "./transactions";

export type CitizenState = Extract<BuiltinAgentState, { citizen: true }>;
export type Session = NonNullable<CitizenState["session"]>;
export type Line = CitizenState["lines"][number];

/** Keep even a fraction of a cent visible, without a transaction's plus sign. */
export function amount(micros: number): string {
  return signedUsd(micros).replace(/^\+/, "");
}

/** What the session has been charged so far. A count OpenAI gives after it ends adds to it. */
export function meter({ usedMicros }: Pick<Session, "usedMicros">): string {
  return `Used ${amount(usedMicros)} so far`;
}

export function activity(status: Session["status"], last?: Pick<Line, "role" | "final">): string | null {
  if (status === "starting") return "Starting…";
  if (status === "closing") return "Ending…";
  if (status === "closed" || (last?.role === "agent" && last.final)) return null;
  return "Working…";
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
